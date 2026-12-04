import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import fs from 'fs';
import path from 'path';
import { Repository } from 'typeorm';
import { dataDirEnsure } from '../config/data-dir';
import { User } from '../entities/user.entity';
import { IReleaseNote, notesRead } from './release-notes';
import { IInstall } from './update-feed';

/** When a note first came with this server: `at` is that start; null for notes that were history by then. */
interface IArrival {
  at: number | null;
  version: string | null;
}

/** On the first start with release notes, notes this recent count as new (shown once); older ones as history. */
const FIRST_RECENT_MS = 30 * 24 * 60 * 60 * 1000;
const SEEN_KEEP = 500;

export interface IReleaseNoteShown extends IReleaseNote {
  /** The version it came in (installer installs), when this server saw it arrive. */
  version: string | null;
  /** When it arrived (epoch ms); null: before this server kept track. */
  arrivedAt: number | null;
}

/**
 * "What's new": the release notes that came with this server (its release-notes/ folder) and which
 * of them each user has been shown. A note counts as new from the first start that has it, so the
 * pop-up follows updates however they're installed (installer, deploy, development).
 */
@Injectable()
export class ReleaseNotesService implements OnModuleInit {
  private readonly logger = new Logger('Updates');
  private notes: IReleaseNote[] = [];
  private arrivals: Record<string, IArrival> = {};
  private install: IInstall | null = null;
  private version = '';

  constructor(@InjectRepository(User) private readonly users: Repository<User>) {}

  /** Called by UpdatesService, which knows how this server was installed. */
  configure(install: IInstall, version: string) {
    this.install = install;
    this.version = version;
  }

  onModuleInit() {
    this.load();
  }

  private file() {
    const dir = path.join(dataDirEnsure(), 'updates');
    fs.mkdirSync(dir, { recursive: true });
    return path.join(dir, 'release-notes-seen.json');
  }

  /** The server's own notes, and which of them are new since the last start. */
  load() {
    const root = this.install?.root ?? path.resolve(__dirname, '../../..');
    this.notes = notesRead(path.join(root, 'release-notes')).filter((n) => n.apps.includes('server'));
    let first = false;
    try {
      this.arrivals = JSON.parse(fs.readFileSync(this.file(), 'utf8')) as Record<string, IArrival>;
    } catch {
      this.arrivals = {};
      first = true;
    }
    const now = Date.now();
    let added = 0;
    for (const note of this.notes) {
      if (this.arrivals[note.id]) continue;
      const recent = now - new Date(`${note.date}T00:00:00Z`).getTime() < FIRST_RECENT_MS;
      // The version means something only for release installs (a source install keeps package.json's).
      const version = this.install?.kind === 'installer' ? this.version || null : null;
      this.arrivals[note.id] = first && !recent ? { at: null, version: null } : { at: now, version };
      added += 1;
    }
    if (added || first) {
      try {
        fs.writeFileSync(this.file(), JSON.stringify(this.arrivals, null, 1));
      } catch (err) {
        this.logger.warn(`Couldn't save the release notes list: ${err instanceof Error ? err.message : err}`);
      }
    }
  }

  private shown(note: IReleaseNote): IReleaseNoteShown {
    const arrival = this.arrivals[note.id];
    return { ...note, version: arrival?.version ?? null, arrivedAt: arrival?.at ?? null };
  }

  /** This server's release version (null for source and Docker installs, whose version says nothing). */
  private releaseVersion() {
    return this.install?.kind === 'installer' ? this.version || null : null;
  }

  /** Every note this server has, newest first (Settings → Release notes). */
  history() {
    return { version: this.releaseVersion(), notes: this.notes.map((n) => this.shown(n)) };
  }

  /** Whether `id` is one of this server's notes. */
  has(id: string) {
    return this.notes.some((n) => n.id === id);
  }

  /**
   * The notes `userId` hasn't been shown. Someone asked for the first time is shown only the
   * newest update's notes (not every note there has ever been).
   */
  async unseen(userId: string) {
    const user = await this.users.findOne({ where: { id: userId }, select: { id: true, releaseNotesSeen: true } });
    if (!user) return { version: this.releaseVersion(), notes: [] };
    const fresh = this.notes.filter((n) => this.arrivals[n.id]?.at != null);
    let seen = user.releaseNotesSeen;
    if (!seen) {
      const latest = Math.max(0, ...fresh.map((n) => this.arrivals[n.id].at ?? 0));
      seen = this.notes.filter((n) => (this.arrivals[n.id]?.at ?? 0) !== latest || !latest).map((n) => n.id);
      await this.users.update({ id: userId }, { releaseNotesSeen: seen });
    }
    const set = new Set(seen);
    return { version: this.releaseVersion(), notes: fresh.filter((n) => !set.has(n.id)).map((n) => this.shown(n)) };
  }

  async seen(userId: string, ids: string[]) {
    const user = await this.users.findOne({ where: { id: userId }, select: { id: true, releaseNotesSeen: true } });
    if (!user) return;
    const keep = new Set((user.releaseNotesSeen ?? []).filter((id) => this.has(id)));
    for (const id of ids) if (typeof id === 'string' && this.has(id)) keep.add(id);
    await this.users.update({ id: userId }, { releaseNotesSeen: [...keep].slice(-SEEN_KEEP) });
  }

  /** The notes a newer release brings that this server doesn't have yet (its feed's release-notes.json). */
  upcoming(feed: IReleaseNote[]) {
    return feed.filter((n) => n.apps.includes('server') && !this.has(n.id));
  }
}

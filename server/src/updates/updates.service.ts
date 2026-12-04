import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { spawn } from 'child_process';
import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { LessThan, MoreThan, Repository } from 'typeorm';
import { dataDirEnsure } from '../config/data-dir';
import { LiveTvRecording } from '../entities/live-tv.entity';
import { PlaybackState } from '../entities/playback-state.entity';
import { mediaActivityLast } from './media-activity';
import { FEED_APPS, FeedApp, feedParse, feedUrl, IFeed, IFeedEntry, IInstall, installDetect, versionNewer } from './update-feed';

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
const FIRST_CHECK_MS = 2 * 60 * 1000;
/** A self-update waits this long after the last stream, a progress save or before a recording. */
const QUIET_MS = 5 * 60 * 1000;
const PROGRESS_QUIET_MS = 3 * 60 * 1000;
const RECORDING_SOON_MS = 15 * 60 * 1000;
const WAIT_POLL_MS = 20_000;

export type ServerInstallState = 'idle' | 'downloading' | 'waiting' | 'installing' | 'failed';

export interface IServerInstall {
  state: ServerInstallState;
  version?: string;
  /** Bytes so far and in all (downloading). */
  done?: number;
  total?: number;
  /** Why it's waiting (waiting), or what went wrong (failed). */
  message?: string;
}

/** Left in the data folder just before the installer runs; the next start says how it went. */
interface IPending {
  from: string | null;
  to: string;
  at: number;
  log: string;
}

/**
 * Keeps up with the newest release (update-feed.ts): tells admins when there's a newer server,
 * installs it when the server came from the Kage Server installer, and hands the apps their
 * newest versions (`/api/updates/apps`), so phones and PCs that reach this server over the LAN or
 * Tailscale update from it rather than from GitHub.
 */
@Injectable()
export class UpdatesService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Updates');
  private readonly install: IInstall = installDetect(path.resolve(__dirname, '../..'));
  private readonly packageVersion = (() => {
    try {
      return String((JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../package.json'), 'utf8')) as { version?: unknown }).version || '');
    } catch {
      return '';
    }
  })();

  private feed: IFeed = {};
  private checkedAt: number | null = null;
  private checkError: string | null = null;
  private checking: Promise<void> | null = null;
  private serverInstall: IServerInstall = { state: 'idle' };
  private installRun = 0;
  /** Install without waiting for a quiet moment. */
  private installNow = false;
  private timers: Array<ReturnType<typeof setTimeout>> = [];
  /** One download per app at a time; the rest wait for it. */
  private readonly caching = new Map<FeedApp, Promise<string>>();

  constructor(
    @InjectRepository(LiveTvRecording) private readonly recordings: Repository<LiveTvRecording>,
    @InjectRepository(PlaybackState) private readonly states: Repository<PlaybackState>,
  ) {}

  onModuleInit() {
    this.pendingReport();
    if (process.env.KAGE_UPDATE_CHECK === '0') return;
    this.timers.push(setTimeout(() => { void this.check(); }, FIRST_CHECK_MS));
    this.timers.push(setInterval(() => { void this.check(); }, CHECK_EVERY_MS));
  }

  onModuleDestroy() {
    for (const t of this.timers) clearTimeout(t);
    this.installRun += 1;
  }

  private dir() {
    const dir = path.join(dataDirEnsure(), 'updates');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  /** This server's version: the release's (installer), else server/package.json's. */
  private serverVersion() {
    return this.install.version ?? this.packageVersion;
  }

  // ── The feed ────────────────────────────────────────────────────────────

  /** Reads the newest release's versions.json (once at a time). */
  check(): Promise<void> {
    if (this.checking) return this.checking;
    this.checking = (async () => {
      try {
        const res = await fetch(`${feedUrl()}versions.json`, { signal: AbortSignal.timeout(20_000), headers: { 'Cache-Control': 'no-cache' } });
        if (!res.ok) throw new Error(`the release answered ${res.status}`);
        const before = this.feed.server?.version;
        this.feed = feedParse(await res.json());
        this.checkedAt = Date.now();
        this.checkError = null;
        const latest = this.feed.server?.version;
        if (latest && latest !== before && this.serverUpdateAvailable()) this.logger.log(`Kage Server ${latest} is available (this is ${this.serverVersion() || 'unknown'})`);
      } catch (err) {
        this.checkError = `Couldn't check for updates: ${err instanceof Error ? err.message : String(err)}`;
        this.logger.warn(this.checkError);
      } finally {
        this.checking = null;
      }
    })();
    return this.checking;
  }

  private serverUpdateAvailable() {
    const latest = this.feed.server?.version;
    return Boolean(latest && this.install.kind === 'installer' && versionNewer(latest, this.serverVersion()));
  }

  /** Settings → Updates (admins). */
  status() {
    const latest = this.feed.server ?? null;
    return {
      checkedAt: this.checkedAt,
      error: this.checkError,
      server: {
        kind: this.install.kind,
        version: this.serverVersion() || null,
        commit: this.install.commit,
        latest: latest ? { version: latest.version, commit: latest.commit ?? null, size: latest.size ?? null } : null,
        available: this.serverUpdateAvailable(),
        install: this.serverInstall,
      },
      apps: this.apps().apps,
    };
  }

  /** What the apps ask (no sign-in: versions and installers the release publishes anyway). */
  apps() {
    const apps: Array<{ app: FeedApp; name: string; version: string; versionCode: number | null; sha256: string | null; size: number | null; url: string }> = [];
    for (const app of FEED_APPS) {
      const e = this.feed[app];
      if (!e || app === 'server') continue;
      apps.push({ app, name: e.name, version: e.version, versionCode: e.versionCode ?? null, sha256: e.sha256 ?? null, size: e.size ?? null, url: `/api/updates/apps/${app}/download` });
    }
    return { server: { version: this.serverVersion() || null }, checkedAt: this.checkedAt, apps };
  }

  // ── Downloads ───────────────────────────────────────────────────────────

  /** Downloads a release file to `dest`, checking its SHA-256 when the release gives one. */
  private async download(entry: IFeedEntry, dest: string, progress?: (done: number, total: number) => void) {
    const res = await fetch(`${feedUrl()}${encodeURIComponent(entry.file)}`, { redirect: 'follow', signal: AbortSignal.timeout(30 * 60_000) });
    if (!res.ok || !res.body) throw new Error(`the release answered ${res.status} for ${entry.file}`);
    const total = Number(res.headers.get('content-length')) || entry.size || 0;
    const hash = createHash('sha256');
    let done = 0;
    const part = `${dest}.part`;
    const body = Readable.fromWeb(res.body as import('stream/web').ReadableStream<Uint8Array>);
    body.on('data', (chunk: Buffer) => {
      hash.update(chunk);
      done += chunk.length;
      progress?.(done, total);
    });
    try {
      await pipeline(body, fs.createWriteStream(part));
      const sha = hash.digest('hex');
      if (entry.sha256 && sha !== entry.sha256) throw new Error(`${entry.file} didn't download intact (checksum mismatch)`);
      fs.renameSync(part, dest);
    } catch (err) {
      fs.rmSync(part, { force: true });
      throw err;
    }
  }

  /** The app's newest file in the local copy, downloaded once per version (old versions removed). */
  appFile(app: FeedApp): Promise<{ path: string; name: string }> {
    const entry = this.feed[app];
    if (!entry || app === 'server') return Promise.reject(new Error('No such app in the newest release'));
    const name = `${app}-${entry.version.replace(/[^\w.-]+/g, '_')}-${entry.file}`;
    const dest = path.join(this.dir(), name);
    const found = { path: dest, name: entry.file };
    if (fs.existsSync(dest)) return Promise.resolve(found);
    const running = this.caching.get(app);
    if (running) return running.then(() => found);
    const job = (async () => {
      try {
        this.logger.log(`Downloading ${entry.name} ${entry.version} for this network`);
        await this.download(entry, dest);
        for (const f of fs.readdirSync(this.dir())) {
          if (f.startsWith(`${app}-`) && f !== name) fs.rmSync(path.join(this.dir(), f), { force: true });
        }
        return dest;
      } finally {
        this.caching.delete(app);
      }
    })();
    this.caching.set(app, job);
    return job.then(() => found);
  }

  // ── Installing the server ───────────────────────────────────────────────

  /** What a restart would interrupt right now (empty: nothing). */
  async busyReasons(): Promise<string[]> {
    const now = Date.now();
    const reasons: string[] = [];
    const recording = await this.recordings.count({ where: { status: 'recording' } });
    if (recording) reasons.push(recording === 1 ? 'A program is recording' : `${recording} programs are recording`);
    else if (await this.recordings.count({ where: { status: 'scheduled', start: LessThan(now + RECORDING_SOON_MS) } })) {
      reasons.push('A recording starts soon');
    }
    const watching = now - mediaActivityLast() < QUIET_MS
      || await this.states.count({ where: { updatedAt: MoreThan(new Date(now - PROGRESS_QUIET_MS)) } }) > 0;
    if (watching) reasons.push('Someone is watching or listening');
    return reasons;
  }

  /**
   * Downloads the newest Kage Server installer, waits until nothing is playing or recording
   * (`now`: doesn't wait), then runs it silently. The installer stops this server through the tray
   * app, replaces the program files and starts it again; the next start reports how it went.
   */
  async serverInstallStart(now = false) {
    if (this.install.kind !== 'installer') throw new Error('This server updates outside Kage (it wasn\'t installed with the Kage Server installer)');
    if (!this.serverUpdateAvailable()) throw new Error('This server is up to date');
    if (this.serverInstall.state === 'downloading' || this.serverInstall.state === 'installing') return this.serverInstall;
    if (this.serverInstall.state === 'waiting') {
      if (now) this.serverInstall = { ...this.serverInstall, message: 'Installing now' };
      this.installNow = now || this.installNow;
      return this.serverInstall;
    }
    const entry = this.feed.server!;
    const run = (this.installRun += 1);
    this.installNow = now;
    this.serverInstall = { state: 'downloading', version: entry.version, done: 0, total: entry.size ?? 0 };
    void (async () => {
      try {
        const exe = path.join(this.dir(), `Kage-Server-Setup-${entry.version.replace(/[^\w.-]+/g, '_')}.exe`);
        if (!fs.existsSync(exe)) {
          await this.download(entry, exe, (done, total) => {
            if (run === this.installRun) this.serverInstall = { state: 'downloading', version: entry.version, done, total };
          });
        }
        for (;;) {
          if (run !== this.installRun) return;
          const reasons = this.installNow ? [] : await this.busyReasons();
          if (!reasons.length) break;
          this.serverInstall = { state: 'waiting', version: entry.version, message: reasons.join(' · ') };
          await new Promise((resolve) => setTimeout(resolve, WAIT_POLL_MS));
        }
        if (run !== this.installRun) return;
        this.serverInstall = { state: 'installing', version: entry.version };
        this.installerRun(exe, entry.version);
      } catch (err) {
        if (run !== this.installRun) return;
        const message = err instanceof Error ? err.message : String(err);
        this.serverInstall = { state: 'failed', version: entry.version, message };
        this.logger.error(`Update to ${entry.version} failed: ${message}`);
      }
    })();
    return this.serverInstall;
  }

  /** Stops waiting for a quiet moment (or a download). */
  serverInstallCancel() {
    if (this.serverInstall.state === 'installing') return this.serverInstall;
    this.installRun += 1;
    this.serverInstall = { state: 'idle' };
    return this.serverInstall;
  }

  private installerRun(exe: string, version: string) {
    const log = path.join(dataDirEnsure(), 'logs', 'update-install.log');
    const pending: IPending = { from: this.serverVersion() || null, to: version, at: Date.now(), log };
    fs.writeFileSync(path.join(this.dir(), 'pending.json'), JSON.stringify(pending));
    this.logger.log(`Installing Kage Server ${version}: the server restarts in a moment`);
    // Through `start`, so the installer isn't this process's child: it stops the tray app and
    // node (taskkill /T takes their child processes too) before replacing the files.
    const args = `start "" "${exe}" /VERYSILENT /SUPPRESSMSGBOXES /NORESTART "/LOG=${log}"`;
    const child = spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${args}"`], {
      detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true,
    });
    child.on('error', (err) => {
      this.serverInstall = { state: 'failed', version, message: `Couldn't start the installer: ${err.message}` };
    });
    child.unref();
  }

  /** After an update: says in the activity log whether it took. */
  private pendingReport() {
    const file = path.join(this.dir(), 'pending.json');
    let pending: IPending;
    try {
      pending = JSON.parse(fs.readFileSync(file, 'utf8')) as IPending;
    } catch {
      return;
    }
    fs.rmSync(file, { force: true });
    if (pending.to === this.serverVersion()) this.logger.log(`Updated Kage Server ${pending.from ?? ''} → ${pending.to}`.replace('  ', ' '));
    else this.logger.error(`The update to Kage Server ${pending.to} didn't take (still ${this.serverVersion() || 'unknown'}); see ${pending.log}`);
    for (const f of fs.readdirSync(this.dir())) {
      if (f.startsWith('Kage-Server-Setup-')) fs.rmSync(path.join(this.dir(), f), { force: true });
    }
  }
}

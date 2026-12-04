import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { spawn } from 'child_process';
import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import { Subject } from 'rxjs';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { Between, In, MoreThan, Repository } from 'typeorm';
import { dataDirEnsure } from '../config/data-dir';
import { DownloadIntake } from '../entities/download-intake.entity';
import { DownloadPackage } from '../entities/download-package.entity';
import { LiveTvRecording } from '../entities/live-tv.entity';
import { PlaybackState } from '../entities/playback-state.entity';
import { SchedulerSettings } from '../entities/scheduler-settings.entity';
import { LibraryJobService } from '../scan/library-job.service';
import { mediaActivityLast } from './media-activity';
import { IReleaseNote, notesFeedParse } from './release-notes';
import { ReleaseNotesService } from './release-notes.service';
import { FEED_APPS, FeedApp, feedParse, feedUrl, IFeed, IFeedEntry, IInstall, installDetect, versionNewer } from './update-feed';

const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
const FIRST_CHECK_MS = 2 * 60 * 1000;
/** A self-update waits this long after the last stream, a progress save or before a recording. */
const QUIET_MS = 5 * 60 * 1000;
const PROGRESS_QUIET_MS = 3 * 60 * 1000;
const RECORDING_SOON_MS = 15 * 60 * 1000;
const WAIT_POLL_MS = 20_000;
/** Still running this long after starting the installer: it didn't stop this server, so it failed. */
const INSTALL_TIMEOUT_MS = 4 * 60 * 1000;
/** Download progress goes out at most this often. */
const PROGRESS_EVERY_MS = 500;

export type ServerInstallState = 'idle' | 'downloading' | 'waiting' | 'installing' | 'failed';

export interface IServerInstall {
  state: ServerInstallState;
  version?: string;
  /** Started by the automatic update (it waits for the update window too). */
  auto?: boolean;
  /** Bytes so far and in all, and the speed (downloading). */
  done?: number;
  total?: number;
  bytesPerSecond?: number;
  /** Checksum checked against the release (from waiting on). */
  verified?: boolean;
  /** What it's waiting for (waiting). */
  reasons?: string[];
  /** What went wrong, and in which step (failed). */
  message?: string;
  failedStep?: 'download' | 'verify' | 'install';
  /** Epoch ms this step began. */
  since?: number;
}

/** How the last update went: written by the server that started the installer, finished by the next start. */
export interface IUpdateResult {
  from: string | null;
  to: string;
  ok: boolean;
  at: number;
  message?: string;
  /** The end of the installer's log (failed). */
  logTail?: string;
}

/** Left in the data folder just before the installer runs; the next start says how it went. */
interface IPending {
  from: string | null;
  to: string;
  at: number;
  log: string;
}

export interface IUpdateSettings {
  /** Install server updates by themselves, in the task window (Settings → Tasks). */
  auto: boolean;
}

const logTail = (file: string, lines = 12) => {
  try {
    return fs.readFileSync(file, 'utf8').trim().split(/\r?\n/).slice(-lines).join('\n');
  } catch {
    return undefined;
  }
};

const hour = (h: number) => `${String(h).padStart(2, '0')}:00`;

/**
 * Keeps up with the newest release (update-feed.ts): tells admins when there's a newer server,
 * installs it when the server came from the Kage Server installer, and hands the apps their
 * newest versions (`/api/updates/apps`), so phones and PCs that reach this server over the LAN or
 * Tailscale update from it rather than from GitHub.
 *
 * Installing the server is a job with steps (download, verify, wait for a quiet moment, install,
 * back online); `changes$` carries each change to the web UI (Settings and the navbar status).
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

  /** Every change to status() (the SSE stream). */
  readonly changes$ = new Subject<void>();

  private feed: IFeed = {};
  private feedNotes: IReleaseNote[] = [];
  private checkedAt: number | null = null;
  private checkError: string | null = null;
  private checking: Promise<void> | null = null;
  private serverInstall: IServerInstall = { state: 'idle' };
  private last: IUpdateResult | null = null;
  private installRun = 0;
  /** Install without waiting for a quiet moment. */
  private installNow = false;
  /** The automatic update gave up on this version (it failed); an admin can still install it. */
  private autoFailed: string | null = null;
  private timers: Array<ReturnType<typeof setTimeout>> = [];
  /** One download per app at a time; the rest wait for it. */
  private readonly caching = new Map<FeedApp, Promise<string>>();
  private progressAt = 0;

  constructor(
    @InjectRepository(LiveTvRecording) private readonly recordings: Repository<LiveTvRecording>,
    @InjectRepository(PlaybackState) private readonly states: Repository<PlaybackState>,
    @InjectRepository(DownloadPackage) private readonly packages: Repository<DownloadPackage>,
    @InjectRepository(DownloadIntake) private readonly intake: Repository<DownloadIntake>,
    @InjectRepository(SchedulerSettings) private readonly scheduler: Repository<SchedulerSettings>,
    private readonly jobs: LibraryJobService,
    private readonly notes: ReleaseNotesService,
  ) {
    this.notes.configure(this.install, this.serverVersion());
  }

  onModuleInit() {
    this.pendingReport();
    void this.windowGet().then((w) => { this.windowCache = w; }, () => undefined);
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

  private set(next: IServerInstall) {
    this.serverInstall = next;
    this.changes$.next();
  }

  // ── Settings ────────────────────────────────────────────────────────────

  settingsGet(): IUpdateSettings {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(this.dir(), 'settings.json'), 'utf8')) as Partial<IUpdateSettings>;
      return { auto: raw.auto !== false };
    } catch {
      return { auto: true };
    }
  }

  settingsSave(body: Partial<IUpdateSettings>) {
    const next = { ...this.settingsGet(), ...(typeof body.auto === 'boolean' ? { auto: body.auto } : null) };
    fs.writeFileSync(path.join(this.dir(), 'settings.json'), JSON.stringify(next));
    this.changes$.next();
    if (next.auto) this.autoStart();
    return next;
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
        this.feedNotes = await this.feedNotesFetch();
        this.windowCache = await this.windowGet().catch(() => this.windowCache);
        const latest = this.feed.server?.version;
        if (latest && latest !== before && this.serverUpdateAvailable()) this.logger.log(`Kage Server ${latest} is available (this is ${this.serverVersion() || 'unknown'})`);
        this.appsPrefetch();
        this.autoStart();
      } catch (err) {
        this.checkError = `Couldn't check for updates: ${err instanceof Error ? err.message : String(err)}`;
        this.logger.warn(this.checkError);
      } finally {
        this.checking = null;
        this.changes$.next();
      }
    })();
    return this.checking;
  }

  /** The release's notes (releases made before release-notes.json have none). */
  private async feedNotesFetch() {
    try {
      const res = await fetch(`${feedUrl()}release-notes.json`, { signal: AbortSignal.timeout(20_000), headers: { 'Cache-Control': 'no-cache' } });
      return res.ok ? notesFeedParse(await res.json()) : [];
    } catch {
      return [];
    }
  }

  private serverUpdateAvailable() {
    const latest = this.feed.server?.version;
    return Boolean(latest && this.install.kind === 'installer' && versionNewer(latest, this.serverVersion()));
  }

  /** Settings → Server and the navbar status (admins). */
  status() {
    const latest = this.feed.server ?? null;
    const newer = Boolean(latest && versionNewer(latest.version, this.serverVersion()));
    return {
      checkedAt: this.checkedAt,
      checking: Boolean(this.checking),
      error: this.checkError,
      settings: this.settingsGet(),
      window: this.windowText(),
      server: {
        kind: this.install.kind,
        version: this.serverVersion() || null,
        commit: this.install.commit,
        latest: latest ? { version: latest.version, commit: latest.commit ?? null, size: latest.size ?? null } : null,
        available: this.serverUpdateAvailable(),
        install: this.serverInstall,
        last: this.last,
        /** What the newer release brings (release notes it has that this server doesn't). */
        notes: newer ? this.notes.upcoming(this.feedNotes) : [],
      },
      apps: this.apps().apps,
    };
  }

  /** What the apps ask (no sign-in: versions and installers the release publishes anyway). */
  apps() {
    const apps: Array<{ app: FeedApp; name: string; version: string; versionCode: number | null; sha256: string | null; size: number | null; url: string; ready: boolean }> = [];
    for (const app of FEED_APPS) {
      const e = this.feed[app];
      if (!e || app === 'server') continue;
      apps.push({
        app, name: e.name, version: e.version, versionCode: e.versionCode ?? null, sha256: e.sha256 ?? null, size: e.size ?? null,
        url: `/api/updates/apps/${app}/download`, ready: fs.existsSync(this.appPath(app, e)),
      });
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

  private appPath(app: FeedApp, entry: IFeedEntry) {
    return path.join(this.dir(), `${app}-${entry.version.replace(/[^\w.-]+/g, '_')}-${entry.file}`);
  }

  /** The app's newest file in the local copy, downloaded once per version (old versions removed). */
  appFile(app: FeedApp): Promise<{ path: string; name: string }> {
    const entry = this.feed[app];
    if (!entry || app === 'server') return Promise.reject(new Error('No such app in the newest release'));
    const dest = this.appPath(app, entry);
    const name = path.basename(dest);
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
        this.changes$.next();
      }
    })();
    this.caching.set(app, job);
    return job.then(() => found);
  }

  /** A new release: fetch the apps' files now, so the first device to update doesn't wait on GitHub. */
  private appsPrefetch() {
    for (const app of FEED_APPS) {
      if (app === 'server' || !this.feed[app]) continue;
      this.appFile(app).catch((err) => this.logger.warn(`Couldn't fetch ${this.feed[app]?.name ?? app}: ${err instanceof Error ? err.message : err}`));
    }
  }

  // ── Installing the server ───────────────────────────────────────────────

  /** The task window (Settings → Tasks), when automatic updates install. */
  private async windowGet() {
    const row = await this.scheduler.findOne({ where: { id: 'default' } });
    return { start: row?.windowStart ?? 2, end: row?.windowEnd ?? 5 };
  }

  private windowCache: { start: number; end: number } | null = null;

  private windowText() {
    const w = this.windowCache;
    return w ? `${hour(w.start)}–${hour(w.end)}` : null;
  }

  private static inWindow(w: { start: number; end: number }, now = new Date()) {
    const h = now.getHours();
    if (w.start === w.end) return true;
    return w.start < w.end ? h >= w.start && h < w.end : h >= w.start || h < w.end;
  }

  /** What a restart would interrupt right now (empty: nothing). */
  async busyReasons(): Promise<string[]> {
    const now = Date.now();
    const reasons: string[] = [];
    const recording = await this.recordings.count({ where: { status: 'recording' } });
    if (recording) reasons.push(recording === 1 ? 'A program is recording' : `${recording} programs are recording`);
    else if (await this.recordings.count({ where: { status: 'scheduled', start: Between(now - RECORDING_SOON_MS, now + RECORDING_SOON_MS) } })) {
      reasons.push('A recording starts soon');
    }
    const watching = now - mediaActivityLast() < QUIET_MS
      || await this.states.count({ where: { updatedAt: MoreThan(new Date(now - PROGRESS_QUIET_MS)) } }) > 0;
    if (watching) reasons.push('Someone is watching or listening');
    // A scan would stop partway; an extraction or a move into the library would start over.
    // (Nightly tasks, downloads and music downloads carry on after the restart.)
    if (this.jobs.isRunning() && this.jobs.progressGet().stage !== 'task') reasons.push('A library scan is running');
    if (await this.packages.count({ where: { status: 'extracting' } })) reasons.push('A download is being extracted');
    if (await this.intake.count({ where: { status: In(['moving']) } })) reasons.push('Files are moving into the library');
    return reasons;
  }

  /** The automatic update: starts the download when there's a newer server (the install waits for the window). */
  private autoStart() {
    const latest = this.feed.server?.version;
    if (!this.settingsGet().auto || !this.serverUpdateAvailable() || !latest || this.autoFailed === latest) return;
    if (this.serverInstall.state !== 'idle') return;
    this.serverInstallStart({ auto: true }).catch((err) => this.logger.warn(`Automatic update: ${err instanceof Error ? err.message : err}`));
  }

  /**
   * Downloads the newest Kage Server installer, waits until nothing is playing or recording
   * (`now`: doesn't wait; `auto`: also waits for the task window), then runs it silently. The
   * installer stops this server through the tray app, replaces the program files and starts it
   * again; the next start reports how it went.
   */
  async serverInstallStart(opts: { now?: boolean; auto?: boolean } = {}) {
    const now = Boolean(opts.now);
    if (this.install.kind !== 'installer') throw new Error('This server updates outside Kage (it wasn\'t installed with the Kage Server installer)');
    if (!this.serverUpdateAvailable()) throw new Error('This server is up to date');
    if (this.serverInstall.state === 'downloading' || this.serverInstall.state === 'installing' || this.serverInstall.state === 'waiting') {
      // Asked by hand while the automatic update waits for the window: install when quiet instead.
      if (!opts.auto && this.serverInstall.auto) this.set({ ...this.serverInstall, auto: false });
      if (now) {
        this.installNow = true;
        if (this.serverInstall.state === 'waiting') this.set({ ...this.serverInstall, reasons: [], message: 'Installing now' });
      }
      return this.serverInstall;
    }
    const entry = this.feed.server!;
    const run = (this.installRun += 1);
    this.installNow = now;
    this.windowCache = await this.windowGet();
    this.set({ state: 'downloading', version: entry.version, auto: Boolean(opts.auto), done: 0, total: entry.size ?? 0, bytesPerSecond: 0, since: Date.now() });
    void (async () => {
      try {
        const exe = path.join(this.dir(), `Kage-Server-Setup-${entry.version.replace(/[^\w.-]+/g, '_')}.exe`);
        if (!fs.existsSync(exe)) {
          this.logger.log(`Downloading Kage Server ${entry.version}`);
          const started = Date.now();
          await this.download(entry, exe, (done, total) => {
            if (run !== this.installRun) return;
            const t = Date.now();
            if (t - this.progressAt < PROGRESS_EVERY_MS && done < total) return;
            this.progressAt = t;
            const secs = (t - started) / 1000;
            this.set({ ...this.serverInstall, state: 'downloading', done, total, bytesPerSecond: secs > 0.5 ? Math.round(done / secs) : 0 });
          });
          this.logger.log(`Kage Server ${entry.version} downloaded${entry.sha256 ? ' and its checksum matches the release' : ''}`);
        }
        let said = '';
        for (;;) {
          if (run !== this.installRun) return;
          const reasons = this.installNow ? [] : await this.busyReasons();
          if (!this.installNow && this.serverInstall.auto) {
            this.windowCache = await this.windowGet();
            if (!UpdatesService.inWindow(this.windowCache)) reasons.unshift(`Installs between ${this.windowText()} (Settings → Tasks)`);
          }
          if (!reasons.length) break;
          if (run !== this.installRun) return;
          const text = reasons.join(' · ');
          if (text !== said) {
            this.logger.log(`Kage Server ${entry.version} is ready to install. Waiting: ${text}`);
            said = text;
          }
          const since = this.serverInstall.state === 'waiting' ? this.serverInstall.since : Date.now();
          this.set({ state: 'waiting', version: entry.version, auto: this.serverInstall.auto, verified: Boolean(entry.sha256), reasons, since });
          await new Promise((resolve) => setTimeout(resolve, WAIT_POLL_MS));
        }
        if (run !== this.installRun) return;
        this.set({ state: 'installing', version: entry.version, auto: this.serverInstall.auto, verified: Boolean(entry.sha256), since: Date.now() });
        this.installerRun(exe, entry.version, run);
      } catch (err) {
        if (run !== this.installRun) return;
        const message = err instanceof Error ? err.message : String(err);
        this.fail(entry.version, message, /checksum/.test(message) ? 'verify' : 'download');
      }
    })();
    return this.serverInstall;
  }

  private fail(version: string, message: string, step: IServerInstall['failedStep'], tail?: string) {
    if (this.serverInstall.auto) this.autoFailed = version;
    this.set({ state: 'failed', version, message, failedStep: step, since: Date.now() });
    this.last = { from: this.serverVersion() || null, to: version, ok: false, at: Date.now(), message, logTail: tail };
    this.lastSave();
    this.logger.error(`Update to ${version} failed: ${message}`);
  }

  /** Stops waiting for a quiet moment (or a download); dismisses a failure. */
  serverInstallCancel() {
    if (this.serverInstall.state === 'installing') return this.serverInstall;
    const latest = this.feed.server?.version;
    // Turned down by hand: the automatic update leaves this version alone.
    if (latest && this.serverInstall.state !== 'failed') this.autoFailed = latest;
    this.installRun += 1;
    this.set({ state: 'idle' });
    return this.serverInstall;
  }

  private installerRun(exe: string, version: string, run: number) {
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
      fs.rmSync(path.join(this.dir(), 'pending.json'), { force: true });
      if (run === this.installRun) this.fail(version, `Couldn't start the installer: ${err.message}`, 'install');
    });
    child.unref();
    // The installer stops this server within seconds. Still here: it didn't.
    this.timers.push(setTimeout(() => {
      if (run !== this.installRun || this.serverInstall.state !== 'installing') return;
      fs.rmSync(path.join(this.dir(), 'pending.json'), { force: true });
      this.fail(version, `The installer didn't restart the server. Its log: ${log}`, 'install', logTail(log));
    }, INSTALL_TIMEOUT_MS));
  }

  private lastSave() {
    try {
      fs.writeFileSync(path.join(this.dir(), 'last.json'), JSON.stringify(this.last));
    } catch {
      /* shown until the next restart anyway */
    }
  }

  /** After an update: says (activity log, Settings) whether it took. */
  private pendingReport() {
    try {
      this.last = JSON.parse(fs.readFileSync(path.join(this.dir(), 'last.json'), 'utf8')) as IUpdateResult;
    } catch {
      this.last = null;
    }
    // A version that failed to install isn't tried again by itself (an admin still can).
    if (this.last && !this.last.ok) this.autoFailed = this.last.to;
    const file = path.join(this.dir(), 'pending.json');
    let pending: IPending;
    try {
      pending = JSON.parse(fs.readFileSync(file, 'utf8')) as IPending;
    } catch {
      return;
    }
    fs.rmSync(file, { force: true });
    const ok = pending.to === this.serverVersion();
    if (ok) {
      this.logger.log(`Updated Kage Server ${pending.from ?? ''} → ${pending.to}`.replace('  ', ' '));
      this.last = { from: pending.from, to: pending.to, ok, at: Date.now() };
    } else {
      const message = `The update to ${pending.to} didn't take (this is still ${this.serverVersion() || 'unknown'})`;
      this.logger.error(`${message}; see ${pending.log}`);
      this.last = { from: pending.from, to: pending.to, ok, at: Date.now(), message, logTail: logTail(pending.log) };
      this.autoFailed = pending.to;
    }
    this.lastSave();
    for (const f of fs.readdirSync(this.dir())) {
      if (f.startsWith('Kage-Server-Setup-')) fs.rmSync(path.join(this.dir(), f), { force: true });
    }
  }
}

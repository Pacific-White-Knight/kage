import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ChildProcess, spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { In, IsNull, LessThan, MoreThan, Repository } from 'typeorm';
import { ItemKind, LibraryKind } from '../common/enums';
import {
  LibraryRoot, LiveTvChannel, LiveTvProgram, LiveTvRecording, LiveTvSeriesRule, LiveTvSettings, MediaFile, PlaybackState,
} from '../entities';
import { FfmpegService } from '../ffmpeg/ffmpeg.service';
import { textClean } from './guide-rules';
import { conflictsOf, episodeKeyOf, recordingKindGuess, titleKey } from './recording-rules';
import { BROWSER_UA } from './livetv-relay';

/** Capture starts this early and runs this late (guide times are rarely to the second). */
const PAD_BEFORE_MS = 30_000;
const PAD_AFTER_MS = 60_000;
const TICK_MS = 10_000;
/** Series rules are matched against the guide this often (and whenever one is added). */
const EXPAND_MS = 5 * 60_000;
/** A capture that stops early (the stream dropped for longer than ffmpeg's reconnects) starts again after this. */
const RETRY_MS = 5_000;
/** Less than this on disk at the end: nothing worth keeping was recorded. */
const MIN_BYTES = 256 * 1024;
const LIMIT_MAX = 8;
/** Roughly what an hour of HD costs (for "about N hours left"). */
const HD_BYTES_PER_HOUR = 1.8e9;
/** Recordings play as files of one hidden library (common/enums.ts LibraryKind.RECORDINGS). */
const RECORDINGS_ROOT_ID = 'live-tv-recordings';

interface ICapture {
  proc: ChildProcess | null;
  out: fs.WriteStream | null;
  stopAt: number;
  retryAt: number;
  /** ffmpeg runs that wrote nothing at all, in a row. */
  emptyRuns: number;
  stopping: boolean;
  /**
   * An ffmpeg run is being started (finding ffmpeg and the channel takes a moment). Without this,
   * the tick's "start dropped captures again" pass saw no process yet and started a second run,
   * and both wrote into the same file: playback stuttered, repeated audio and froze.
   */
  starting: boolean;
}

/** "Some Title: Part 2 / Ep" → a name Windows accepts. */
const fileSafe = (text: string) => textClean(text)
  .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, ' ')
  .replace(/\s+/g, ' ')
  .replace(/[. ]+$/, '')
  .trim()
  .slice(0, 120) || 'Recording';

const stamp = (ms: number) => {
  const d = new Date(ms);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}${two(d.getMinutes())}`;
};



/**
 * Live TV recording (Live page → Record / Record series): copies each channel's stream to a file
 * with ffmpeg between the program's times, then makes it a file of the hidden Recordings library so
 * it plays like anything else. At most `recordingLimit` at once: each is one more connection to the
 * channel's provider. The organize task (livetv-organize.ts) can move them into the libraries.
 */
@Injectable()
export class LiveRecorderService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LiveRecorderService.name);
  private readonly captures = new Map<string, ICapture>();
  private readonly finishing = new Set<string>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private ticking = false;
  private expandedAt = 0;

  constructor(
    @InjectRepository(LiveTvRecording) private readonly recordings: Repository<LiveTvRecording>,
    @InjectRepository(LiveTvSeriesRule) private readonly rules: Repository<LiveTvSeriesRule>,
    @InjectRepository(LiveTvSettings) private readonly settingsRepo: Repository<LiveTvSettings>,
    @InjectRepository(LiveTvChannel) private readonly channels: Repository<LiveTvChannel>,
    @InjectRepository(LiveTvProgram) private readonly programs: Repository<LiveTvProgram>,
    @InjectRepository(LibraryRoot) private readonly roots: Repository<LibraryRoot>,
    @InjectRepository(MediaFile) private readonly files: Repository<MediaFile>,
    @InjectRepository(PlaybackState) private readonly states: Repository<PlaybackState>,
    private readonly ffmpeg: FfmpegService,
  ) {}

  onModuleInit() {
    // Recordings still "recording" were cut off by a restart: the first tick carries on with the
    // ones whose program hasn't ended (appending to the same file) and finishes the rest.
    this.timer = setInterval(() => { void this.tick(); }, TICK_MS);
    setTimeout(() => { void this.tick(); }, 3_000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    for (const capture of this.captures.values()) {
      capture.stopping = true;
      capture.proc?.kill();
    }
  }

  // ── Settings ─────────────────────────────────────────────────────────────

  /**
   * "Kage Recordings" on the drive the server runs from: at the top of it on Windows (C:\, D:\);
   * on a Mac or Linux the top of the system disk ("/") isn't writable, so it's the top of the
   * external disk the server is on (/Volumes/X, /mnt/x, /media/user/x), else the home folder.
   */
  dirDefault() {
    const here = path.resolve(__dirname);
    if (process.platform === 'win32') return path.join(path.parse(here).root, 'Kage Recordings');
    const volume = /^(\/Volumes\/[^/]+|\/mnt\/[^/]+|\/media\/[^/]+\/[^/]+)(\/|$)/.exec(here)?.[1];
    return path.join(volume ?? os.homedir(), 'Kage Recordings');
  }

  async settingsGet() {
    return (await this.settingsRepo.findOneBy({ id: 1 })) ?? this.settingsRepo.create({ id: 1, recordingsDir: null, recordingLimit: 2 });
  }

  async dirGet() {
    return (await this.settingsGet()).recordingsDir || this.dirDefault();
  }

  async settingsSave(body: { recordingsDir?: unknown; recordingLimit?: unknown }) {
    const row = await this.settingsGet();
    if (body.recordingsDir !== undefined) {
      const raw = typeof body.recordingsDir === 'string' ? body.recordingsDir.trim() : '';
      if (!raw) row.recordingsDir = null;
      else {
        if (!path.isAbsolute(raw)) throw new BadRequestException('Use a full folder path, like D:\\Recordings');
        const dir = path.resolve(raw);
        try {
          fs.mkdirSync(dir, { recursive: true });
          const probe = path.join(dir, `.kage-write-test-${process.pid}`);
          fs.writeFileSync(probe, '');
          fs.rmSync(probe, { force: true });
        } catch {
          throw new BadRequestException("The server can't write to that folder");
        }
        row.recordingsDir = path.resolve(dir) === path.resolve(this.dirDefault()) ? null : dir;
      }
    }
    if (body.recordingLimit !== undefined) {
      const limit = Math.round(Number(body.recordingLimit));
      if (!Number.isFinite(limit) || limit < 1 || limit > LIMIT_MAX) throw new BadRequestException(`Recordings at once: 1 to ${LIMIT_MAX}`);
      row.recordingLimit = limit;
    }
    await this.settingsRepo.save(row);
    await this.rootEnsure();
    return this.settingsView();
  }

  async settingsView() {
    const row = await this.settingsGet();
    return {
      recordingsDir: row.recordingsDir || this.dirDefault(),
      recordingsDirDefault: this.dirDefault(),
      recordingLimit: row.recordingLimit,
    };
  }

  /** Free and total space where recordings go, and what recordings take. */
  async storage() {
    const dir = await this.dirGet();
    let probe = dir;
    while (!fs.existsSync(probe) && path.dirname(probe) !== probe) probe = path.dirname(probe);
    let free: number | null = null;
    let total: number | null = null;
    try {
      const stats = await fs.promises.statfs(probe);
      free = stats.bavail * stats.bsize;
      total = stats.blocks * stats.bsize;
    } catch {
      /* unknown */
    }
    const used: Array<{ n: number | null }> = await this.recordings.query(
      "SELECT SUM(size) AS n FROM live_tv_recordings WHERE status = 'done' AND movedTo IS NULL",
    );
    const recordings = Number(used[0]?.n) || 0;
    return {
      dir,
      free,
      total,
      recordings,
      hoursLeft: free == null ? null : Math.floor(free / HD_BYTES_PER_HOUR),
    };
  }

  /** The hidden library recordings are files of, at the current folder. */
  private async rootEnsure() {
    const dir = await this.dirGet();
    let root = await this.roots.findOneBy({ id: RECORDINGS_ROOT_ID });
    if (!root) root = this.roots.create({ id: RECORDINGS_ROOT_ID, kind: LibraryKind.RECORDINGS, access: 'all', lookupCovers: false, path: dir });
    if (root.path !== dir || root.kind !== LibraryKind.RECORDINGS) {
      root.path = dir;
      root.kind = LibraryKind.RECORDINGS;
    }
    return this.roots.save(root);
  }

  // ── Scheduling ───────────────────────────────────────────────────────────

  private async programFind(channelId: unknown, start: unknown) {
    const at = Number(start);
    if (typeof channelId !== 'string' || !Number.isFinite(at)) throw new BadRequestException('Pick a program');
    const program = await this.programs.findOneBy({ channelId, start: at });
    if (!program) throw new NotFoundException("That program isn't in the guide any more");
    if (program.stop <= Date.now()) throw new BadRequestException('That program has already ended');
    const channel = await this.channels.findOneBy({ id: channelId });
    if (!channel) throw new NotFoundException('No such channel');
    return { program, channel };
  }

  private fromProgram(program: LiveTvProgram, channel: LiveTvChannel, userId: string | null, seriesId: string | null) {
    return this.recordings.create({
      channelId: channel.id,
      channelName: channel.name,
      start: program.start,
      stop: program.stop,
      title: textClean(program.title) || channel.name,
      subtitle: textClean(program.subtitle) || null,
      description: program.description,
      category: program.category,
      image: program.image,
      episode: program.episode,
      kind: recordingKindGuess(program),
      status: 'scheduled',
      seriesId,
      userId,
    });
  }

  /** { channelId, start }: record that program (now, if it's on). */
  async record(userId: string, body: { channelId?: unknown; start?: unknown }) {
    const { program, channel } = await this.programFind(body.channelId, body.start);
    // A recording stopped part way (done) leaves the airing free to record again, as a new file.
    let row = await this.recordings.findOneBy({ channelId: channel.id, start: program.start, status: In(['scheduled', 'recording', 'skipped', 'failed']) });
    if (row && (row.status === 'scheduled' || row.status === 'recording')) return this.view();
    if (row) row.status = 'scheduled';
    else row = this.fromProgram(program, channel, userId, null);
    row.error = null;
    await this.recordings.save(row);
    void this.tick();
    return this.view();
  }

  /** { channelId, start }: record every airing of that program's title on that channel. */
  async seriesAdd(userId: string, body: { channelId?: unknown; start?: unknown }) {
    const { program, channel } = await this.programFind(body.channelId, body.start);
    const title = textClean(program.title);
    const key = titleKey(title);
    if (!key) throw new BadRequestException('That program has no title to follow');
    const existing = await this.rules.findOneBy({ channelId: channel.id, titleKey: key });
    if (!existing) {
      await this.rules.save(this.rules.create({ channelId: channel.id, channelName: channel.name, title, titleKey: key, image: program.image, userId }));
    }
    await this.expand();
    void this.tick();
    return this.view();
  }

  async seriesRemove(id: string) {
    const rule = await this.rules.findOneBy({ id });
    if (!rule) throw new NotFoundException('No such series');
    await this.recordings.delete({ seriesId: id, status: In(['scheduled', 'skipped']) });
    await this.recordings.update({ seriesId: id }, { seriesId: null });
    await this.rules.delete({ id });
    return this.view();
  }

  /**
   * A scheduled one-off goes; a series airing is skipped (so the rule doesn't add it back); one
   * being recorded stops now and keeps what it has.
   */
  async cancel(id: string) {
    const row = await this.recordings.findOneBy({ id });
    if (!row) throw new NotFoundException('No such recording');
    if (row.status === 'recording') {
      // Recorded up to now (the stop time is kept), and finished at once: no padding after a Stop.
      const capture = this.captures.get(id);
      if (capture) capture.stopAt = Date.now();
      await this.recordings.update({ id }, { stop: Math.min(row.stop, Date.now()) });
      await this.finish(id);
    } else if (row.status === 'scheduled') {
      if (row.seriesId) await this.recordings.update({ id }, { status: 'skipped' });
      else await this.recordings.delete({ id });
    } else {
      throw new ConflictException("That recording isn't scheduled");
    }
    return this.view();
  }

  /** Deletes a finished (or failed) recording and its file. One the organize task moved keeps its file: it's in a library now. */
  async remove(id: string) {
    const row = await this.recordings.findOneBy({ id });
    if (!row) throw new NotFoundException('No such recording');
    if (row.status === 'recording' || row.status === 'scheduled') throw new ConflictException('Cancel it first');
    if (!row.movedTo && row.filePath) {
      try {
        await fs.promises.rm(row.filePath, { force: true });
      } catch (err) {
        throw new ConflictException(`The file couldn't be deleted: ${err instanceof Error ? err.message : err}`);
      }
      const folder = path.dirname(row.filePath);
      // The show's folder goes with its last recording.
      if (path.resolve(folder) !== path.resolve(await this.dirGet())) await fs.promises.rmdir(folder).catch(() => undefined);
    }
    if (row.fileId) await this.fileForget(row.fileId);
    await this.recordings.delete({ id });
    return this.view();
  }

  async fileForget(fileId: string) {
    await this.states.delete({ itemKind: ItemKind.RECORDING, itemId: fileId });
    await this.files.delete({ id: fileId });
  }

  /** Everything the Live page shows about recording. */
  async view(userId?: string) {
    const now = Date.now();
    const [rows, rules, settings] = await Promise.all([
      this.recordings.find({ order: { start: 'DESC' } }),
      this.rules.find({ order: { createdAt: 'ASC' } }),
      this.settingsGet(),
    ]);
    const active = rows.filter((row) => (row.status === 'scheduled' || row.status === 'recording') && row.stop > now);
    const conflicts = conflictsOf(active, settings.recordingLimit);
    const progress = new Map<string, { share: number; position: number }>();
    if (userId) {
      const ids = rows.map((row) => row.fileId).filter((id): id is string => Boolean(id));
      if (ids.length) {
        const states = await this.states.find({ where: { userId, itemKind: ItemKind.RECORDING, itemId: In(ids) } });
        for (const state of states) {
          if (state.watched) progress.set(state.itemId, { share: 1, position: 0 });
          else if (state.durationSeconds > 0) {
            progress.set(state.itemId, { share: Math.min(1, state.positionSeconds / state.durationSeconds), position: state.positionSeconds });
          }
        }
      }
    }
    const moved = await this.movedLinks(rows.filter((row) => row.movedTo));
    return {
      limit: settings.recordingLimit,
      recordings: rows.filter((row) => row.status !== 'skipped').map((row) => ({
        id: row.id,
        channelId: row.channelId,
        channelName: row.channelName,
        start: row.start,
        stop: row.stop,
        title: row.title,
        subtitle: row.subtitle,
        description: row.description,
        image: row.image,
        episode: row.episode,
        kind: row.kind,
        status: row.status,
        seriesId: row.seriesId,
        fileId: row.fileId,
        size: row.size,
        duration: row.duration,
        recordedAt: row.recordedAt,
        error: row.error,
        movedKind: row.movedKind,
        link: moved.get(row.id) ?? null,
        progress: row.fileId ? progress.get(row.fileId)?.share ?? 0 : 0,
        position: row.fileId ? progress.get(row.fileId)?.position ?? 0 : 0,
        conflict: conflicts.get(row.id) ?? null,
      })),
      // Airings a series rule has been told to leave out: the guide's red dots skip them too.
      skipped: rows.filter((row) => row.status === 'skipped' && row.stop > now).map((row) => ({ channelId: row.channelId, start: row.start })),
      series: rules.map((rule) => ({
        id: rule.id,
        channelId: rule.channelId,
        channelName: rule.channelName,
        title: rule.title,
        image: rule.image,
        upcoming: active.filter((row) => row.seriesId === rule.id).length,
      })),
    };
  }

  /** Where a moved recording now lives in the library (once the scan has found it there). */
  private async movedLinks(rows: LiveTvRecording[]) {
    const out = new Map<string, { kind: 'movie' | 'series'; id: string }>();
    if (!rows.length) return out;
    const files = await this.files.find({
      where: { path: In(rows.map((row) => row.movedTo as string)) },
      relations: ['episode'],
    });
    const byPath = new Map(files.map((file) => [file.path, file]));
    for (const row of rows) {
      const file = byPath.get(row.movedTo as string);
      if (file?.movieId) out.set(row.id, { kind: 'movie', id: file.movieId });
      else if (file?.episode?.seriesId) out.set(row.id, { kind: 'series', id: file.episode.seriesId });
    }
    return out;
  }

  // ── Recording ────────────────────────────────────────────────────────────

  private async tick() {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const now = Date.now();
      if (now - this.expandedAt > EXPAND_MS) await this.expand();
      const rows = await this.recordings.find({ where: { status: In(['scheduled', 'recording']), start: LessThan(now + PAD_BEFORE_MS + TICK_MS) } });
      if (!rows.length && !this.captures.size) return;
      const settings = await this.settingsGet();
      const neighbours = await this.recordings.find({
        where: { status: In(['scheduled', 'recording', 'done']), stop: MoreThan(now - 6 * 3600_000) },
      });
      const window = (row: LiveTvRecording) => {
        // Back to back on the same channel: no padding between them (one would cut into the other).
        const before = neighbours.some((other) => other.id !== row.id && other.channelId === row.channelId && other.stop === row.start);
        const after = neighbours.some((other) => other.id !== row.id && other.channelId === row.channelId && other.start === row.stop);
        return { from: row.start - (before ? 0 : PAD_BEFORE_MS), to: row.stop + (after ? 0 : PAD_AFTER_MS) };
      };
      for (const row of rows.sort((a, b) => a.start - b.start || +new Date(a.createdAt) - +new Date(b.createdAt))) {
        const { from, to } = window(row);
        const capture = this.captures.get(row.id);
        if (capture) {
          capture.stopAt = Math.min(capture.stopAt, to);
          continue;
        }
        if (this.finishing.has(row.id)) continue;
        if (now >= to) {
          if (row.status === 'recording') void this.finish(row.id);
          else await this.recordings.update({ id: row.id }, { status: 'failed', error: "Missed: the server wasn't running" });
          continue;
        }
        if (now < from) continue;
        if (row.status === 'scheduled') {
          // Only recordings that overlap this program count (one finishing its padding doesn't).
          const busy = [...this.captures.keys()].filter((id) => {
            const other = neighbours.find((n) => n.id === id);
            return other && other.stop > row.start && other.start < row.stop;
          }).length;
          if (busy >= settings.recordingLimit) {
            await this.recordings.update({ id: row.id }, {
              status: 'failed',
              error: `${busy} other recording${busy === 1 ? ' was' : 's were'} already running (the limit is ${settings.recordingLimit})`,
            });
            continue;
          }
        }
        await this.captureStart(row, to);
      }
      for (const [id, capture] of this.captures) {
        if (capture.stopping) continue;
        if (Date.now() >= capture.stopAt) {
          void this.finish(id);
          continue;
        }
        if (!capture.proc && !capture.starting && Date.now() >= capture.retryAt) {
          const row = await this.recordings.findOneBy({ id });
          if (row) this.spawnCapture(row, capture);
        }
      }
    } catch (err) {
      this.logger.warn(`Recording tick failed: ${err instanceof Error ? err.message : err}`);
    } finally {
      this.ticking = false;
    }
  }

  /** Series rules → scheduled airings from the guide (and airings the guide has since moved dropped). */
  private async expand() {
    this.expandedAt = Date.now();
    const now = Date.now();
    const rules = await this.rules.find();
    for (const rule of rules) {
      const channel = await this.channels.findOneBy({ id: rule.channelId });
      if (!channel) continue;
      const upcoming = (await this.programs.find({ where: { channelId: rule.channelId, stop: MoreThan(now) }, order: { start: 'ASC' } }));
      const airings = upcoming.filter((program) => titleKey(program.title) === rule.titleKey);
      const existing = await this.recordings.find({ where: { channelId: rule.channelId, stop: MoreThan(now) } });
      const starts = new Set(existing.map((row) => row.start));
      // Episodes already recorded for this rule aren't recorded again (reruns).
      const done = await this.recordings.find({ where: { seriesId: rule.id, status: 'done' } });
      const doneKeys = new Set(done.map((row) => episodeKeyOf(row)).filter(Boolean));
      for (const program of airings) {
        if (starts.has(program.start)) continue;
        const key = episodeKeyOf(program);
        if (key && doneKeys.has(key)) continue;
        await this.recordings.save(this.fromProgram(program, channel, rule.userId, rule.id));
        starts.add(program.start);
      }
      // A series airing the guide no longer has at that time (it moved): dropped, if the guide
      // still covers that time (a guide that failed to load doesn't empty the schedule).
      const airingStarts = new Set(airings.map((program) => program.start));
      for (const row of existing) {
        if (row.seriesId !== rule.id || row.status !== 'scheduled' || row.start <= now || airingStarts.has(row.start)) continue;
        const covered = upcoming.some((program) => program.start <= row.start && program.stop > row.start);
        if (covered) await this.recordings.delete({ id: row.id });
      }
    }
  }

  private async captureStart(row: LiveTvRecording, stopAt: number) {
    if (!row.filePath) {
      const dir = path.join(await this.dirGet(), fileSafe(row.title));
      // "Title - Episode (2026-12-03 2100)": when the recording began (a block already on starts now).
      const name = `${fileSafe(row.title)}${row.subtitle ? ` - ${fileSafe(row.subtitle)}` : ''} (${stamp(Math.max(row.start, Date.now()))})`;
      row.filePath = path.join(dir, `${name}.ts`);
    }
    try {
      await fs.promises.mkdir(path.dirname(row.filePath), { recursive: true });
    } catch {
      await this.recordings.update({ id: row.id }, { status: 'failed', error: `Can't write to ${path.dirname(row.filePath)}` });
      return;
    }
    row.status = 'recording';
    row.error = null;
    row.recordedAt ??= Date.now();
    await this.recordings.save(row);
    const capture: ICapture = { proc: null, out: null, stopAt, retryAt: 0, emptyRuns: 0, stopping: false, starting: false };
    this.captures.set(row.id, capture);
    this.logger.log(`Recording started (${this.captures.size} running)`);
    this.spawnCapture(row, capture);
  }

  /** One ffmpeg run, appended to the recording's file (MPEG-TS joins end to end). Never two at once. */
  private spawnCapture(row: LiveTvRecording, capture: ICapture) {
    if (capture.proc || capture.starting || capture.stopping) return;
    capture.starting = true;
    void (async () => {
      let binary: string | null | undefined;
      let channel: LiveTvChannel | null;
      try {
        binary = (await this.ffmpeg.resolve()).ffmpeg;
        channel = await this.channels.findOneBy({ id: row.channelId });
      } catch (err) {
        capture.starting = false;
        capture.retryAt = Date.now() + RETRY_MS;
        this.logger.warn(`Starting a recording's capture failed: ${err instanceof Error ? err.message : err}`);
        return;
      }
      capture.starting = false;
      if (capture.stopping || capture.proc) return;
      if (!binary || !channel) {
        capture.stopping = true;
        this.captures.delete(row.id);
        await this.recordings.update({ id: row.id }, { status: 'failed', error: !binary ? "ffmpeg isn't installed on the server" : 'The channel is gone' });
        return;
      }
      const args = [
        '-hide_banner', '-loglevel', 'error', '-nostdin',
        '-user_agent', channel.userAgent || BROWSER_UA,
        ...(channel.referrer ? ['-referer', channel.referrer] : []),
        '-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_on_network_error', '1', '-reconnect_delay_max', '10',
        '-rw_timeout', '20000000',
        '-fflags', '+genpts+discardcorrupt',
        '-i', channel.streamUrl,
        '-map', '0:v:0?', '-map', '0:a?',
        // Video as it comes; audio as AAC so the finished file plays in a browser too.
        '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k',
        '-f', 'mpegts', 'pipe:1',
      ];
      const proc = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      const out = fs.createWriteStream(row.filePath as string, { flags: 'a' });
      let wrote = 0;
      let stderr = '';
      proc.stdout?.on('data', (chunk: Buffer) => { wrote += chunk.length; });
      proc.stdout?.pipe(out);
      // A full or vanished drive: this run ends (and is retried), the server carries on.
      out.on('error', (err) => {
        stderr += `
Can't write the file: ${err.message}`;
        proc.kill();
      });
      proc.stderr?.on('data', (data: Buffer) => { stderr = (stderr + data.toString()).slice(-2000); });
      capture.proc = proc;
      capture.out = out;
      const ended = () => {
        if (capture.proc !== proc) return;
        capture.proc = null;
        capture.out = null;
        if (capture.stopping) return;
        capture.emptyRuns = wrote ? 0 : capture.emptyRuns + 1;
        capture.retryAt = Date.now() + RETRY_MS;
        // Addresses (often carrying the account's name and password) stay out of the log.
        const reason = stderr.replace(/\b[a-z]+:\/\/\S+/gi, '<address>').trim().split('\n').pop() || 'the stream ended';
        this.logger.warn(`A recording's stream stopped early (${reason}); trying again`);
        void this.recordings.update({ id: row.id }, { error: `The stream dropped: ${reason}` }).catch(() => undefined);
        if (capture.emptyRuns >= 12) capture.stopAt = Date.now();
      };
      proc.on('exit', ended);
      proc.on('error', ended);
    })();
  }

  /** Stops the capture, makes an MP4 of what was recorded and adds it to the Recordings library. */
  private async finish(id: string) {
    if (this.finishing.has(id)) return;
    this.finishing.add(id);
    const capture = this.captures.get(id);
    try {
      if (capture) {
        capture.stopping = true;
        const { proc, out } = capture;
        if (proc && proc.exitCode === null) {
          const exited = new Promise<void>((resolve) => proc.once('exit', () => resolve()));
          proc.kill();
          await Promise.race([exited, new Promise((resolve) => setTimeout(resolve, 5_000))]);
        }
        // The pipe ends the file when ffmpeg's output does.
        if (out && !out.closed) {
          await Promise.race([new Promise<void>((resolve) => { out.once('close', () => resolve()); }), new Promise((resolve) => setTimeout(resolve, 5_000))]);
          if (!out.closed) out.destroy();
        }
        this.captures.delete(id);
      }
      const row = await this.recordings.findOneBy({ id });
      if (!row) return;
      const raw = row.filePath;
      const size = raw && fs.existsSync(raw) ? fs.statSync(raw).size : 0;
      if (!raw || size < MIN_BYTES) {
        if (raw) await fs.promises.rm(raw, { force: true }).catch(() => undefined);
        row.status = 'failed';
        row.error = row.error ? `Nothing was recorded. ${row.error}` : 'Nothing was recorded';
        row.filePath = null;
        await this.recordings.save(row);
        return;
      }
      const finalPath = await this.remux(raw);
      const stat = fs.statSync(finalPath);
      const root = await this.rootEnsure();
      const file = await this.fileAdd(finalPath, root.id, stat);
      row.status = 'done';
      row.error = null;
      row.filePath = finalPath;
      row.fileId = file.id;
      row.size = stat.size;
      row.duration = file.duration || Math.max(0, (Math.min(Date.now(), row.stop) - row.start) / 1000);
      await this.recordings.save(row);
      this.logger.log(`Recording finished (${(stat.size / 1e6).toFixed(0)} MB)`);
    } catch (err) {
      this.logger.warn(`Finishing a recording failed: ${err instanceof Error ? err.message : err}`);
      await this.recordings.update({ id }, { status: 'failed', error: err instanceof Error ? err.message : String(err) }).catch(() => undefined);
    } finally {
      this.finishing.delete(id);
    }
  }

  /** The recorded MPEG-TS as an MP4 (seekable, plays in a browser); the .ts stays if that fails. */
  private async remux(tsPath: string): Promise<string> {
    const binary = (await this.ffmpeg.resolve()).ffmpeg;
    if (!binary) return tsPath;
    const mp4 = tsPath.replace(/\.ts$/i, '.mp4');
    const ok = await new Promise<boolean>((resolve) => {
      const proc = spawn(binary, [
        '-hide_banner', '-loglevel', 'error', '-nostdin', '-y',
        '-fflags', '+genpts+discardcorrupt', '-i', tsPath,
        '-map', '0:v?', '-map', '0:a?', '-c', 'copy',
        '-avoid_negative_ts', 'make_zero', '-movflags', '+faststart',
        mp4,
      ], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
      proc.stderr?.resume();
      proc.on('exit', (code) => resolve(code === 0));
      proc.on('error', () => resolve(false));
    });
    const size = (file: string) => (fs.existsSync(file) ? fs.statSync(file).size : 0);
    if (ok && size(mp4) > size(tsPath) * 0.8) {
      await fs.promises.rm(tsPath, { force: true }).catch(() => undefined);
      return mp4;
    }
    await fs.promises.rm(mp4, { force: true }).catch(() => undefined);
    this.logger.warn('A recording stays as MPEG-TS (it could not be made an MP4)');
    return tsPath;
  }

  private async fileAdd(filePath: string, rootId: string, stat: fs.Stats) {
    let probe: Awaited<ReturnType<FfmpegService['probe']>> | null = null;
    try {
      probe = await this.ffmpeg.probe(filePath);
    } catch (err) {
      this.logger.warn(`ffprobe failed for a recording: ${err instanceof Error ? err.message : err}`);
    }
    const existing = await this.files.findOneBy({ path: filePath });
    const file = existing ?? this.files.create({ path: filePath });
    Object.assign(file, {
      libraryRootId: rootId,
      size: stat.size,
      mtime: Math.floor(stat.mtimeMs),
      duration: probe?.duration ?? null,
      videoCodec: probe?.videoCodec ?? null,
      audioCodecs: JSON.stringify(probe?.audioCodecs ?? []),
      width: probe?.width ?? null,
      height: probe?.height ?? null,
      ...(probe ? { hdrKind: probe.hdrKind } : {}),
      ffprobeJson: probe ? JSON.stringify(probe.raw) : null,
      updatedAt: new Date(),
    });
    return this.files.save(file);
  }

  /** The recording a media file is (for the player's title), or null. */
  async forFile(fileId: string) {
    return this.recordings.findOneBy({ fileId });
  }

  /** For the organize task: finished recordings still in the Recordings folder. */
  async organizable() {
    const rows = await this.recordings.find({ where: { status: 'done', movedTo: IsNull() }, order: { start: 'ASC' } });
    return rows.filter((row) => row.filePath && row.fileId);
  }

  /** The organize task moved it: the library's scan takes the file from here. */
  async moved(row: LiveTvRecording, to: string, kind: 'tv' | 'movie') {
    if (row.fileId) await this.fileForget(row.fileId);
    const folder = row.filePath ? path.dirname(row.filePath) : null;
    await this.recordings.update({ id: row.id }, { movedTo: to, movedKind: kind, filePath: to, fileId: null });
    if (folder && path.resolve(folder) !== path.resolve(await this.dirGet())) await fs.promises.rmdir(folder).catch(() => undefined);
  }
}

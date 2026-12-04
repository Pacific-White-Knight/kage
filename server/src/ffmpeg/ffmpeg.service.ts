import { Injectable, Logger } from '@nestjs/common';
import { execFile, spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import { appConfigResolved } from '../config/app-config';
import { HdrKind } from '../common/enums';
import { DRIVE_HEADER_READ, driveRead } from '../common/drive-limit';
import { Limit, WeightedLimit } from '../common/limit';
import { envGet } from '../config/env';
import { commandLookup, gpuDecode, toolDirs } from '../platform/os';
import { dataDirGet } from '../config/data-dir';
import { FFMPEG_BUILD_VERSION, ffmpegBuildFor, ffmpegIsFull } from './ffmpeg-builds';
import { FfmpegFetchPhase, ffmpegFetch, ffmpegManagedFind } from './ffmpeg-fetch';

const execFileAsync = promisify(execFile);

export interface IChapter {
  start: number;
  end: number;
  title: string;
}

export interface IFfmpegCapabilities {
  chromaprint: boolean;
  blackframe: boolean;
  /** zscale + tonemap filters (HDR frames to SDR for episode stills). */
  tonemap: boolean;
}

/** Where the ffmpeg in use came from: Settings / FFMPEG_PATH, the PATH, or Kage's own download. */
export type FfmpegSource = 'settings' | 'system' | 'kage' | null;

/** Kage's own ffmpeg download (ffmpeg-fetch), for Settings and the tray app. */
export interface IFfmpegInstall {
  state: 'idle' | 'downloading' | 'done' | 'failed' | 'unavailable';
  phase: FfmpegFetchPhase | null;
  /** Bytes so far and in all, while downloading. */
  done: number;
  total: number;
  error: string | null;
}

/** What an ffmpeg can do that Kage needs (by its muxers and filters). */
const capabilitiesProbe = async (bin: string): Promise<IFfmpegCapabilities> => {
  const list = async (what: string) => {
    try {
      const { stdout, stderr } = await execFileAsync(bin, ['-hide_banner', what], { windowsHide: true, maxBuffer: 2 * 1024 * 1024, timeout: 20_000 });
      return `${stdout}\n${stderr}`.toLowerCase();
    } catch {
      return '';
    }
  };
  const [muxers, filters] = await Promise.all([list('-muxers'), list('-filters')]);
  return {
    chromaprint: muxers.includes('chromaprint'),
    blackframe: filters.includes('blackdetect'),
    tonemap: /\bzscale\b/.test(filters) && /\btonemap\b/.test(filters),
  };
};

export interface IAudioTrack {
  index: number;
  streamIndex: number;
  language: string | null;
  title: string | null;
  codec: string;
  channels: number | null;
  channelLayout: string | null;
  isDefault: boolean;
}

export interface IProbeResult {
  duration: number | null;
  videoCodec: string | null;
  audioCodecs: string[];
  audioTracks: IAudioTrack[];
  width: number | null;
  height: number | null;
  hdrKind: HdrKind;
  raw: Record<string, unknown>;
}

const analysisConcurrencyGet = () => {
  const raw = Number(envGet('FFMPEG_CONCURRENCY'));
  if (Number.isFinite(raw) && raw >= 1) return Math.min(32, Math.floor(raw));
  const cpus = typeof os.availableParallelism === 'function'
    ? os.availableParallelism()
    : (os.cpus()?.length || 8);
  // Most analysis work is on our own SSD caches (fingerprints of cached audio); reads of the
  // library drives are limited separately, per drive (common/drive-limit). So use the CPU.
  return Math.min(24, Math.max(4, cpus - 4));
};

/**
 * Whole-episode GPU frame decodes at once, in 1080p-equivalents (a 4K stream counts 4). Measured
 * on an RTX 5090 (4K HEVC): 1 stream 17x realtime, 2 26x, 4 35x at ~84% decoder load.
 */
const GPU_DECODE_UNITS = (() => {
  const raw = Number(envGet('GPU_UNITS'));
  return Number.isFinite(raw) && raw >= 1 ? Math.min(64, raw) : 16;
})();
const GPU_DECODE_MAX = 16;
/** Frames a second blackdetect looks at on the GPU path (dark runs to within 1 / this). */
const BLACK_GPU_FPS = 4;

interface IVideoInfo {
  codec: string;
  pixFmt: string;
  width: number;
  height: number;
}

/**
 * The format the GPU decoder (D3D11VA on Windows, VideoToolbox on a Mac) copies this video's frames
 * back in, or null when it can't decode it.
 */
const gpuDownloadFormat = (info: IVideoInfo | null): string | null => {
  if (!info) return null;
  const eight = /^(yuv420p|yuvj420p|nv12)$/.test(info.pixFmt);
  const ten = /^(yuv420p10(le)?|p010(le)?)$/.test(info.pixFmt);
  if (info.codec === 'h264' || info.codec === 'mpeg2video' || info.codec === 'vc1') return eight ? 'nv12' : null;
  if (info.codec === 'hevc' || info.codec === 'vp9' || info.codec === 'av1') return eight ? 'nv12' : ten ? 'p010le' : null;
  return null;
};

@Injectable()
export class FfmpegService {
  private readonly logger = new Logger(FfmpegService.name);
  private ffmpegPath: string | null = null;
  private ffprobePath: string | null = null;
  private source: FfmpegSource = null;
  private resolved = false;
  private resolving: Promise<void> | null = null;
  private generation = 0;
  private install: IFfmpegInstall = { state: 'idle', phase: null, done: 0, total: 0, error: null };
  private installFailures = 0;
  private installRetry: ReturnType<typeof setTimeout> | null = null;
  private capabilitiesCache: IFfmpegCapabilities | null = null;
  private chromaprintLogged = false;
  private readonly analysisConcurrency = analysisConcurrencyGet();
  private readonly analysisLimit = new Limit(this.analysisConcurrency);
  private readonly gpuLimit = new WeightedLimit(GPU_DECODE_UNITS, GPU_DECODE_MAX);
  /** Video stream format per path (frame decodes ask twice per file: opening, then whole). */
  private readonly videoInfoCache = new Map<string, Promise<IVideoInfo | null>>();
  private inflightSeq = 0;
  private readonly inflight = new Map<number, { name: string; started: number }>();
  private summaryTimer: ReturnType<typeof setInterval> | null = null;

  /**
   * Which ffmpeg and ffprobe to run, chosen once (again after Kage's own finishes downloading or
   * the paths change in Settings): the one set in Settings / FFMPEG_PATH; else a full one on the
   * PATH; else Kage's own (ffmpeg-fetch); else a limited one on the PATH. Kage's own is downloaded
   * in the background when neither of the first two is there (see installStart).
   */
  async resolve(): Promise<{ ffmpeg: string | null; ffprobe: string | null }> {
    if (this.resolved) return { ffmpeg: this.ffmpegPath, ffprobe: this.ffprobePath };
    this.resolving ??= this.pick().finally(() => { this.resolving = null; });
    await this.resolving;
    return { ffmpeg: this.ffmpegPath, ffprobe: this.ffprobePath };
  }

  private async pick() {
    const generation = this.generation;
    const config = appConfigResolved();
    const managed = ffmpegManagedFind(dataDirGet());
    const probeSet = config.ffprobePath ? await this.binaryFind(config.ffprobePath) : null;
    let ffmpeg: string | null;
    let ffprobe: string | null;
    let source: FfmpegSource;
    let wantOwn = false;
    if (config.ffmpegPath) {
      ffmpeg = await this.binaryFind(config.ffmpegPath);
      ffprobe = probeSet ?? (await this.binaryFind('ffprobe')) ?? managed?.ffprobe ?? null;
      source = 'settings';
    } else {
      const system = await this.binaryFind('ffmpeg');
      const systemProbe = probeSet ?? (await this.binaryFind('ffprobe'));
      const systemFull = system ? ffmpegIsFull(await capabilitiesProbe(system)) : false;
      if (system && systemFull) {
        [ffmpeg, ffprobe, source] = [system, systemProbe, 'system'];
      } else if (managed) {
        [ffmpeg, ffprobe, source] = [managed.ffmpeg, probeSet ?? managed.ffprobe, 'kage'];
      } else {
        [ffmpeg, ffprobe, source] = [system, systemProbe, system ? 'system' : null];
      }
      wantOwn = !systemFull && !managed?.current;
    }
    if (generation !== this.generation) return; // reset while looking: the next resolve looks again
    this.ffmpegPath = ffmpeg;
    this.ffprobePath = ffprobe;
    this.source = source;
    this.capabilitiesCache = null;
    this.resolved = true;
    if (!ffmpeg) this.logger.warn('ffmpeg not found');
    if (!ffprobe) this.logger.warn('ffprobe not found');
    if (ffmpeg) {
      const caps = await this.capabilities();
      this.logger.log(`ffmpeg ${source} ${ffmpeg}: chromaprint=${caps.chromaprint} blackframe=${caps.blackframe} tonemap=${caps.tonemap} concurrency=${this.analysisConcurrency}`);
    }
    if (wantOwn) this.installStart();
  }

  /**
   * Looks for ffmpeg again on the next use, and tells whoever cached something about the old one
   * (generationGet). After Settings changes the paths, and after Kage's own ffmpeg installs.
   */
  reset() {
    this.generation += 1;
    this.resolved = false;
    this.capabilitiesCache = null;
    this.videoInfoCache.clear();
  }

  /** Changes whenever the ffmpeg in use may have: caches of what it can do compare against it. */
  generationGet() {
    return this.generation;
  }

  /** Whether Kage may download its own ffmpeg here (not in Docker, which brings its own). */
  private installAllowed() {
    if (envGet('FFMPEG_DOWNLOAD') === '0') return 'Turned off with KAGE_FFMPEG_DOWNLOAD=0';
    if (fs.existsSync('/.dockerenv') || process.env.KAGE_DOCKER === '1') return 'The Docker image brings its own ffmpeg';
    if (!ffmpegBuildFor()) return `Kage has no ready-made ffmpeg for ${process.platform} on ${process.arch}`;
    return null;
  }

  /**
   * Downloads and installs Kage's own ffmpeg in the background (once at a time); progress and
   * failures are in installStatus. A failed download is tried again by itself after a while (a
   * server started before the network was up), or now from Settings.
   */
  installStart(): IFfmpegInstall {
    if (this.install.state === 'downloading') return this.installStatus();
    const refused = this.installAllowed();
    if (refused) {
      this.install = { state: 'unavailable', phase: null, done: 0, total: 0, error: refused };
      return this.installStatus();
    }
    if (this.installRetry) clearTimeout(this.installRetry);
    this.installRetry = null;
    this.install = { state: 'downloading', phase: 'download', done: 0, total: ffmpegBuildFor()?.size ?? 0, error: null };
    this.logger.log(`Getting ffmpeg ${FFMPEG_BUILD_VERSION} (Jellyfin's portable build) for this ${process.platform} ${process.arch} server`);
    void ffmpegFetch(dataDirGet(), (phase, done, total) => {
      this.install = { ...this.install, phase, done, total };
    }).then((installed) => {
      this.logger.log(`ffmpeg ${installed.version} installed in ${path.dirname(installed.ffmpeg)}`);
      this.install = { state: 'done', phase: null, done: 0, total: 0, error: null };
      this.installFailures = 0;
      this.reset();
      void this.resolve();
    }, (err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      this.installFailures += 1;
      const minutes = Math.min(60, 4 ** (this.installFailures - 1));
      this.logger.warn(`Couldn't get ffmpeg (trying again in ${minutes} min): ${message}`);
      this.install = { state: 'failed', phase: null, done: 0, total: 0, error: message };
      // Looks again then: by that time ffmpeg may be installed by hand, or set in Settings.
      this.installRetry = setTimeout(() => {
        this.installRetry = null;
        this.reset();
        void this.resolve();
      }, minutes * 60_000);
      this.installRetry.unref?.();
    });
    return this.installStatus();
  }

  installStatus(): IFfmpegInstall {
    return { ...this.install };
  }

  async capabilities(): Promise<IFfmpegCapabilities> {
    await this.resolvePaths();
    if (this.capabilitiesCache) return this.capabilitiesCache;
    if (!this.ffmpegPath) return { chromaprint: false, blackframe: false, tonemap: false };
    this.capabilitiesCache = await capabilitiesProbe(this.ffmpegPath);
    if (!this.capabilitiesCache.chromaprint && !this.chromaprintLogged) {
      this.chromaprintLogged = true;
      this.logger.warn('This ffmpeg has no chromaprint, so intros and credits can\'t be matched: clear the ffmpeg path in Settings to use Kage\'s own');
    }
    return this.capabilitiesCache;
  }

  async statusGet() {
    const bins = await this.resolve();
    const caps = await this.capabilities();
    let version: string | null = null;
    if (bins.ffmpeg) {
      try {
        const { stdout, stderr } = await this.execTool('ffmpeg', ['-version']);
        version = `${stdout}\n${stderr}`.match(/ffmpeg version\s+(\S+)/i)?.[1] ?? null;
      } catch {
        version = null;
      }
    }
    return {
      ffmpeg: Boolean(bins.ffmpeg),
      ffprobe: Boolean(bins.ffprobe),
      ffmpegPath: bins.ffmpeg,
      ffprobePath: bins.ffprobe,
      source: this.source,
      version,
      chromaprint: caps.chromaprint,
      blackframe: caps.blackframe,
      tonemap: caps.tonemap,
      full: ffmpegIsFull(caps),
      install: this.installStatus(),
    };
  }

  private async resolvePaths() {
    if (this.resolved) return;
    await this.resolve();
  }

  concurrencyGet() {
    return this.analysisConcurrency;
  }

  gpuLimitText() {
    return `${GPU_DECODE_UNITS} GPU decode units (4K = 4)`;
  }

  ffmpegGet(): string {
    if (!this.ffmpegPath) throw new Error(this.missingText('ffmpeg'));
    return this.ffmpegPath;
  }

  ffprobeGet(): string {
    if (!this.ffprobePath) throw new Error(this.missingText('ffprobe'));
    return this.ffprobePath;
  }

  private missingText(tool: string) {
    if (this.install.state === 'downloading') return `${tool} is still downloading: try again in a minute`;
    return `${tool} is not available: see Settings → Server`;
  }

  async probe(filePath: string): Promise<IProbeResult> {
    await this.resolve();
    const ffprobe = this.ffprobeGet();
    const run = (forced: string[]) => execFileAsync(ffprobe, [
      '-v', 'quiet',
      '-print_format', 'json',
      '-show_format',
      '-show_streams',
      ...forced,
      filePath,
    ], { windowsHide: true, maxBuffer: 10 * 1024 * 1024 });
    let stdout: string;
    try {
      ({ stdout } = await run([]));
    } catch (err) {
      // Old radio rips: an MP3 inside a WAV (RIFF) wrapper behind an ID3 tag. ffprobe takes it
      // for a broken WAV; read as MP3 it's fine.
      if (path.extname(filePath).toLowerCase() !== '.mp3') throw err;
      ({ stdout } = await run(['-f', 'mp3']));
    }
    const raw = JSON.parse(stdout) as {
      format?: { duration?: string };
      streams?: Array<{
        codec_type?: string;
        codec_name?: string;
        width?: number;
        height?: number;
        color_transfer?: string;
        side_data_list?: Array<{ side_data_type?: string }>;
      }>;
    };
    const video = raw.streams?.find((stream) => stream.codec_type === 'video');
    const audioTracks = this.audioTracksFromRaw(raw);
    const duration = raw.format?.duration ? Number(raw.format.duration) : null;
    return {
      duration: Number.isFinite(duration) ? duration : null,
      videoCodec: video?.codec_name || null,
      audioCodecs: audioTracks.map((track) => track.codec),
      audioTracks,
      width: video?.width || null,
      height: video?.height || null,
      hdrKind: this.hdrKindDetect(video),
      raw: raw as Record<string, unknown>,
    };
  }

  async probeDiagnose(filePath: string) {
    await this.resolve();
    const ffprobe = this.ffprobeGet();
    const args = ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', filePath];
    const command = `${ffprobe} ${args.map((arg) => (/\s/.test(arg) ? `"${arg}"` : arg)).join(' ')}`;
    try {
      const { stdout, stderr } = await execFileAsync(ffprobe, args, { windowsHide: true, maxBuffer: 10 * 1024 * 1024 });
      let parsed: Record<string, unknown> | null = null;
      try { parsed = stdout.trim() ? JSON.parse(stdout) as Record<string, unknown> : null; } catch { parsed = null; }
      return { ok: true, command, stdout: stdout || '', stderr: stderr || '', parsed };
    } catch (err) {
      const failed = err as { message?: string; stdout?: string; stderr?: string };
      let parsed: Record<string, unknown> | null = null;
      try { parsed = failed.stdout?.trim() ? JSON.parse(failed.stdout) as Record<string, unknown> : null; } catch { parsed = null; }
      return {
        ok: false,
        command,
        stdout: failed.stdout || '',
        stderr: failed.stderr || '',
        parsed,
        error: failed.message || String(err),
      };
    }
  }

  audioTracksFromRaw(raw: unknown): IAudioTrack[] {
    const streams = (raw && typeof raw === 'object' && 'streams' in raw
      ? (raw as { streams?: Array<Record<string, unknown>> }).streams
      : []) || [];
    const tracks: IAudioTrack[] = [];
    for (const stream of streams) {
      if (stream.codec_type !== 'audio') continue;
      const tags = (stream.tags && typeof stream.tags === 'object' ? stream.tags : {}) as Record<string, unknown>;
      const disposition = (stream.disposition && typeof stream.disposition === 'object' ? stream.disposition : {}) as Record<string, unknown>;
      const tag = (key: string) => {
        const match = Object.entries(tags).find(([name]) => name.toLowerCase() === key);
        const value = match?.[1];
        return typeof value === 'string' && value.trim() ? value.trim() : null;
      };
      tracks.push({
        index: tracks.length,
        streamIndex: typeof stream.index === 'number' ? stream.index : tracks.length,
        language: tag('language'),
        title: tag('title') || tag('handler_name'),
        codec: typeof stream.codec_name === 'string' ? stream.codec_name : 'audio',
        channels: typeof stream.channels === 'number' ? stream.channels : null,
        channelLayout: typeof stream.channel_layout === 'string' ? stream.channel_layout : null,
        isDefault: Boolean(disposition.default),
      });
    }
    return tracks;
  }

  audioTracksFromFile(file: { audioCodecs?: string | null; ffprobeJson?: string | null }): IAudioTrack[] {
    if (file.ffprobeJson) {
      try {
        const tracks = this.audioTracksFromRaw(JSON.parse(file.ffprobeJson));
        if (tracks.length) return tracks;
      } catch {
        /* fall through */
      }
    }
    let codecs: string[] = [];
    try { codecs = file.audioCodecs ? JSON.parse(file.audioCodecs) : []; } catch { codecs = []; }
    return codecs.map((codec, index) => ({
      index,
      streamIndex: index,
      language: null,
      title: null,
      codec,
      channels: null,
      channelLayout: null,
      isDefault: index === 0,
    }));
  }

  audioTracksNeedRefresh(tracks: IAudioTrack[]): boolean {
    return tracks.length > 1 && tracks.every((track) => !track.language && !track.title);
  }

  private hdrKindDetect(video?: {
    color_transfer?: string;
    side_data_list?: Array<{ side_data_type?: string }>;
  }): HdrKind {
    if (!video) return HdrKind.NONE;
    const side = video.side_data_list || [];
    if (side.some((entry) => (entry.side_data_type || '').toLowerCase().includes('dolby vision')
      || (entry.side_data_type || '').toLowerCase().includes('dovi'))) {
      return HdrKind.DOLBY_VISION;
    }
    const transfer = (video.color_transfer || '').toLowerCase();
    if (transfer.includes('smpte2084') || transfer.includes('pq')) return HdrKind.HDR10;
    if (transfer.includes('arib-std-b67') || transfer.includes('hlg')) return HdrKind.HLG;
    return HdrKind.NONE;
  }

  /** Background jobs only (shares the per-drive read limit); playback uses probe(). */
  async chapters(filePath: string): Promise<IChapter[]> {
    await this.resolve();
    const { stdout } = await driveRead(filePath, () => this.execTool('ffprobe', [
      '-v', 'quiet',
      '-print_format', 'json',
      '-show_chapters',
      filePath,
    ], 4 * 1024 * 1024), DRIVE_HEADER_READ);
    const raw = JSON.parse(stdout || '{}') as {
      chapters?: Array<{ start_time?: string; end_time?: string; tags?: { title?: string } }>;
    };
    const chapters = (raw.chapters || []).map((chapter) => ({
      start: Number(chapter.start_time) || 0,
      end: Number(chapter.end_time) || 0,
      title: chapter.tags?.title || '',
    })).filter((chapter) => chapter.end > chapter.start);
    return chapters;
  }

  /**
   * Source time where a stream-copy that starts with `-noaccurate_seek -ss <seconds>` really
   * begins. Copied video can only start on a keyframe, and which keyframe ffmpeg's seek lands
   * on is not predictable from the keyframe list (seeking to a keyframe's own timestamp lands
   * one keyframe earlier), so run the identical seek and read the first frame's timestamp.
   */
  async copySeekLanding(filePath: string, seconds: number): Promise<number | null> {
    await this.resolve();
    try {
      const { stderr } = await this.execTool('ffmpeg', [
        '-hide_banner', '-nostats',
        '-noaccurate_seek', '-ss', String(seconds),
        '-i', filePath,
        '-map', '0:v:0', '-frames:v', '1',
        '-copyts', '-vf', 'showinfo',
        '-f', 'null', '-',
      ], 4 * 1024 * 1024);
      const match = /pts_time:\s*(-?\d+(?:\.\d+)?)/.exec(stderr);
      const t = match ? Number(match[1]) : NaN;
      return Number.isFinite(t) && t >= 0 && t <= seconds + 0.5 ? t : null;
    } catch {
      return null;
    }
  }

  /**
   * Copies one audio window to a small local mono Opus file, so later analysis never has to
   * re-read the (interleaved, much larger) source over the network. Writes atomically.
   */
  async audioExtract(filePath: string, startSeconds: number, durationSeconds: number, dest: string, driveWeight?: number): Promise<void> {
    await this.resolve();
    const tmp = `${dest}.tmp`;
    try {
      await driveRead(filePath, () => this.spawnStderr('ffmpeg', [
        '-hide_banner', '-nostats', '-loglevel', 'error',
        '-threads', '1',
        '-ss', String(Math.max(0, startSeconds)),
        '-t', String(Math.max(1, durationSeconds)),
        '-i', filePath,
        '-vn', '-sn', '-dn',
        '-map', '0:a:0',
        '-ac', '1', '-ar', '16000',
        '-c:a', 'libopus', '-b:a', '32k', '-application', 'audio',
        '-f', 'ogg', '-y', tmp,
      ], this.jobName('audio', filePath, `${durationSeconds.toFixed(0)}s`), [0]), driveWeight);
      if (!fs.existsSync(tmp) || fs.statSync(tmp).size < 1024) throw new Error('audio extract produced no output');
      fs.renameSync(tmp, dest);
    } catch (err) {
      try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
      throw err;
    }
  }

  async chromaprintRaw(filePath: string, startSeconds: number, durationSeconds: number): Promise<Buffer | null> {
    await this.resolve();
    const caps = await this.capabilities();
    if (!caps.chromaprint) return null;
    const ss = Math.max(0, startSeconds);
    const duration = Math.max(1, durationSeconds);
    try {
      const buf = await this.spawnStdout('ffmpeg', [
        '-hide_banner', '-nostats', '-loglevel', 'error',
        '-threads', '1',
        '-ss', String(ss),
        '-t', String(duration),
        '-i', filePath,
        '-vn', '-map', '0:a:0?',
        '-ac', '1', '-ar', '11025',
        '-f', 'chromaprint', '-fp_format', 'raw',
        'pipe:1',
      ], this.jobName('chromaprint', filePath, `${duration.toFixed(0)}s`));
      return buf;
    } catch (err) {
      this.logger.warn(`chromaprint failed for ${filePath}: ${err instanceof Error ? err.message : err}`);
      return null;
    }
  }

  /**
   * Dark intervals inside a window, in seconds relative to `startSeconds`. With the defaults
   * (`picTh` 0.90: up to 10% bright pixels) white-on-black credit text still counts as dark,
   * so a credits roll shows up as one long run rather than many short gaps between cards.
   */
  async blackIntervals(
    filePath: string,
    startSeconds: number,
    durationSeconds: number,
    opts: { minSeconds?: number; pixTh?: number; picTh?: number; driveWeight?: number } = {},
  ): Promise<Array<{ start: number; end: number }>> {
    const { minSeconds = 1, pixTh = 0.10, picTh = 0.90, driveWeight } = opts;
    await this.resolve();
    const caps = await this.capabilities();
    if (!caps.blackframe) return [];
    const ss = Math.max(0, startSeconds);
    const duration = Math.max(1, durationSeconds);
    // Like frameThumbs: codecs the GPU decodes keep their frames there, and only 4 a second are
    // copied back and checked (every full frame was 4x slower on 4K). Same dark runs to within
    // 0.25 s, well inside DARK_MERGE_GAP / DARK_MIN. Anything else (or a GPU failure): every frame.
    const info = await this.videoInfo(filePath);
    const gpu = gpuDecode();
    const download = gpu.framesFormat ? gpuDownloadFormat(info) : null;
    const units = Math.max(1, ((info?.width || 1920) * (info?.height || 1080)) / (1920 * 1080));
    const detect = `blackdetect=d=${minSeconds}:pix_th=${pixTh}:pic_th=${picTh}`;
    const argsFor = (onGpu: boolean) => [
      '-hide_banner', '-nostats',
      '-threads', '1',
      '-hwaccel', gpu.hwaccel,
      ...(onGpu && gpu.framesFormat ? ['-hwaccel_output_format', gpu.framesFormat] : []),
      '-ss', String(ss),
      '-t', String(duration),
      '-i', filePath,
      '-an', '-dn', '-sn',
      '-vf', onGpu ? `fps=${BLACK_GPU_FPS},hwdownload,format=${download},${detect}` : detect,
      '-f', 'null',
      '-',
    ];
    const name = this.jobName('blackdetect', filePath, `${duration.toFixed(0)}s`);
    const stderr = await driveRead(filePath, () => this.gpuLimit.run(units, async () => {
      if (download) {
        try {
          // Exit 0 only: the CPU path accepts 1 (output is still read), but here a 1 can be a
          // filter that never started, which would read as "no dark runs".
          return await this.spawnStderr('ffmpeg', argsFor(true), `${name} gpu`, [0]);
        } catch {
          this.logger.warn(`blackdetect ${path.basename(filePath)}: GPU path failed, checking every frame the CPU way`);
        }
      }
      return this.spawnStderr('ffmpeg', argsFor(false), name);
    }), driveWeight);
    const intervals: Array<{ start: number; end: number }> = [];
    for (const match of stderr.matchAll(/black_start:\s*(-?\d+(?:\.\d+)?)\s+black_end:\s*(-?\d+(?:\.\d+)?)/g)) {
      const start = Number(match[1]);
      const end = Number(match[2]);
      if (Number.isFinite(start) && Number.isFinite(end) && end > start) intervals.push({ start, end });
    }
    return intervals;
  }

  /**
   * 9x8 grey thumbnails (72 bytes each, raw) at `fps` through a stretch of video (the whole file
   * when `durationSeconds` is null), for recap / preview matching (tasks/frame-match). Frame i is
   * at startSeconds + i / fps.
   *
   * On Windows and a Mac, codecs the GPU decodes keep their frames on the GPU until `fps` has dropped all
   * but the few kept, and only those are copied back: copying every full frame (24/s, 4K) and
   * shrinking it on the CPU took 4x longer than the decode itself. The output is byte-identical to
   * the CPU path, which is also the fallback if the GPU path fails. A 2h 4K episode takes ~8 min.
   */
  async frameThumbs(
    filePath: string,
    startSeconds: number,
    durationSeconds: number | null,
    fps: number,
    driveWeight?: number,
  ): Promise<Buffer> {
    await this.resolve();
    const info = await this.videoInfo(filePath);
    const gpu = gpuDecode();
    const download = gpu.framesFormat ? gpuDownloadFormat(info) : null;
    const units = Math.max(1, ((info?.width || 1920) * (info?.height || 1080)) / (1920 * 1080));
    const thumbs = 'scale=9:8:flags=area,format=gray';
    const argsFor = (onGpu: boolean) => {
      const args = [
        '-hide_banner', '-nostats', '-loglevel', 'error',
        '-threads', '1',
        '-hwaccel', gpu.hwaccel,
      ];
      if (onGpu && gpu.framesFormat) args.push('-hwaccel_output_format', gpu.framesFormat);
      if (startSeconds > 0) args.push('-ss', String(startSeconds));
      if (durationSeconds) args.push('-t', String(Math.max(1, durationSeconds)));
      args.push(
        '-i', filePath,
        '-an', '-dn', '-sn',
        '-vf', onGpu ? `fps=${fps},hwdownload,format=${download},${thumbs}` : `fps=${fps},${thumbs}`,
        '-f', 'rawvideo',
        'pipe:1',
      );
      return args;
    };
    const detail = durationSeconds ? `${durationSeconds.toFixed(0)}s` : 'whole';
    return driveRead(filePath, () => this.gpuLimit.run(units, async () => {
      if (download) {
        try {
          return await this.spawnStdout('ffmpeg', argsFor(true), this.jobName('frames', filePath, `${detail} gpu`));
        } catch {
          this.logger.warn(`frames ${path.basename(filePath)}: GPU frames failed, decoding again the CPU way`);
        }
      }
      return this.spawnStdout('ffmpeg', argsFor(false), this.jobName('frames', filePath, detail));
    }), driveWeight);
  }

  /** Codec, pixel format and size of the first video stream (a header read), or null. */
  private videoInfo(filePath: string): Promise<IVideoInfo | null> {
    let pending = this.videoInfoCache.get(filePath);
    if (!pending) {
      pending = driveRead(filePath, () => this.execTool('ffprobe', [
        '-v', 'error',
        '-select_streams', 'v:0',
        '-show_entries', 'stream=codec_name,pix_fmt,width,height',
        '-of', 'json',
        filePath,
      ]), DRIVE_HEADER_READ).then(({ stdout }) => {
        const stream = (JSON.parse(stdout || '{}') as { streams?: Array<Record<string, unknown>> }).streams?.[0];
        if (!stream) return null;
        return {
          codec: String(stream.codec_name || ''),
          pixFmt: String(stream.pix_fmt || ''),
          width: Number(stream.width) || 0,
          height: Number(stream.height) || 0,
        };
      }).catch(() => null);
      this.videoInfoCache.set(filePath, pending);
      // Oldest out first: a season's files are asked about together, then not for a long while.
      if (this.videoInfoCache.size > 500) this.videoInfoCache.delete(this.videoInfoCache.keys().next().value as string);
    }
    return pending;
  }

  /**
   * One frame near `atSeconds` as PNG, for an episode still: ffmpeg's thumbnail filter picks the
   * most representative of the next ~2 s (skips flashes and cut frames), anamorphic video is
   * shown at its display aspect, `width` caps the size and HDR is tone-mapped when ffmpeg can.
   */
  async frameStill(filePath: string, atSeconds: number, opts: { hdr: boolean; width: number }): Promise<Buffer> {
    await this.resolve();
    const caps = await this.capabilities();
    const filters = [
      'thumbnail=n=48',
      ...(opts.hdr && caps.tonemap
        ? ['zscale=t=linear:npl=100', 'format=gbrpf32le', 'zscale=p=bt709', 'tonemap=hable:desat=0', 'zscale=t=bt709:m=bt709:r=tv']
        : []),
      "scale=w='trunc(ih*dar/2)*2':h=ih",
      'setsar=1',
      `scale=w='min(${opts.width},iw)':h=-2`,
      'format=rgb24',
    ];
    const args = [
      '-hide_banner', '-nostats', '-loglevel', 'error',
      '-ss', String(Math.max(0, atSeconds)),
      '-i', filePath,
      '-an', '-dn', '-sn',
      '-vf', filters.join(','),
      '-frames:v', '1',
      '-f', 'image2pipe', '-c:v', 'png',
      'pipe:1',
    ];
    const png = await driveRead(filePath, () => this.spawnStdout('ffmpeg', args, this.jobName('still', filePath, `${Math.round(atSeconds)}s`)));
    if (!png.length) throw new Error('ffmpeg returned no frame');
    return png;
  }

  private async execTool(tool: 'ffmpeg' | 'ffprobe', args: string[], maxBuffer = 2 * 1024 * 1024) {
    const invocation = await this.invocation(tool, args);
    return execFileAsync(invocation.bin, invocation.args, { windowsHide: true, maxBuffer });
  }

  /**
   * EBU R128 integrated loudness (LUFS) and true peak (dBTP) of a track, for the app's loudness
   * leveling. Per-frame output is moved to the verbose log level so only the summary is printed.
   */
  async loudnessMeasure(filePath: string): Promise<{ loudness: number; truePeak: number } | null> {
    await this.resolve();
    const err = await driveRead(filePath, () => this.spawnStderr(
      'ffmpeg',
      ['-hide_banner', '-nostats', '-i', filePath, '-vn', '-af', 'ebur128=peak=true:framelog=verbose', '-f', 'null', '-'],
      this.jobName('loudness', filePath),
      [0],
    ));
    const summary = err.slice(Math.max(0, err.lastIndexOf('Summary:')));
    const integrated = /I:\s+(-?[\d.]+) LUFS/.exec(summary);
    const peak = /Peak:\s+(-?[\d.]+) dBFS/.exec(summary);
    if (!integrated) return null;
    const loudness = Number(integrated[1]);
    if (!Number.isFinite(loudness) || loudness < -70) return null;
    return { loudness, truePeak: peak ? Number(peak[1]) : 0 };
  }

  private async spawnStdout(tool: 'ffmpeg' | 'ffprobe', args: string[], jobName: string): Promise<Buffer> {
    const invocation = await this.invocation(tool, args);
    this.logger.debug(`${jobName} ${this.commandPreview(invocation)}`);
    return this.analysisLimit.run(() => new Promise((resolve, reject) => {
      const id = this.beginJob(jobName);
      const started = Date.now();
      const chunks: Buffer[] = [];
      let err = '';
      const child = spawn(invocation.bin, invocation.args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      child.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
      child.stderr.on('data', (chunk: Buffer) => {
        err += chunk.toString();
        if (err.length > 4000) err = err.slice(-4000);
      });
      child.on('error', (cause) => {
        this.endJob(id);
        this.logger.warn(`${jobName} failed after ${this.seconds(started)}: ${cause instanceof Error ? cause.message : cause}`);
        reject(cause);
      });
      child.on('close', (code) => {
        this.endJob(id);
        if (code === 0) resolve(Buffer.concat(chunks));
        else {
          this.logger.warn(`${jobName} exited ${code} after ${this.seconds(started)}: ${err.trim() || '(no stderr)'}`);
          reject(new Error(`${tool} exited ${code}: ${err.trim()}`));
        }
      });
    }));
  }

  private async spawnStderr(tool: 'ffmpeg' | 'ffprobe', args: string[], jobName: string, okCodes: number[] = [0, 1]): Promise<string> {
    const invocation = await this.invocation(tool, args);
    this.logger.debug(`${jobName} ${this.commandPreview(invocation)}`);
    return this.analysisLimit.run(() => new Promise((resolve, reject) => {
      const id = this.beginJob(jobName);
      const started = Date.now();
      let err = '';
      const child = spawn(invocation.bin, invocation.args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
      child.stderr.on('data', (chunk: Buffer) => { err += chunk.toString(); });
      child.on('error', (cause) => {
        this.endJob(id);
        this.logger.warn(`${jobName} failed after ${this.seconds(started)}: ${cause instanceof Error ? cause.message : cause}`);
        reject(cause);
      });
      child.on('close', (code) => {
        this.endJob(id);
        if (code !== null && okCodes.includes(code)) resolve(err);
        else {
          this.logger.warn(`${jobName} exited ${code} after ${this.seconds(started)}: ${err.slice(-2000).trim() || '(no stderr)'}`);
          reject(new Error(`${tool} exited ${code}: ${err.slice(-2000).trim()}`));
        }
      });
    }));
  }

  private invocation(tool: 'ffmpeg' | 'ffprobe', args: string[]) {
    const bin = tool === 'ffmpeg' ? this.ffmpegGet() : this.ffprobeGet();
    return { bin, args };
  }

  private jobName(kind: string, filePath: string, detail?: string) {
    const base = path.basename(filePath);
    const ep = /\b(\d{1,2}x\d{2})\b/i.exec(base)?.[1];
    const file = ep || base.replace(/\.[^.]+$/, '').slice(0, 40);
    return detail ? `${kind} ${file} ${detail}` : `${kind} ${file}`;
  }

  private beginJob(name: string) {
    const id = ++this.inflightSeq;
    this.inflight.set(id, { name, started: Date.now() });
    if (!this.summaryTimer) {
      this.summaryTimer = setInterval(() => this.logInflight(), 15_000);
      this.summaryTimer.unref?.();
    }
    return id;
  }

  private endJob(id: number) {
    this.inflight.delete(id);
    if (!this.inflight.size && this.summaryTimer) {
      clearInterval(this.summaryTimer);
      this.summaryTimer = null;
    }
  }

  private logInflight() {
    const jobs = [...this.inflight.values()];
    if (!jobs.length) return;
    const oldest = jobs.reduce((best, job) => (job.started < best.started ? job : best));
    this.logger.log(`ffmpeg ${jobs.length} running · oldest ${oldest.name} ${this.seconds(oldest.started)}`);
  }

  private commandPreview(invocation: { bin: string; args: string[] }) {
    return [invocation.bin, ...invocation.args].join(' ');
  }

  private seconds(started: number) {
    return `${((Date.now() - started) / 1000).toFixed(1)}s`;
  }

  private async binaryFind(command: string): Promise<string | null> {
    try {
      const { stdout } = await execFileAsync(commandLookup(), [command], { windowsHide: true });
      const first = stdout.split(/\r?\n/).map((line) => line.trim()).find(Boolean);
      return first || command;
    } catch {
      if (command.includes('\\') || command.includes('/')) return command;
      // Not on the PATH: a Mac app started at login doesn't see Homebrew's folders.
      return toolDirs().map((dir) => path.join(dir, command)).find((full) => fs.existsSync(full)) ?? null;
    }
  }
}

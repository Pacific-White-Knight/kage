import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ChildProcess, execFile, spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import { Repository } from 'typeorm';
import { dataDirEnsure } from '../config/data-dir';
import { HdrKind, TranscodeKind } from '../common/enums';
import { MediaFile, TranscodeSession } from '../entities';
import { FfmpegService } from '../ffmpeg/ffmpeg.service';
import { hardwareEncoders, IVideoEncoder, SOFTWARE_ENCODER } from '../platform/os';

export interface IVideoQuality {
  id: string;
  label: string;
  height: number | null;
  bitrateKbps: number | null;
}

export interface IQualityOption {
  id: string;
  label: string;
  sub: string;
}

/** One video codec a device can decode: the largest picture and whether 10-bit works. */
export interface IDeviceDecoder {
  width: number;
  height: number;
  tenBit: boolean;
}

/**
 * What a phone or tablet says it can decode (the mobile app's `codecs` / `hdr` query): keyed by
 * ffprobe codec name (h264, hevc, mpeg4, vc1, …), plus the HDR kinds its screen shows.
 */
export interface IDeviceCaps {
  decoders: Map<string, IDeviceDecoder>;
  hdr: Set<string>;
}

interface IHlsOptions {
  userId: string;
  file: MediaFile;
  startSeconds: number;
  maxHeight?: number;
  canHevc?: boolean;
  forceEncode?: boolean;
  videoBitrateKbps?: number | null;
  audioIndex?: number;
}

const VIDEO_QUALITY: IVideoQuality[] = [
  { id: 'original', label: 'Original', height: null, bitrateKbps: null },
  { id: '1080', label: '1080p', height: 1080, bitrateKbps: 8000 },
  { id: '720', label: '720p', height: 720, bitrateKbps: 4000 },
  { id: '480', label: '480p', height: 480, bitrateKbps: 1500 },
];
/** Mobile only: the original's size, always converted (see convertOption). */
const CONVERT_QUALITY: IVideoQuality = { id: 'convert', label: 'Convert on server', height: null, bitrateKbps: null };

const execFileAsync = promisify(execFile);
const IDLE_MS = 5 * 60 * 1000;
const DIRECT_VIDEO = new Set(['h264', 'avc1', 'vp9', 'av1']);
const DIRECT_AUDIO = new Set(['aac', 'mp3', 'opus', 'vorbis']);
const DIRECT_CONTAINER = new Set(['.mp4', '.m4v', '.webm']);
const HEVC = new Set(['hevc', 'h265', 'hev1', 'hvc1']);
const TONEMAP_PREF = ['bt2390', 'hable', 'mobius', 'reinhard'] as const;

@Injectable()
export class TranscodeService implements OnModuleDestroy {
  private readonly logger = new Logger(TranscodeService.name);
  private readonly children = new Map<string, ChildProcess>();
  private encoder: IVideoEncoder | null = null;
  private tonemapAlgo: string | null = null;
  /** The ffmpeg generation encoder and tonemapAlgo were found with (FfmpegService.generationGet). */
  private cachedFor = -1;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    @InjectRepository(TranscodeSession) private readonly sessions: Repository<TranscodeSession>,
    private readonly ffmpeg: FfmpegService,
  ) {
    this.timer = setInterval(() => { void this.idleReap(); }, 30_000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
    for (const child of this.children.values()) {
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
    }
  }

  qualityParse(raw?: string): IVideoQuality {
    const id = (raw || 'original').toLowerCase();
    if (id === CONVERT_QUALITY.id) return CONVERT_QUALITY;
    return VIDEO_QUALITY.find((row) => row.id === id) || VIDEO_QUALITY[0];
  }

  /**
   * The mobile app's "Convert on server": the original's size, converted to H.264 anyway, for a
   * file the device says it decodes but doesn't (sound, no picture). Only offered with direct play.
   */
  convertOption(file: MediaFile): IQualityOption {
    return { id: CONVERT_QUALITY.id, label: CONVERT_QUALITY.label, sub: `${this.sourceLabel(file)} · if the picture doesn’t play` };
  }

  /** `convertedLabel`: what Original says when the server has to convert it (the mobile app). */
  qualityOptions(file: MediaFile, canDirect: boolean, convertedLabel?: string): IQualityOption[] {
    const source = this.sourceLabel(file);
    return VIDEO_QUALITY
      .filter((row) => !row.height || !file.height || row.height <= file.height + 16)
      .map((row) => ({
        id: row.id,
        label: row.label,
        sub: row.id === 'original'
          ? (canDirect ? `${source} · direct play` : convertedLabel ? `${source} · ${convertedLabel}` : source)
          : this.mbpsLabel(row.bitrateKbps || 0),
      }));
  }

  sourceLabel(file: MediaFile): string {
    const height = file.height || 0;
    if (height >= 2160) return '4K';
    if (height >= 1440) return '1440p';
    if (height >= 1080) return '1080p';
    if (height >= 720) return '720p';
    if (height) return `${height}p`;
    return 'source';
  }

  canDirectPlay(file: MediaFile, profile: 'browser' | 'remote', canHevc = false): boolean {
    if (file.hdrKind && file.hdrKind !== HdrKind.NONE) return false;
    const ext = path.extname(file.path).toLowerCase();
    if (!DIRECT_CONTAINER.has(ext)) return false;
    const video = (file.videoCodec || '').toLowerCase();
    if (video && !DIRECT_VIDEO.has(video) && !(canHevc && HEVC.has(video))) return false;
    let audio: string[] = [];
    try { audio = file.audioCodecs ? JSON.parse(file.audioCodecs) : []; } catch { audio = []; }
    if (audio.length && !audio.some((codec) => DIRECT_AUDIO.has(codec.toLowerCase()))) return false;
    if (profile === 'remote' && (file.height || 0) > 720) return false;
    return true;
  }

  /** `codecs`: "h264:1920x1088:10,mpeg4:2048x1088" (`:10` = 10-bit too); `hdr`: "hdr10,hlg,dolby_vision". */
  deviceCapsParse(codecsRaw?: string, hdrRaw?: string): IDeviceCaps {
    const decoders = new Map<string, IDeviceDecoder>();
    for (const entry of (codecsRaw || '').split(',')) {
      const [name, size, depth] = entry.trim().toLowerCase().split(':');
      if (!name) continue;
      const [width, height] = (size || '').split('x').map((n) => Number(n) || 0);
      decoders.set(name, { width, height, tenBit: depth === '10' });
    }
    const hdr = new Set((hdrRaw || '').split(',').map((kind) => kind.trim().toLowerCase()).filter(Boolean));
    return { decoders, hdr };
  }

  /**
   * The device decodes this file's video itself: it has a decoder for the codec that is big enough
   * (either orientation), does 10-bit when the file is, and its screen shows the file's HDR.
   * Audio never decides: the app's FFmpeg plays every audio codec.
   *
   * MPEG-4 Part 2 only as plain Simple Profile outside AVI (phone-camera files). Android lists an
   * MPEG-4 decoder, but DivX / Xvid (Advanced Simple Profile, AVI) plays sound with no picture and
   * no error (ALF on a Galaxy Tab), so those are converted.
   */
  deviceCanDecode(file: MediaFile, caps: IDeviceCaps): boolean {
    const codec = (file.videoCodec || '').toLowerCase();
    const decoder = caps.decoders.get(codec);
    if (!decoder) return false;
    if (codec === 'mpeg4') {
      const avi = path.extname(file.path).toLowerCase() === '.avi';
      if (avi || this.videoStream(file)?.profile !== 'Simple Profile') return false;
    }
    if (file.hdrKind && file.hdrKind !== HdrKind.NONE && !caps.hdr.has(file.hdrKind)) return false;
    const w = file.width || 0;
    const h = file.height || 0;
    if (decoder.width && decoder.height) {
      const fits = Math.max(w, h) <= Math.max(decoder.width, decoder.height)
        && Math.min(w, h) <= Math.min(decoder.width, decoder.height);
      if (!fits) return false;
    }
    if (!decoder.tenBit && this.videoHighBitDepth(file)) return false;
    return true;
  }

  /** 10- or 12-bit video (pix_fmt yuv420p10le and the like), from the stored ffprobe output. */
  private videoHighBitDepth(file: MediaFile): boolean {
    return /p(10|12)/.test(this.videoStream(file)?.pix_fmt || '');
  }

  /** The first video stream of the stored ffprobe output. */
  private videoStream(file: MediaFile): { pix_fmt?: string; profile?: string } | null {
    if (!file.ffprobeJson) return null;
    try {
      const probe = JSON.parse(file.ffprobeJson) as { streams?: { codec_type?: string; pix_fmt?: string; profile?: string }[] };
      return probe.streams?.find((stream) => stream.codec_type === 'video') ?? null;
    } catch {
      return null;
    }
  }

  needsVideoEncode(file: MediaFile, profile: 'browser' | 'remote', canHevc = false): boolean {
    if (file.hdrKind && file.hdrKind !== HdrKind.NONE) return true;
    const video = (file.videoCodec || '').toLowerCase();
    if (video && !DIRECT_VIDEO.has(video) && !(canHevc && HEVC.has(video))) return true;
    if (profile === 'remote' && (file.height || 0) > 720) return true;
    return false;
  }

  async hlsStart(opts: IHlsOptions): Promise<TranscodeSession> {
    await this.stopForUser(opts.userId);
    await this.ffmpeg.resolve();
    const ffmpeg = this.ffmpeg.ffmpegGet();
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const outDir = path.join(dataDirEnsure(), 'transcode', id);
    fs.mkdirSync(outDir, { recursive: true });
    const playlist = path.join(outDir, 'index.m3u8');
    const { args, startSeconds } = await this.hlsArgs(opts, playlist);
    this.logger.log(`ffmpeg ${args.join(' ')}`);
    let stderr = '';
    const child = spawn(ffmpeg, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stderr?.on('data', (buf) => {
      const line = buf.toString();
      stderr += line;
      if (stderr.length > 8000) stderr = stderr.slice(-4000);
      if (line.toLowerCase().includes('error')) this.logger.warn(line.trim());
    });
    child.on('exit', (code) => {
      this.logger.log(`ffmpeg session ${id} exited ${code}`);
      if (code) this.logger.warn(stderr.trim().slice(-1500) || 'ffmpeg produced no stderr');
      this.children.delete(id);
    });
    this.children.set(id, child);
    const session = this.sessions.create({
      id,
      userId: opts.userId,
      fileId: opts.file.id,
      kind: TranscodeKind.HLS,
      ffmpegPid: child.pid || null,
      outputPath: outDir,
      bitrate: opts.videoBitrateKbps ?? null,
      startSeconds,
      lastAccessAt: new Date(),
    });
    await this.sessions.save(session);
    await this.waitForFile(playlist, 45_000, child);
    return session;
  }

  async touch(id: string) {
    await this.sessions.update({ id }, { lastAccessAt: new Date() });
  }

  sessionDir(id: string): string {
    return path.join(dataDirEnsure(), 'transcode', id);
  }

  async mp3StreamArgs(filePath: string, bitrate: number, startSeconds: number): Promise<string[]> {
    await this.ffmpeg.resolve();
    return [
      '-ss', String(Math.max(0, startSeconds)),
      '-i', filePath,
      '-vn',
      '-c:a', 'libmp3lame',
      '-b:a', `${bitrate}k`,
      '-f', 'mp3',
      'pipe:1',
    ];
  }

  cachedMp3Path(trackId: string, bitrate: number): string {
    return path.join(dataDirEnsure(), 'audio-cache', `${trackId}-${bitrate}.mp3`);
  }

  async mp3CacheBuild(filePath: string, dest: string, bitrate: number): Promise<void> {
    if (fs.existsSync(dest)) return;
    await this.ffmpeg.resolve();
    const ffmpeg = this.ffmpeg.ffmpegGet();
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const tmp = `${dest}.tmp`;
    await new Promise<void>((resolve, reject) => {
      const child = spawn(ffmpeg, [
        '-i', filePath,
        '-vn',
        '-c:a', 'libmp3lame',
        '-b:a', `${bitrate}k`,
        '-y',
        tmp,
      ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
      child.on('exit', (code) => {
        if (code === 0) {
          fs.renameSync(tmp, dest);
          resolve();
        } else {
          if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
          reject(new Error(`ffmpeg mp3 cache exited ${code}`));
        }
      });
      child.on('error', reject);
    });
  }

  /**
   * An MP3 wrapped in WAV (RIFF) behind an ID3 tag, as some old radio rips are, rewritten as a
   * plain MP3 without re-encoding (browsers don't all play the wrapped form).
   */
  async mp3UnwrapCacheBuild(filePath: string, dest: string): Promise<void> {
    if (fs.existsSync(dest)) return;
    await this.ffmpeg.resolve();
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const tmp = `${dest}.tmp`;
    await new Promise<void>((resolve, reject) => {
      const child = spawn(this.ffmpeg.ffmpegGet(), [
        '-f', 'mp3', '-i', filePath, '-map', '0:a:0', '-c:a', 'copy', '-f', 'mp3', '-y', tmp,
      ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
      child.on('exit', (code) => {
        if (code === 0) {
          fs.renameSync(tmp, dest);
          resolve();
        } else {
          if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
          reject(new Error(`ffmpeg mp3 unwrap exited ${code}`));
        }
      });
      child.on('error', reject);
    });
  }

  /** AAC (Data saver in the app): cached as .m4a so it can be seeked; MP4 muxer named explicitly. */
  cachedAacPath(trackId: string, bitrate: number): string {
    return path.join(dataDirEnsure(), 'audio-cache', `${trackId}-aac${bitrate}.m4a`);
  }

  async aacCacheBuild(filePath: string, dest: string, bitrate: number): Promise<void> {
    if (fs.existsSync(dest)) return;
    await this.ffmpeg.resolve();
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const tmp = `${dest}.tmp`;
    await new Promise<void>((resolve, reject) => {
      const child = spawn(this.ffmpeg.ffmpegGet(), [
        '-i', filePath, '-vn', '-c:a', 'aac', '-b:a', `${bitrate}k`, '-movflags', '+faststart', '-f', 'ipod', '-y', tmp,
      ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
      child.on('exit', (code) => {
        if (code === 0) {
          fs.renameSync(tmp, dest);
          resolve();
        } else {
          if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
          reject(new Error(`ffmpeg aac cache exited ${code}`));
        }
      });
      child.on('error', reject);
    });
  }

  /** Live AAC (ADTS) while the cached file isn't there. */
  async aacStreamArgs(filePath: string, bitrate: number, startSeconds: number): Promise<string[]> {
    await this.ffmpeg.resolve();
    return ['-ss', String(Math.max(0, startSeconds)), '-i', filePath, '-vn', '-c:a', 'aac', '-b:a', `${bitrate}k`, '-f', 'adts', 'pipe:1'];
  }

  private mbpsLabel(kbps: number): string {
    const mbps = kbps / 1000;
    return `${Number.isInteger(mbps) ? mbps : mbps.toFixed(1)} Mbps`;
  }

  private async hlsArgs(opts: IHlsOptions, playlist: string): Promise<{ args: string[]; startSeconds: number }> {
    const { file, maxHeight, canHevc = false, forceEncode, videoBitrateKbps, audioIndex = 0 } = opts;
    let start = Math.max(0, opts.startSeconds);
    const encodeVideo = Boolean(forceEncode)
      || this.needsVideoEncode(file, maxHeight && maxHeight <= 720 ? 'remote' : 'browser', canHevc);
    const hdr = Boolean(file.hdrKind && file.hdrKind !== HdrKind.NONE);
    const args = ['-hide_banner', '-loglevel', 'error', '-fflags', '+genpts'];
    if (encodeVideo) {
      // Input -ss jumps to a keyframe (often 2–3s early). Output -ss then drops until
      // audio and video both exist, so the HLS session does not start video-only.
      const preroll = start > 0 ? Math.min(start, 5) : 0;
      if (start > 0) args.push('-ss', String(start - preroll));
      args.push('-i', file.path);
      if (preroll > 0.05) args.push('-ss', String(preroll));
    } else {
      // Direct stream: copied video starts on whatever keyframe the seek lands on (audio from
      // the same point via -noaccurate_seek). Report that measured landing as the start so the
      // player's clock matches the stream.
      if (start > 0) {
        const requested = start;
        args.push('-noaccurate_seek', '-ss', String(requested));
        const landed = await this.ffmpeg.copySeekLanding(file.path, requested);
        if (landed !== null) start = landed;
        else this.logger.warn(`Could not measure seek landing for ${file.path} at ${requested}s; player time may be offset`);
      }
      args.push('-i', file.path);
    }
    args.push('-map', '0:v:0', '-map', `0:a:${Math.max(0, audioIndex)}?`, '-sn', '-dn', '-avoid_negative_ts', 'make_zero', '-muxdelay', '0', '-muxpreload', '0');
    if (encodeVideo) {
      const encoder = await this.encoderGet();
      const filters: string[] = [];
      if (hdr) {
        const algo = await this.tonemapAlgorithmGet();
        filters.push(`zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=${algo}:desat=0,zscale=t=bt709:m=bt709:p=bt709,format=yuv420p`);
      }
      if (maxHeight) filters.push(`scale=-2:min(${maxHeight}\\,ih)`);
      if (!hdr) filters.push('format=yuv420p');
      args.push('-c:v', encoder.name, ...encoder.args, '-pix_fmt', 'yuv420p');
      if (videoBitrateKbps) {
        args.push('-b:v', `${videoBitrateKbps}k`, '-maxrate', `${videoBitrateKbps}k`, '-bufsize', `${videoBitrateKbps * 2}k`);
      } else {
        args.push(...encoder.quality);
      }
      if (filters.length) args.push('-vf', filters.join(','));
      args.push('-force_key_frames', 'expr:gte(t,n_forced*4)');
    } else {
      args.push('-c:v', 'copy');
    }
    args.push('-c:a', 'aac', '-b:a', '160k', '-ac', '2', '-ar', '48000');
    args.push(
      '-f', 'hls',
      '-hls_time', '4',
      '-hls_list_size', '0',
      '-hls_playlist_type', 'event',
      '-hls_flags', 'independent_segments',
      '-hls_segment_filename', path.join(path.dirname(playlist), 'seg%05d.ts'),
      playlist,
    );
    return { args, startSeconds: start };
  }

  /** Forgets what the last ffmpeg could do once another one is in use (Kage's own just installed). */
  private cacheCheck() {
    const generation = this.ffmpeg.generationGet();
    if (generation === this.cachedFor) return;
    this.cachedFor = generation;
    this.encoder = null;
    this.tonemapAlgo = null;
  }

  private async tonemapAlgorithmGet(): Promise<string> {
    this.cacheCheck();
    if (this.tonemapAlgo) return this.tonemapAlgo;
    const ffmpeg = this.ffmpeg.ffmpegGet();
    let help = '';
    try {
      const { stdout, stderr } = await execFileAsync(ffmpeg, ['-hide_banner', '-h', 'filter=tonemap'], {
        windowsHide: true,
        timeout: 8000,
      });
      help = `${stdout}\n${stderr}`;
    } catch (err) {
      help = err instanceof Error ? err.message : '';
    }
    const algo = TONEMAP_PREF.find((name) => new RegExp(`^\\s+${name}\\b`, 'm').test(help)) || 'hable';
    this.tonemapAlgo = algo;
    this.logger.log(`HDR tonemap ${algo}`);
    return algo;
  }

  private async encoderGet(): Promise<IVideoEncoder> {
    await this.ffmpeg.resolve();
    this.cacheCheck();
    if (this.encoder) return this.encoder;
    const ffmpeg = this.ffmpeg.ffmpegGet();
    for (const candidate of hardwareEncoders()) {
      if (await this.encoderWorks(ffmpeg, candidate.name)) {
        this.logger.log(`HLS encoder ${candidate.name}`);
        this.encoder = candidate;
        return candidate;
      }
    }
    this.encoder = SOFTWARE_ENCODER;
    this.logger.log('HLS encoder libx264');
    return this.encoder;
  }

  private encoderWorks(ffmpeg: string, codec: string): Promise<boolean> {
    return new Promise((resolve) => {
      const child = spawn(ffmpeg, [
        '-hide_banner', '-loglevel', 'error',
        '-f', 'lavfi', '-i', 'color=c=black:s=256x144:d=0.2',
        '-c:v', codec, '-f', 'null', '-',
      ], { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore'] });
      const timer = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch { /* ignore */ }
        resolve(false);
      }, 8000);
      child.on('exit', (code) => {
        clearTimeout(timer);
        resolve(code === 0);
      });
      child.on('error', () => {
        clearTimeout(timer);
        resolve(false);
      });
    });
  }

  private waitForFile(filePath: string, timeoutMs: number, child: ChildProcess): Promise<void> {
    return new Promise((resolve, reject) => {
      let settled = false;
      const finish = (err?: Error) => {
        if (settled) return;
        settled = true;
        child.off('exit', onExit);
        if (err) reject(err);
        else resolve();
      };
      const ready = () => fs.existsSync(filePath) && fs.statSync(filePath).size > 80;
      const onExit = (code: number | null) => {
        if (ready()) finish();
        else finish(new Error(`ffmpeg exited ${code ?? 'early'} before writing a playlist`));
      };
      child.once('exit', onExit);
      const started = Date.now();
      const tick = () => {
        if (settled) return;
        if (ready()) {
          finish();
          return;
        }
        if (Date.now() - started > timeoutMs) {
          finish(new Error('Timed out waiting for transcode playlist'));
          return;
        }
        setTimeout(tick, 250);
      };
      tick();
    });
  }

  private async stopForUser(userId: string) {
    const rows = await this.sessions.find({ where: { userId } });
    for (const row of rows) await this.sessionStop(row.id, row.outputPath);
  }

  private async sessionStop(id: string, outputPath?: string) {
    const child = this.children.get(id);
    if (child) {
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
      this.children.delete(id);
    }
    const dest = outputPath || this.sessionDir(id);
    try { fs.rmSync(dest, { recursive: true, force: true }); } catch { /* ignore */ }
    await this.sessions.delete({ id });
  }

  private async idleReap() {
    const rows = await this.sessions.find();
    const now = Date.now();
    for (const row of rows) {
      if (now - new Date(row.lastAccessAt).getTime() < IDLE_MS) continue;
      await this.sessionStop(row.id, row.outputPath);
    }
  }
}

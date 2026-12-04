import { HttpException, Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ChildProcess, spawn } from 'child_process';
import { createHash } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { FfmpegService } from '../ffmpeg/ffmpeg.service';
import { BROWSER_UA, IRelayChannel } from './livetv-relay';

/** Segment length (s): short, so the first picture comes soon. */
const SEGMENT_S = 2;
/** How long the first playlist may take to appear. */
const START_MS = 25_000;
/** A remux nobody has asked anything of for this long stops. Players reload a live playlist every segment or so. */
const IDLE_MS = 45_000;
/** At most this many channels remuxed at once. */
const JOBS_MAX = 4;
const SEGMENT_NAME = /^seg\d{6}\.ts$/;

interface IJob {
  proc: ChildProcess;
  dir: string;
  touched: number;
  ready: Promise<void>;
  exited: boolean;
}

/**
 * The fallback for MPEG-TS channels a player can't take straight: ffmpeg repackages the stream as
 * HLS (video copied, audio made AAC) into a temporary folder, one ffmpeg per channel shared by
 * everyone watching it (one connection to the provider), stopped once nobody is.
 */
@Injectable()
export class LiveRemuxService implements OnModuleDestroy {
  private readonly logger = new Logger(LiveRemuxService.name);
  private readonly jobs = new Map<string, IJob>();
  private readonly root = path.join(os.tmpdir(), 'kage-livetv-remux');
  private reaper: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly ffmpeg: FfmpegService) {}

  onModuleDestroy() {
    if (this.reaper) clearInterval(this.reaper);
    for (const id of [...this.jobs.keys()]) this.stop(id);
  }

  /** The channel's live playlist, starting ffmpeg (and waiting for its first segment) if it isn't running. */
  async playlist(channel: IRelayChannel, url: string) {
    let job = this.jobs.get(channel.id);
    if (!job || job.exited) job = await this.start(channel, url);
    job.touched = Date.now();
    await job.ready;
    return fs.promises.readFile(path.join(job.dir, 'index.m3u8'), 'utf8');
  }

  /** A segment file of a running remux, or null. */
  segment(channelId: string, name: string) {
    const job = this.jobs.get(channelId);
    if (!job || !SEGMENT_NAME.test(name)) return null;
    job.touched = Date.now();
    const file = path.join(job.dir, name);
    return fs.existsSync(file) ? file : null;
  }

  private async start(channel: IRelayChannel, url: string): Promise<IJob> {
    const binary = (await this.ffmpeg.resolve()).ffmpeg;
    if (!binary) throw new HttpException({ message: 'ffmpeg isn\'t installed on the server' }, 503);
    const running = [...this.jobs.values()].filter((job) => !job.exited).length;
    if (running >= JOBS_MAX) throw new HttpException({ message: 'Too many channels are being converted right now' }, 503);

    const dir = path.join(this.root, createHash('sha1').update(channel.id).digest('hex').slice(0, 16));
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    const args = [
      '-hide_banner', '-loglevel', 'error', '-nostdin',
      '-user_agent', channel.userAgent || BROWSER_UA,
      ...(channel.referrer ? ['-referer', channel.referrer] : []),
      '-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_on_network_error', '1', '-reconnect_delay_max', '5',
      '-rw_timeout', '15000000',
      '-fflags', '+genpts+discardcorrupt',
      '-i', url,
      '-map', '0:v:0?', '-map', '0:a:0?',
      '-c:v', 'copy', '-c:a', 'aac', '-b:a', '160k', '-ac', '2',
      '-f', 'hls', '-hls_time', String(SEGMENT_S), '-hls_list_size', '8',
      '-hls_flags', 'delete_segments+omit_endlist+independent_segments+temp_file',
      '-hls_segment_filename', path.join(dir, 'seg%06d.ts'),
      path.join(dir, 'index.m3u8'),
    ];
    const proc = spawn(binary, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    let stderr = '';
    proc.stderr?.on('data', (data: Buffer) => {
      stderr = (stderr + data.toString()).slice(-2000);
    });
    const job: IJob = { proc, dir, touched: Date.now(), exited: false, ready: Promise.resolve() };
    const exited = new Promise<void>((resolve) => {
      proc.on('exit', () => {
        job.exited = true;
        if (this.jobs.get(channel.id) === job) this.jobs.delete(channel.id);
        setTimeout(() => fs.rm(dir, { recursive: true, force: true }, () => undefined), 1000);
        resolve();
      });
      proc.on('error', () => {
        job.exited = true;
        resolve();
      });
    });
    job.ready = (async () => {
      const playlist = path.join(dir, 'index.m3u8');
      const deadline = Date.now() + START_MS;
      while (Date.now() < deadline) {
        if (fs.existsSync(playlist)) return;
        if (job.exited) break;
        await Promise.race([new Promise((resolve) => setTimeout(resolve, 250)), exited]);
      }
      if (!job.exited) this.stop(channel.id);
      // Addresses (often carrying the account's name and password) stay out of the log.
      const reason = stderr.replace(/\b[a-z]+:\/\/\S+/gi, '<address>').trim().split('\n').pop() || 'no output';
      this.logger.warn(`Remux of a channel didn't start: ${reason}`);
      throw new HttpException({ message: "The channel couldn't be converted for playback" }, 502);
    })();
    // A failed start is reported to the caller; nothing else waits on it.
    job.ready.catch(() => undefined);
    this.jobs.set(channel.id, job);
    if (!this.reaper) this.reaper = setInterval(() => this.reap(), 10_000);
    this.logger.log(`Remuxing a channel (${this.jobs.size} running)`);
    return job;
  }

  private reap() {
    const now = Date.now();
    for (const [id, job] of this.jobs) if (now - job.touched > IDLE_MS) this.stop(id);
    if (!this.jobs.size && this.reaper) {
      clearInterval(this.reaper);
      this.reaper = null;
    }
  }

  private stop(id: string) {
    const job = this.jobs.get(id);
    if (!job) return;
    this.jobs.delete(id);
    if (!job.exited) job.proc.kill('SIGKILL');
  }
}

import { ChildProcess, execFile, spawn } from 'child_process';
import { EventEmitter } from 'events';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);

export type MpvState = {
  time: number;
  duration: number;
  paused: boolean;
  eof: boolean;
  volume: number;
  muted: boolean;
  buffering: boolean;
  ready: boolean;
};

export class MpvEngine extends EventEmitter {
  private proc: ChildProcess | null = null;
  private socket: net.Socket | null = null;
  private buf = '';
  private nextId = 1;
  private pending = new Map<number, { resolve: (value: unknown) => void; reject: (err: Error) => void }>();
  private binary: string | null = null;
  private lastTimeEmit = 0;
  private state: MpvState = {
    time: 0,
    duration: 0,
    paused: true,
    eof: false,
    volume: 1,
    muted: false,
    buffering: false,
    ready: false,
  };

  async find(): Promise<string | null> {
    if (this.binary && fs.existsSync(this.binary)) return this.binary;
    const fromEnv = process.env.MEDIA_NINJA_MPV;
    if (fromEnv && fs.existsSync(fromEnv)) {
      this.binary = fromEnv;
      return fromEnv;
    }
    try {
      const { stdout } = await execFileAsync('where.exe', ['mpv'], { windowsHide: true });
      const hit = stdout.split(/\r?\n/).map((line) => line.trim()).find((line) => line.length > 0);
      if (hit && fs.existsSync(hit)) {
        this.binary = hit;
        return hit;
      }
    } catch {
      /* not on PATH */
    }
    const homes = [
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'mpv', 'mpv.exe'),
      path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'mpv', 'mpv.exe'),
      path.join(os.homedir(), 'scoop', 'apps', 'mpv', 'current', 'mpv.exe'),
      path.join(process.env.LOCALAPPDATA || '', 'Programs', 'mpv', 'mpv.exe'),
      path.join(process.env.LOCALAPPDATA || '', 'mpv', 'mpv.exe'),
    ];
    for (const candidate of homes) {
      if (candidate && fs.existsSync(candidate)) {
        this.binary = candidate;
        return candidate;
      }
    }
    return null;
  }

  running(): boolean {
    return Boolean(this.proc && this.socket);
  }

  async start(wid: string): Promise<void> {
    if (this.proc) return;
    const binary = await this.find();
    if (!binary) throw new Error('mpv was not found. Install mpv and restart Media Ninja.');
    const pipe = `\\\\.\\pipe\\mpv-mn-${process.pid}`;
    this.proc = spawn(binary, [
      `--wid=${wid}`,
      `--input-ipc-server=${pipe}`,
      '--no-config',
      '--idle=yes',
      '--keep-open=yes',
      '--sid=no',
      '--force-window=yes',
      '--osc=no',
      '--osd-level=0',
      '--no-input-default-bindings',
      '--input-vo-keyboard=no',
      '--input-media-keys=no',
      '--no-focus-on-open',
      '--cursor-autohide=always',
      '--vo=gpu-next',
      '--gpu-api=d3d11',
      '--hwdec=auto-safe',
      '--target-colorspace-hint=yes',
      '--hr-seek=yes',
      '--volume-max=100',
      '--msg-level=all=error',
    ], { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    this.proc.stderr?.on('data', (chunk) => {
      const line = chunk.toString().trim();
      if (line) this.emit('log', line);
    });
    this.proc.on('exit', () => {
      this.proc = null;
      this.socket?.destroy();
      this.socket = null;
    });
    await this.connect(pipe);
    await Promise.all([
      this.command(['observe_property', 1, 'time-pos']),
      this.command(['observe_property', 2, 'duration']),
      this.command(['observe_property', 3, 'pause']),
      this.command(['observe_property', 4, 'eof-reached']),
      this.command(['observe_property', 5, 'volume']),
      this.command(['observe_property', 6, 'mute']),
      this.command(['observe_property', 7, 'paused-for-cache']),
      this.command(['observe_property', 8, 'seeking']),
    ]);
  }

  async load(filePath: string, startSeconds = 0, audioIndex = 0): Promise<void> {
    this.state.ready = false;
    this.state.eof = false;
    this.state.buffering = true;
    this.emit('state', { ...this.state });
    const loaded = new Promise<void>((resolve) => {
      const onLoaded = () => {
        this.off('loaded', onLoaded);
        resolve();
      };
      this.on('loaded', onLoaded);
      setTimeout(() => {
        this.off('loaded', onLoaded);
        resolve();
      }, 12000);
    });
    await this.command(['loadfile', filePath, 'replace']);
    await loaded;
    if (startSeconds > 0.4) await this.command(['set_property', 'time-pos', startSeconds]);
    if (audioIndex > 0) await this.command(['set_property', 'aid', audioIndex + 1]);
    await this.command(['set_property', 'pause', false]);
    this.state.buffering = false;
    this.state.paused = false;
    this.state.ready = true;
    this.emit('state', { ...this.state });
  }

  async pause(): Promise<void> {
    await this.command(['set_property', 'pause', true]);
  }

  async resume(): Promise<void> {
    await this.command(['set_property', 'pause', false]);
  }

  async togglePause(): Promise<void> {
    await this.command(['cycle', 'pause']);
  }

  async seek(seconds: number): Promise<void> {
    await this.command(['set_property', 'time-pos', Math.max(0, seconds)]);
  }

  async setVolume(volume: number): Promise<void> {
    const value = Math.min(1, Math.max(0, volume));
    await this.command(['set_property', 'volume', Math.round(value * 100)]);
    await this.command(['set_property', 'mute', value === 0]);
  }

  async setMuted(muted: boolean): Promise<void> {
    await this.command(['set_property', 'mute', muted]);
  }

  async setSpeed(speed: number): Promise<void> {
    await this.command(['set_property', 'speed', speed]);
  }

  async setAudio(index: number): Promise<void> {
    await this.command(['set_property', 'aid', index + 1]);
  }

  async stop(): Promise<void> {
    try { await this.command(['stop']); } catch { /* ignore */ }
    this.state.ready = false;
    this.state.paused = true;
    this.state.buffering = false;
    this.emit('state', { ...this.state });
  }

  destroy(): void {
    for (const pending of this.pending.values()) pending.reject(new Error('mpv stopped'));
    this.pending.clear();
    try { this.socket?.destroy(); } catch { /* ignore */ }
    this.socket = null;
    try { this.proc?.kill(); } catch { /* ignore */ }
    this.proc = null;
  }

  private connect(pipe: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const started = Date.now();
      const tryConnect = () => {
        const sock = net.connect(pipe);
        const fail = () => {
          sock.destroy();
          if (Date.now() - started > 8000) {
            reject(new Error('Could not connect to mpv'));
            return;
          }
          setTimeout(tryConnect, 80);
        };
        sock.once('connect', () => {
          this.socket = sock;
          sock.setEncoding('utf8');
          sock.on('data', (chunk) => this.onData(String(chunk)));
          sock.on('error', () => undefined);
          resolve();
        });
        sock.once('error', fail);
      };
      tryConnect();
    });
  }

  private onData(chunk: string) {
    this.buf += chunk;
    const lines = this.buf.split('\n');
    this.buf = lines.pop() || '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let msg: Record<string, unknown>;
      try { msg = JSON.parse(trimmed) as Record<string, unknown>; } catch { continue; }
      if (typeof msg.request_id === 'number' && this.pending.has(msg.request_id)) {
        const pending = this.pending.get(msg.request_id);
        this.pending.delete(msg.request_id);
        if (!pending) continue;
        if (msg.error && msg.error !== 'success') pending.reject(new Error(String(msg.error)));
        else pending.resolve(msg.data);
        continue;
      }
      if (msg.event === 'property-change') this.onProperty(String(msg.name || ''), msg.data);
      if (msg.event === 'file-loaded') this.emit('loaded');
      if (msg.event === 'end-file' && msg.reason === 'eof') {
        this.state.eof = true;
        this.emit('state', { ...this.state });
      }
    }
  }

  private onProperty(name: string, data: unknown) {
    if (name === 'time-pos' && typeof data === 'number') this.state.time = data;
    if (name === 'duration' && typeof data === 'number') this.state.duration = data;
    if (name === 'pause' && typeof data === 'boolean') this.state.paused = data;
    if (name === 'eof-reached') this.state.eof = Boolean(data);
    if (name === 'volume' && typeof data === 'number') this.state.volume = Math.min(1, Math.max(0, data / 100));
    if (name === 'mute' && typeof data === 'boolean') this.state.muted = data;
    if (name === 'paused-for-cache') this.state.buffering = Boolean(data);
    if (name === 'seeking') this.state.buffering = Boolean(data) || this.state.buffering;
    this.state.ready = true;
    const frequent = name === 'time-pos';
    const now = Date.now();
    if (frequent && now - this.lastTimeEmit < 200) return;
    if (frequent) this.lastTimeEmit = now;
    this.emit('state', { ...this.state });
  }

  private command(args: unknown[]): Promise<unknown> {
    return new Promise((resolve, reject) => {
      if (!this.socket) {
        reject(new Error('mpv is not running'));
        return;
      }
      const requestId = this.nextId;
      this.nextId += 1;
      this.pending.set(requestId, { resolve, reject });
      this.socket.write(`${JSON.stringify({ command: args, request_id: requestId })}\n`);
      setTimeout(() => {
        if (!this.pending.has(requestId)) return;
        this.pending.delete(requestId);
        reject(new Error('mpv command timed out'));
      }, 8000);
    });
  }
}

export const hwndFromBuffer = (handle: Buffer): string => {
  if (handle.length >= 8) return handle.readBigUInt64LE(0).toString();
  return String(handle.readUInt32LE(0));
};

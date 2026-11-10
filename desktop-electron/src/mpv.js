// mpv.exe as a child window of the app window (--wid), driven over its JSON IPC pipe.
// Same options and event names as desktop-qt-legacy's MpvPlayer, so web/src/player/nativeEngine.ts
// works unchanged.
const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const net = require('net');

// mpv property -> event name (desktop-qt-legacy MpvPlayer::observed).
const OBSERVED = {
  'time-pos': 'time',
  duration: 'duration',
  pause: 'paused',
  'paused-for-cache': 'buffering',
  'eof-reached': 'eof',
  'track-list': 'tracks',
  'video-params': 'video',
  'video-out-params': 'videoOut',
  'hwdec-current': 'hwdec',
  volume: 'volume',
  mute: 'muted',
  // For subtitle placement (main.js / subtitle-place.js): window and black bar sizes, current text.
  'osd-dimensions': 'osd',
  'sub-text': 'subText',
};

class Mpv extends EventEmitter {
  constructor({ exe, wid, logFile, log }) {
    super();
    this.exe = exe;
    this.wid = wid;
    this.logFile = logFile;
    this.log = log || (() => {});
    this.pipe = `\\\\.\\pipe\\media-ninja-mpv-${process.pid}`;
    this.state = {};
    this.pending = new Map();
    this.nextId = 1;
    this.queue = [];
    this.lastTime = 0;
  }

  start() {
    const args = [
      '--config=no', `--wid=${this.wid}`, `--input-ipc-server=${this.pipe}`,
      '--vo=gpu-next', '--gpu-api=d3d11', '--hwdec=d3d11va',
      // Tell the swapchain the video's colour space, so HDR10 goes out as HDR10.
      '--target-colorspace-hint=yes', '--video-sync=display-resample', '--ao=wasapi',
      // The page owns keyboard and mouse; mpv only draws.
      '--input-default-bindings=no', '--input-vo-keyboard=no', '--input-cursor=no',
      '--osc=no', '--osd-level=0', '--cursor-autohide=no',
      '--keep-open=yes', '--idle=yes', '--force-window=yes', '--hr-seek=yes', '--cache=yes',
      '--terminal=no', `--log-file=${this.logFile}`,
    ];
    this.proc = spawn(this.exe, args, { stdio: 'ignore', windowsHide: true });
    this.proc.on('exit', (code) => {
      this.log(`mpv exited (${code})`);
      this.socket = null;
      this.emit('exit', code);
    });
    this.connect(0);
  }

  connect(attempt) {
    const socket = net.connect(this.pipe);
    socket.on('connect', () => {
      this.socket = socket;
      this.log('mpv pipe connected');
      Object.keys(OBSERVED).forEach((name, i) => this.send(['observe_property', i + 1, name]));
      this.queue.splice(0).forEach((line) => socket.write(line));
    });
    socket.on('error', () => {
      if (this.socket === socket) return;
      if (attempt < 100 && this.proc && this.proc.exitCode === null) setTimeout(() => this.connect(attempt + 1), 50);
    });
    let buffer = '';
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      let nl;
      while ((nl = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 1);
        if (line.trim()) this.message(JSON.parse(line));
      }
    });
  }

  message(msg) {
    if (msg.request_id && this.pending.has(msg.request_id)) {
      const { resolve } = this.pending.get(msg.request_id);
      this.pending.delete(msg.request_id);
      resolve(msg.error === 'success' ? msg.data : undefined);
      return;
    }
    switch (msg.event) {
      case 'property-change': {
        const name = OBSERVED[msg.name];
        if (!name) return;
        this.state[name] = msg.data;
        if (name === 'time') {
          // ~4 per second is plenty for a progress bar.
          const now = Date.now();
          if (now - this.lastTime < 250) return;
          this.lastTime = now;
        }
        if (name === 'eof') {
          if (msg.data) this.emit('event', 'ended', true);
          return;
        }
        this.emit('event', name, msg.data ?? null);
        return;
      }
      case 'file-loaded':
        this.emit('event', 'loaded', true);
        return;
      case 'end-file':
        if (msg.reason === 'error') this.emit('event', 'error', msg.file_error || 'Playback error');
        return;
      default:
    }
  }

  send(command) {
    const id = this.nextId++;
    const line = JSON.stringify({ command, request_id: id }) + '\n';
    const promise = new Promise((resolve) => this.pending.set(id, { resolve }));
    if (this.socket) this.socket.write(line);
    else this.queue.push(line);
    return promise;
  }

  set(name, value) { return this.send(['set_property', name, value]); }
  get(name) { return this.send(['get_property', name]); }

  load(target, startSeconds, headers) {
    void this.set('http-header-fields', headers || []);
    void this.set('pause', false);
    const args = ['loadfile', target, 'replace'];
    // loadfile <url> <flags> <index> <options>  (mpv >= 0.38 takes an index before the options)
    if (startSeconds > 0) args.push('-1', `start=${startSeconds.toFixed(3)}`);
    return this.send(args);
  }

  async snapshot() {
    const [time, duration] = await Promise.all([this.get('time-pos'), this.get('duration')]);
    return { ...this.state, time: time ?? null, duration: duration ?? null };
  }

  quit() {
    if (this.socket) this.socket.write(JSON.stringify({ command: ['quit'] }) + '\n');
    setTimeout(() => { if (this.proc && this.proc.exitCode === null) this.proc.kill(); }, 1500);
  }
}

module.exports = { Mpv };

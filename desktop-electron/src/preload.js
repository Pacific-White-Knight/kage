// window.kage for the web UI: Electron's shape (desktop-electron-legacy/src/preload) plus the native player
// API that desktop-qt-legacy's bridge-shim.js provides, so the web's native engine drives mpv.
const { contextBridge, ipcRenderer } = require('electron');

const listeners = new Map();
ipcRenderer.on('player-event', (_e, name, value) => {
  for (const cb of listeners.get(name) || []) cb(value);
  for (const cb of listeners.get('*') || []) cb(name, value);
});
const fullscreenListeners = new Set();
ipcRenderer.on('fullscreen', (_e, on) => { for (const cb of fullscreenListeners) cb(on); });

const call = (channel, ...args) => ipcRenderer.invoke(channel, ...args);

const bridge = {
  isDesktop: true,
  shell: 'electron',
  pickFolder: () => call('pick-folder'),
  /** Which Kage server the app shows: the connect page, and Settings > Change server. */
  server: {
    current: () => call('server-current'),
    change: () => call('server-change'),
    discover: () => call('server-discover'),
    check: (address) => call('server-check', String(address || '')),
    use: (server) => call('server-use', server || {}),
  },
  onClipboardUrls: (cb) => {
    const handler = (_e, urls) => cb(urls);
    ipcRenderer.on('clipboard-urls', handler);
    return () => { ipcRenderer.removeListener('clipboard-urls', handler); };
  },
  /** Big Picture: the server's TV UI (/tv) fullscreen, for remote, gamepad or keyboard. */
  bigPicture: {
    enter: () => call('big-picture-set', true),
    exit: () => call('big-picture-set', false),
    isOn: () => call('big-picture-is-on'),
  },
  window: {
    minimize: () => call('window-minimize'),
    maximize: () => call('window-maximize'),
    close: () => call('window-close'),
    setFullscreen: (on) => call('window-fullscreen', Boolean(on)),
    isFullscreen: () => call('window-is-fullscreen'),
    onFullscreenChange: (cb) => { fullscreenListeners.add(cb); return () => { fullscreenListeners.delete(cb); }; },
  },
  player: {
    load: (opts) => call('player-load', opts || {}),
    play: () => call('player-set', 'pause', false),
    pause: () => call('player-set', 'pause', true),
    seek: (seconds) => call('player-seek', Number(seconds) || 0),
    stop: () => call('player-stop'),
    setVolume: (volume) => call('player-set', 'volume', Math.min(100, Math.max(0, Number(volume) || 0))),
    setMuted: (muted) => call('player-set', 'mute', Boolean(muted)),
    setSpeed: (speed) => call('player-set', 'speed', Math.min(4, Math.max(0.25, Number(speed) || 1))),
    setAudioTrack: (id) => call('player-set', 'aid', Number(id)),
    setSubtitleTrack: (id) => call('player-set', 'sid', id == null || id < 0 ? 'no' : Number(id)),
    state: () => call('player-state'),
    /** Share of the window height (0–0.5) the page's controls cover: subtitles stay above it. */
    setSubtitleLift: (share) => call('player-subtitle-lift', Number(share) || 0),
    setDock: (rect) => call('player-dock', rect || null),
    on: (name, cb) => {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(cb);
      return () => { listeners.get(name).delete(cb); };
    },
  },
  display: {
    info: () => call('display-info'),
    /** Settings > Playback: { passthrough, subtitleScale, subtitlePosition } (no HDR / refresh-rate switching). */
    settings: {
      get: () => call('playback-get'),
      set: (changes) => call('playback-set', changes || {}),
    },
  },
};

contextBridge.exposeInMainWorld('kage', bridge);
// Its name before the rename to Kage: the pages of a server not updated since still look for it.
contextBridge.exposeInMainWorld('mediaNinja', bridge);

// Kage desktop app: Electron UI with mpv playing underneath (see README.md).
//
// One frameless, see-through Electron window loads the web UI from the server. mpv.exe draws the
// video in a child window of it (--wid), below Chromium's content: on the player page the page
// turns see-through (web nativeEngine) and the React controls sit over the video. Chromium draws
// straight to its own window, so there's no QtWebEngine frame handoff (the NVIDIA artifacts), and
// the child window moves, snaps and maximises with the app window by itself.
const { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, screen, session, shell, Tray } = require('electron');
const fs = require('fs');
const path = require('path');
const { Mpv } = require('./mpv');
const { assStyle, subtitlePos } = require('./subtitle-place');
const { displayHdr, frameLook, isZoomed, restore, snapStyleApply, unzoomTo, videoChildSettle } = require('./win32');
const { LOCAL_URL, serverCheck, serverDiscover, serverSave, serverSaved, serverUrlNormalize } = require('./servers');
const { updaterCreate } = require('./updater');

const root = app.isPackaged ? path.dirname(process.execPath) : path.join(__dirname, '..');
// Packed with the app (inside app.asar when installed), not next to the exe.
const iconPath = path.join(__dirname, '..', 'build', 'icon.ico');
const mpvExe = app.isPackaged ? path.join(process.resourcesPath, 'mpv', 'mpv.exe') : path.join(root, 'vendor', 'mpv', 'mpv.exe');

// KAGE_<name>, else its name from before the rename to Kage (MEDIA_NINJA_<name> / MN_<name>).
const env = (name) => process.env[`KAGE_${name}`] || process.env[`MEDIA_NINJA_${name}`] || process.env[`MN_${name}`] || '';

// The server the UI comes from: KAGE_URL (dev / testing), else the one chosen on the
// connect page (<userData>/server.json), else a server.url file next to the exe (optional, for a
// pre-set install), else a server on this PC, else the connect page asks. See servers.js.
const envServerUrl = () => serverUrlNormalize(env('URL'));
const fileServerUrl = () => {
  try { return serverUrlNormalize(fs.readFileSync(path.join(root, 'server.url'), 'utf8')); } catch { return null; }
};

const logPath = () => path.join(app.getPath('userData'), 'app.log');
const log = (...parts) => {
  const line = `${new Date().toISOString().slice(11, 23)} ${parts.join(' ')}\n`;
  process.stdout.write(line);
  try { fs.appendFileSync(logPath(), line); } catch { /* ignore */ }
};

// Dev / testing: KAGE_DEVTOOLS=1 opens the DevTools protocol on 9225 (loopback); KAGE_USER_DATA puts
// the profile (login, logs) somewhere else.
if (env('DEVTOOLS')) app.commandLine.appendSwitch('remote-debugging-port', '9225');
if (env('USER_DATA')) app.setPath('userData', env('USER_DATA'));
// Snapping needs WS_THICKFRAME on the window (win32.js snapStyleApply); with it on a transparent
// window, Chromium's occlusion check decided the window was covered and stopped drawing the page
// (all black, document.visibilityState "hidden"). Minimised windows still count as hidden.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

if (!app.requestSingleInstanceLock()) app.quit();
// Its own taskbar identity (the installer's appId), so it doesn't group with the other apps.
app.setAppUserModelId('com.kage.desktop');
const APP_TITLE = 'Kage';

let win = null;
let mpv = null;
let tray = null;
let updater = null;
// mpv playing (an update asks to restart only when not): its last time-pos, and pause.
let mpvTimeAt = 0;
let mpvPaused = true;

// Settings > Playback (what mpv does itself). No HDR or refresh-rate switching: Windows HDR is
// left on by the user, so the page doesn't show those. Stored in <userData>/playback.json.
const PASSTHROUGH_CODECS = 'ac3,eac3,dts';  // Dolby Digital, DD+, DTS: what soundbars decode
const SUBTITLE_SCALES = [0.75, 1, 1.25, 1.5];
// 'picture': mpv's default. 'bars': subtitles go in the black bars of a widescreen film (below the
// picture), for every kind: text already does; ASS needs sub-ass-force-margins, and picture
// subtitles (Blu-ray PGS) stretch-image-subs-to-screen, which draws them on the whole window
// where the disc placed them (sub-pos has no effect on those).
const SUBTITLE_POSITIONS = ['picture', 'bars'];
let playback = { passthrough: false, subtitleScale: 1, subtitlePosition: 'picture' };
const playbackFile = () => path.join(app.getPath('userData'), 'playback.json');
const playbackLoad = () => {
  try { playback = { ...playback, ...JSON.parse(fs.readFileSync(playbackFile(), 'utf8')) }; } catch { /* defaults */ }
};
// While the player's controls show, subtitles move up out of their way (the page sets this:
// share of the window height the controls cover). Bars mode then goes back to the picture.
let subtitleLift = 0;
// What the placement needs (subtitle-place.js): bar sizes, the current subtitle's line count and
// its track's style; mpv reports them as they change.
const sub = { osd: null, lines: 1, style: null, trackKey: null, pos: 100, textFont: 38, textMargin: 34 };

const subPosApply = () => {
  if (!mpv) return;
  const bars = playback.subtitlePosition === 'bars' && subtitleLift <= 0;
  const style = sub.style || { kind: 'text', fontSize: sub.textFont, marginY: sub.textMargin };
  const pos = subtitlePos({
    osd: sub.osd,
    lines: sub.lines,
    style,
    subScale: playback.subtitleScale,
    bars,
    liftPx: subtitleLift > 0 && sub.osd ? subtitleLift * sub.osd.h : 0,
  });
  const rounded = Math.round(Math.max(50, Math.min(150, pos)) * 100) / 100;
  if (rounded === sub.pos) return;
  sub.pos = rounded;
  void mpv.set('sub-pos', rounded);
};

const subtitlesApply = () => {
  if (!mpv) return;
  const bars = playback.subtitlePosition === 'bars' && subtitleLift <= 0;
  void mpv.set('sub-ass-force-margins', bars);
  void mpv.set('stretch-image-subs-to-screen', bars);
  subPosApply();
};

const IMAGE_SUBS = new Set(['hdmv_pgs_subtitle', 'dvd_subtitle', 'dvb_subtitle', 'xsub', 'pgssub', 'dvdsub']);

/** mpv events the placement follows: window / bar size, subtitle text, the selected track. */
const subtitleEvent = (name, value) => {
  if (name === 'osd') {
    sub.osd = value && value.h ? value : null;
    subPosApply();
  } else if (name === 'subText') {
    sub.lines = typeof value === 'string' && value ? value.split('\n').length : 1;
    subPosApply();
  } else if (name === 'tracks') {
    const track = (Array.isArray(value) ? value : []).find((t) => t.type === 'sub' && t.selected);
    const key = track ? `${track.id}:${track.codec}:${track['ff-index'] ?? ''}` : null;
    if (key === sub.trackKey) return;
    sub.trackKey = key;
    if (!track || IMAGE_SUBS.has(track.codec)) {
      sub.style = track ? { kind: 'image' } : null;
      subPosApply();
      return;
    }
    sub.style = null;  // mpv's own text style until the ASS header (if any) is read
    void mpv.get('sub-ass-extradata').then((extradata) => {
      if (sub.trackKey !== key) return;
      sub.style = track.codec === 'ass' || track.codec === 'ssa' ? assStyle(extradata) : null;
      subPosApply();
    });
    subPosApply();
  }
};

const playbackApply = () => {
  if (!mpv) return;
  void mpv.set('audio-spdif', playback.passthrough ? PASSTHROUGH_CODECS : '');
  void mpv.set('sub-scale', playback.subtitleScale);
  subtitlesApply();
};

/**
 * Maximise and fullscreen, tracked here. Electron fakes both for a transparent window by
 * resizing it: maximise = the screen's work area, fullscreen = the whole screen. Its own state
 * checks don't hold up: isMaximized() compares exact bounds and was off by a pixel at 150%
 * scaling (so the button never restored), and fullscreen never tells Windows, so the taskbar
 * stayed on top (from a maximised window that looked like nothing happened at all).
 */
let fullscreenOn = false;
let restoreBounds = null;
let hwnd = 0;

/**
 * Dragging the window to the top edge maximises it in Windows itself. Electron's fullscreen
 * can't resize such a window (the button did nothing), and switching Windows' state around
 * Electron's fullscreen crashed Electron. So a Windows maximise is turned straight into ours:
 * a normal window covering the work area (looks the same), keeping the size to restore to.
 */
const unzoom = () => {
  if (!win || win.isDestroyed() || fullscreenOn || !isZoomed(hwnd)) return;
  const area = screen.dipToScreenRect(win, screen.getDisplayMatching(win.getBounds()).workArea);
  const normal = unzoomTo(hwnd, area);
  if (normal) restoreBounds = screen.screenToDipRect(win, normal);
};

const isMaximized = () => {
  if (!win || fullscreenOn || win.isMinimized()) return false;
  if (hwnd && isZoomed(hwnd)) return true;
  const b = win.getBounds();
  const a = screen.getDisplayMatching(b).workArea;
  return Math.abs(b.x - a.x) <= 2 && Math.abs(b.y - a.y) <= 2 && Math.abs(b.width - a.width) <= 2 && Math.abs(b.height - a.height) <= 2;
};

const maximizeToggle = () => {
  if (!win || fullscreenOn) return;
  if (hwnd && isZoomed(hwnd)) {
    restore(hwnd);
    return;
  }
  if (isMaximized()) {
    win.setBounds(restoreBounds || { width: 1440, height: 900, ...centerOf(1440, 900) });
    restoreBounds = null;
  } else {
    restoreBounds = win.getBounds();
    win.setBounds(screen.getDisplayMatching(win.getBounds()).workArea);
  }
};

const centerOf = (width, height) => {
  const a = screen.getDisplayMatching(win.getBounds()).workArea;
  return { x: Math.round(a.x + (a.width - width) / 2), y: Math.round(a.y + (a.height - height) / 2) };
};

// Fullscreen keeps the window above the taskbar, but only while it's the active window, so
// switching to another app still shows that app.
const fullscreenTopmost = () => {
  if (!win || win.isDestroyed()) return;
  win.setAlwaysOnTop(fullscreenOn && win.isFocused(), 'screen-saver');
};

const boundsFile = () => path.join(app.getPath('userData'), 'window.json');
const boundsLoad = () => {
  try { return JSON.parse(fs.readFileSync(boundsFile(), 'utf8')); } catch { return {}; }
};
const boundsSave = () => {
  if (!win) return;
  const data = { maximized: isMaximized() || (fullscreenOn && Boolean(restoreBounds)) };
  if (!isMaximized() && !fullscreenOn && !win.isMinimized()) data.bounds = win.getBounds();
  else data.bounds = boundsLoad().bounds;
  try { fs.writeFileSync(boundsFile(), JSON.stringify(data)); } catch { /* ignore */ }
};

const create = () => {
  const saved = boundsLoad();
  const visible = saved.bounds && screen.getAllDisplays().some((d) => {
    const a = d.workArea, b = saved.bounds;
    return b.x < a.x + a.width && b.x + b.width > a.x && b.y < a.y + a.height && b.y + b.height > a.y;
  });
  win = new BrowserWindow({
    ...(visible ? saved.bounds : { width: 1440, height: 900 }),
    minWidth: 640,
    minHeight: 400,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    show: false,
    title: APP_TITLE,
    icon: iconPath,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, backgroundThrottling: false },
  });
  if (saved.maximized) {
    restoreBounds = visible ? saved.bounds : null;
    win.setBounds(screen.getDisplayMatching(win.getBounds()).workArea);
  }
  hwnd = Number(win.getNativeWindowHandle().readBigUInt64LE(0));
  win.once('ready-to-show', () => win.show());
  win.on('close', boundsSave);
  // The window (taskbar, Alt+Tab) is always "Kage", whatever the page's own <title> says.
  win.on('page-title-updated', (event) => event.preventDefault());
  // Page (HTML) fullscreen from the player and setFullscreen below both go through Electron's
  // setFullScreen, which resizes the window to the screen and back.
  win.on('enter-full-screen', () => {
    fullscreenOn = true;
    fullscreenTopmost();
    win.webContents.send('fullscreen', true);
  });
  win.on('leave-full-screen', () => {
    fullscreenOn = false;
    fullscreenTopmost();
    win.webContents.send('fullscreen', false);
  });
  win.on('focus', fullscreenTopmost);
  win.on('blur', fullscreenTopmost);
  // New windows (Find download's search sites, trailers, TMDB / IMDb links) open in the system's
  // default browser, with its sign-ins and ad blocker, never as a bare Electron window.
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    if (/^https?:\/\//i.test(target)) void shell.openExternal(target);
    return { action: 'deny' };
  });
  // Right-click: Copy for highlighted text; Cut / Copy / Paste / Select all in text fields.
  // Nothing (no menu) anywhere else.
  win.webContents.on('context-menu', (_e, params) => {
    const flags = params.editFlags;
    const items = params.isEditable
      ? [
        { label: 'Cut', role: 'cut', enabled: flags.canCut },
        { label: 'Copy', role: 'copy', enabled: flags.canCopy },
        { label: 'Paste', role: 'paste', enabled: flags.canPaste },
        { type: 'separator' },
        { label: 'Select all', role: 'selectAll', enabled: flags.canSelectAll },
      ]
      : params.selectionText.trim()
        ? [{ label: 'Copy', role: 'copy' }]
        : [];
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win });
  });
  win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 2 || message.startsWith('[native]')) log('[web]', message);
  });

  const wid = Number(win.getNativeWindowHandle().readBigUInt64LE(0));
  mpv = new Mpv({ exe: mpvExe, wid, logFile: path.join(app.getPath('userData'), 'mpv.log'), log });
  mpv.on('event', (name, value) => {
    if (name === 'time') mpvTimeAt = Date.now();
    else if (name === 'paused') mpvPaused = Boolean(value);
    subtitleEvent(name, value);
    if (win && !win.isDestroyed()) win.webContents.send('player-event', name, value);
  });
  mpv.start();
  playbackApply();
  // mpv's window under the page, always (see win32.js). Cheap check; Chromium can recreate its
  // content window (GPU process restart), which would put it under mpv again.
  // Snapping needs the sizing frame style, which Electron leaves off transparent windows and may
  // drop again (e.g. leaving fullscreen); fullscreen itself goes without it.
  snapStyleApply(wid);
  // Rounded corners and outline; square when maximised or fullscreen (checked as it resizes).
  let square = null;
  const look = () => {
    const next = fullscreenOn || isMaximized();
    if (next === square) return;
    square = next;
    frameLook(wid, next);
  };
  look();
  win.on('resize', look);
  win.on('maximize', () => setTimeout(unzoom, 0));
  win.on('enter-full-screen', look);
  win.on('leave-full-screen', look);
  const settle = setInterval(() => {
    if (!win || win.isDestroyed()) { clearInterval(settle); return; }
    videoChildSettle(wid);
    if (!fullscreenOn) snapStyleApply(wid);
    unzoom();
  }, 250);

  log('mpv', mpvExe);
  // The server may still be starting: retry the first load (like the other shells), then the
  // connect page says it couldn't be reached.
  win.webContents.on('did-fail-load', (_e, code, _desc, _failedUrl, isMain) => {
    if (!isMain || !serverTarget || code === -3) return;  // -3: replaced by another navigation
    if (loadRetries++ < 20) {
      const target = pageUrl();
      setTimeout(() => { if (pageUrl() === target) win.loadURL(target).catch(() => {}); }, 300);
      return;
    }
    void serverUnreachable(serverTarget);
  });
  void serverStart();
};

// ---- Which server ------------------------------------------------------------------------------

let serverTarget = null;  // the server being shown; null on the connect page
let loadRetries = 0;

// Big Picture: the server's 10-foot UI (kage-tv, at /tv) fullscreen, for the couch: remote,
// gamepad or keyboard. Same window, same mpv and sign-in; the normal UI comes back on exit.
// Started with --big-picture (a shortcut, a second launch) or from the tray / the web UI.
let bigPicture = process.argv.includes('--big-picture');
const pageUrl = () => (serverTarget && bigPicture ? `${serverTarget}/tv/` : serverTarget);

const serverLoad = (url) => {
  serverTarget = url;
  loadRetries = 0;
  log('UI', pageUrl());
  win.loadURL(pageUrl()).catch(() => { /* did-fail-load retries */ });
  updater?.serverChanged();
};

const bigPictureSet = (on) => {
  on = Boolean(on);
  if (!win || win.isDestroyed()) return;
  if (on === bigPicture) {
    if (on) win.setFullScreen(true);
    return;
  }
  bigPicture = on;
  log('big picture', on ? 'on' : 'off');
  void mpv?.send(['stop']);
  win.setFullScreen(on);
  if (serverTarget) serverLoad(serverTarget);
  trayMenu();
};

/** The connect page; `failed`: the address that didn't answer. */
const connectShow = (failed) => {
  serverTarget = null;
  log('connect page', failed ? `(${failed} not answering)` : '');
  win.loadFile(path.join(__dirname, 'connect', 'connect.html'), failed ? { query: { failed } } : undefined).catch(() => {});
};

const serverStart = async () => {
  const userData = app.getPath('userData');
  const chosen = envServerUrl() || (serverSaved(userData) || {}).url || fileServerUrl();
  if (chosen) { serverLoad(chosen); return; }
  if ((await serverCheck(LOCAL_URL, 1500)).ok) {
    serverSave(userData, { url: LOCAL_URL });
    serverLoad(LOCAL_URL);
    return;
  }
  connectShow();
};

// A server found on the network may get a new address (the router hands out another IP): ask
// again for the same server by name before giving up on it.
const serverUnreachable = async (url) => {
  const userData = app.getPath('userData');
  const saved = serverSaved(userData);
  if (saved && saved.url === url && saved.name && !envServerUrl()) {
    const again = (await serverDiscover()).find((s) => s.name === saved.name && s.port === saved.port && s.url !== url);
    if (again) {
      log('server', saved.name, 'moved to', again.url);
      serverSave(userData, again);
      serverLoad(again.url);
      return;
    }
  }
  connectShow(url);
};

// The connect page (and Settings > "Change server" in the UI).
ipcMain.handle('server-discover', () => serverDiscover());
ipcMain.handle('server-check', async (_e, input) => {
  const url = serverUrlNormalize(input);
  if (!url) return { ok: false, error: 'That isn’t a server address. Example: 192.168.1.20 or http://192.168.1.20:18470' };
  return { ...(await serverCheck(url)), url };
});
ipcMain.handle('server-use', async (_e, server) => {
  const url = serverUrlNormalize(server && server.url);
  if (!url) return { ok: false, error: 'That isn’t a server address.' };
  const check = await serverCheck(url);
  if (!check.ok) return check;
  serverSave(app.getPath('userData'), { url, name: server.name, port: server.port });
  serverLoad(url);
  return { ok: true };
});
ipcMain.handle('server-current', () => ({
  url: serverTarget || (serverSaved(app.getPath('userData')) || {}).url || null,
  fixed: Boolean(envServerUrl()),
}));
ipcMain.handle('server-change', () => { connectShow(); });

// Local path when the file is on this machine, else the stream with this session's cookies.
ipcMain.handle('player-load', async (_e, opts) => {
  const start = Number(opts.startSeconds) || 0;
  if (opts.path && fs.existsSync(opts.path) && !env('FORCE_STREAM')) {
    log('play file', opts.path, 'from', start);
    return mpv.load(opts.path, start);
  }
  if (!opts.url) {
    win.webContents.send('player-event', 'error', 'File not found on this computer');
    return undefined;
  }
  const cookies = await session.defaultSession.cookies.get({ url: opts.url });
  const header = cookies.map((c) => `${c.name}=${c.value}`).join('; ');
  log('play stream', opts.url, 'from', start, header ? '' : '(no cookies)');
  return mpv.load(opts.url, start, header ? [`Cookie: ${header}`] : []);
});
ipcMain.handle('player-set', (_e, name, value) => mpv.set(name, value));
ipcMain.handle('player-seek', (_e, seconds) => mpv.send(['seek', String(seconds), 'absolute']));
ipcMain.handle('player-stop', () => mpv.send(['stop']));
ipcMain.handle('player-state', () => mpv.snapshot());
ipcMain.handle('player-subtitle-lift', (_e, share) => {
  const next = Math.max(0, Math.min(0.5, Number(share) || 0));
  if (Math.abs(next - subtitleLift) < 0.005) return;
  subtitleLift = next;
  subtitlesApply();
});
// The page's mini player (dock): mpv draws the video only in that part of the window (margins as
// shares of the window's width / height) and hides subtitles, which it would otherwise place across
// the whole window, mostly under the page. null: the whole window again.
ipcMain.handle('player-dock', (_e, rect) => {
  const r = rect && typeof rect === 'object' ? rect : null;
  const share = (value) => Math.max(0, Math.min(0.95, Number(value) || 0));
  mpv.set('video-margin-ratio-left', r ? share(r.left) : 0);
  mpv.set('video-margin-ratio-right', r ? share(r.right) : 0);
  mpv.set('video-margin-ratio-top', r ? share(r.top) : 0);
  mpv.set('video-margin-ratio-bottom', r ? share(r.bottom) : 0);
  mpv.set('sub-visibility', !r);
});
ipcMain.handle('display-info', () => {
  const d = screen.getDisplayMatching(win.getBounds());
  const hwnd = Number(win.getNativeWindowHandle().readBigUInt64LE(0));
  return { found: true, monitorName: d.label || 'This display', refreshHz: d.displayFrequency || undefined, ...displayHdr(hwnd) };
});

ipcMain.handle('playback-get', () => ({ ...playback }));
ipcMain.handle('playback-set', (_e, changes) => {
  if (changes && typeof changes.passthrough === 'boolean') playback.passthrough = changes.passthrough;
  if (changes && SUBTITLE_SCALES.includes(Number(changes.subtitleScale))) playback.subtitleScale = Number(changes.subtitleScale);
  if (changes && SUBTITLE_POSITIONS.includes(changes.subtitlePosition)) playback.subtitlePosition = changes.subtitlePosition;
  try { fs.writeFileSync(playbackFile(), JSON.stringify(playback)); } catch { /* ignore */ }
  playbackApply();
  log('playback settings', JSON.stringify(playback));
  return { ...playback };
});

ipcMain.handle('window-minimize', () => win.minimize());
ipcMain.handle('window-maximize', () => maximizeToggle());
ipcMain.handle('window-close', () => win.close());
ipcMain.handle('window-fullscreen', (_e, on) => win.setFullScreen(Boolean(on)));
ipcMain.handle('big-picture-set', (_e, on) => bigPictureSet(on));
ipcMain.handle('big-picture-is-on', () => bigPicture);
ipcMain.handle('window-is-fullscreen', () => fullscreenOn);
ipcMain.handle('pick-folder', async () => {
  const result = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
  return result.canceled ? null : result.filePaths[0] || null;
});

const show = () => {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
};

// File-host links copied anywhere go to the page (Downloads), like the other desktop apps.
const HOST_FILE = /https?:\/\/(?:www\.)?(?:rapidgator\.net|rg\.to)\/file\/[a-zA-Z0-9]+/gi;
const clipboardWatch = () => {
  let last = clipboard.readText();
  setInterval(() => {
    const text = clipboard.readText();
    if (text === last) return;
    last = text;
    const urls = [...new Set([...text.matchAll(HOST_FILE)].map((m) => m[0].replace(/[.,;:!?)]+$/, '')))];
    if (urls.length && win && !win.isDestroyed()) win.webContents.send('clipboard-urls', urls);
  }, 1000);
};

function trayMenu() {
  if (!tray) return;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Show', click: show },
    ...(updater?.trayItem() ? [updater.trayItem()] : []),
    { label: 'Big Picture', type: 'checkbox', checked: bigPicture, click: (item) => { show(); bigPictureSet(item.checked); } },
    { label: 'Change server…', click: () => { show(); connectShow(); } },
    { label: 'Quit', click: () => app.quit() },
  ]));
}

// A second launch (e.g. a "Kage Big Picture" shortcut with --big-picture) shows this one.
app.on('second-instance', (_e, argv) => {
  show();
  if (argv.includes('--big-picture')) bigPictureSet(true);
});
app.whenReady().then(() => {
  try { fs.writeFileSync(logPath(), ''); } catch { /* ignore */ }
  playbackLoad();
  create();
  if (bigPicture) win.once('ready-to-show', () => win.setFullScreen(true));
  updater = updaterCreate({
    serverUrl: () => serverTarget,
    // Not over a playing video, Big Picture (a remote can't click a dialog) or a hidden window.
    canAsk: () => Boolean(win && !win.isDestroyed() && win.isVisible() && win.isFocused() && !win.isMinimized()
      && !bigPicture && (mpvPaused || Date.now() - mpvTimeAt > 5000)),
    parent: () => win,
    log,
    onChange: () => trayMenu(),
  });
  clipboardWatch();
  tray = new Tray(iconPath);
  tray.setToolTip(APP_TITLE);
  trayMenu();
  tray.on('click', show);
});

// Dev (scripts/dev-watch.js sets KAGE_WATCH): a save in src/ closes the app and exits with
// RESTART_CODE, which the runner takes as "start me again" with the new code.
const RESTART_CODE = 75;
let restarting = false;
if (env('WATCH') && !app.isPackaged) {
  let timer = null;
  fs.watch(__dirname, (_event, file) => {
    if (!file || !file.endsWith('.js') || restarting) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      restarting = true;
      log('restart:', file, 'changed');
      if (win && !win.isDestroyed()) win.close();
      else app.exit(RESTART_CODE);
    }, 300);
  });
}

app.on('window-all-closed', () => {
  if (restarting) {
    // Exiting now: mpv.quit's grace period wouldn't run, so stop it outright.
    if (mpv && mpv.proc && mpv.proc.exitCode === null) mpv.proc.kill();
    app.exit(RESTART_CODE);
    return;
  }
  if (mpv) mpv.quit();
  app.quit();
});

// Kage desktop app: Electron UI with mpv playing underneath (see README.md).
//
// One frameless, see-through Electron window loads the web UI from the server. mpv.exe draws the
// video in a child window of it (--wid), below Chromium's content: on the player page the page
// turns see-through (web nativeEngine) and the React controls sit over the video. Chromium draws
// straight to its own window, so there's no QtWebEngine frame handoff (the NVIDIA artifacts), and
// the child window moves, snaps and maximises with the app window by itself.
const { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, screen, session, Tray } = require('electron');
const fs = require('fs');
const path = require('path');
const { Mpv } = require('./mpv');
const { displayHdr, snapStyleApply, videoChildSettle } = require('./win32');

const root = app.isPackaged ? path.dirname(process.execPath) : path.join(__dirname, '..');
// Packed with the app (inside app.asar when installed), not next to the exe.
const iconPath = path.join(__dirname, '..', 'build', 'icon.ico');
const mpvExe = app.isPackaged ? path.join(process.resourcesPath, 'mpv', 'mpv.exe') : path.join(root, 'vendor', 'mpv', 'mpv.exe');

const serverUrl = () => {
  let url = (process.env.MEDIA_NINJA_URL || '').trim();
  if (!url) {
    try { url = fs.readFileSync(path.join(root, 'server.url'), 'utf8').trim(); } catch { /* none */ }
  }
  return (url || 'http://127.0.0.1:18470').replace(/\/+$/, '');
};

const logPath = () => path.join(app.getPath('userData'), 'app.log');
const log = (...parts) => {
  const line = `${new Date().toISOString().slice(11, 23)} ${parts.join(' ')}\n`;
  process.stdout.write(line);
  try { fs.appendFileSync(logPath(), line); } catch { /* ignore */ }
};

// Dev / testing: MN_DEVTOOLS=1 opens the DevTools protocol on 9225 (loopback); MN_USER_DATA puts
// the profile (login, logs) somewhere else.
if (process.env.MN_DEVTOOLS) app.commandLine.appendSwitch('remote-debugging-port', '9225');
if (process.env.MN_USER_DATA) app.setPath('userData', process.env.MN_USER_DATA);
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

// Settings > Playback (what mpv does itself). No HDR or refresh-rate switching: Windows HDR is
// left on by the user, so the page doesn't show those. Stored in <userData>/playback.json.
const PASSTHROUGH_CODECS = 'ac3,eac3,dts';  // Dolby Digital, DD+, DTS: what soundbars decode
const SUBTITLE_SCALES = [0.75, 1, 1.25, 1.5];
let playback = { passthrough: false, subtitleScale: 1 };
const playbackFile = () => path.join(app.getPath('userData'), 'playback.json');
const playbackLoad = () => {
  try { playback = { ...playback, ...JSON.parse(fs.readFileSync(playbackFile(), 'utf8')) }; } catch { /* defaults */ }
};
const playbackApply = () => {
  if (!mpv) return;
  void mpv.set('audio-spdif', playback.passthrough ? PASSTHROUGH_CODECS : '');
  void mpv.set('sub-scale', playback.subtitleScale);
};

const boundsFile = () => path.join(app.getPath('userData'), 'window.json');
const boundsLoad = () => {
  try { return JSON.parse(fs.readFileSync(boundsFile(), 'utf8')); } catch { return {}; }
};
const boundsSave = () => {
  if (!win) return;
  const data = { maximized: win.isMaximized() };
  if (!win.isMaximized() && !win.isFullScreen() && !win.isMinimized()) data.bounds = win.getBounds();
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
  if (saved.maximized) win.maximize();
  win.once('ready-to-show', () => win.show());
  win.on('close', boundsSave);
  // The window (taskbar, Alt+Tab) is always "Kage", whatever the page's own <title> says.
  win.on('page-title-updated', (event) => event.preventDefault());
  win.on('enter-full-screen', () => win.webContents.send('fullscreen', true));
  win.on('leave-full-screen', () => win.webContents.send('fullscreen', false));
  win.webContents.on('console-message', (_e, level, message) => {
    if (level >= 2 || message.startsWith('[native]')) log('[web]', message);
  });

  const wid = Number(win.getNativeWindowHandle().readBigUInt64LE(0));
  mpv = new Mpv({ exe: mpvExe, wid, logFile: path.join(app.getPath('userData'), 'mpv.log'), log });
  mpv.on('event', (name, value) => { if (win && !win.isDestroyed()) win.webContents.send('player-event', name, value); });
  mpv.start();
  playbackApply();
  // mpv's window under the page, always (see win32.js). Cheap check; Chromium can recreate its
  // content window (GPU process restart), which would put it under mpv again.
  // Snapping needs the sizing frame style, which Electron leaves off transparent windows and may
  // drop again (e.g. leaving fullscreen); fullscreen itself goes without it.
  snapStyleApply(wid);
  const settle = setInterval(() => {
    if (!win || win.isDestroyed()) { clearInterval(settle); return; }
    videoChildSettle(wid);
    if (!win.isFullScreen()) snapStyleApply(wid);
  }, 250);

  const url = serverUrl();
  log('UI', url, 'mpv', mpvExe);
  // The server may still be starting: retry the first load (like the other shells).
  let retries = 0;
  win.webContents.on('did-fail-load', (_e, code, _desc, failedUrl, isMain) => {
    if (isMain && retries++ < 20) setTimeout(() => win.loadURL(url), 300);
  });
  win.loadURL(url);
};

// Local path when the file is on this machine, else the stream with this session's cookies.
ipcMain.handle('player-load', async (_e, opts) => {
  const start = Number(opts.startSeconds) || 0;
  if (opts.path && fs.existsSync(opts.path) && !process.env.MN_FORCE_STREAM) {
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
ipcMain.handle('display-info', () => {
  const d = screen.getDisplayMatching(win.getBounds());
  const hwnd = Number(win.getNativeWindowHandle().readBigUInt64LE(0));
  return { found: true, monitorName: d.label || 'This display', refreshHz: d.displayFrequency || undefined, ...displayHdr(hwnd) };
});

ipcMain.handle('playback-get', () => ({ ...playback }));
ipcMain.handle('playback-set', (_e, changes) => {
  if (changes && typeof changes.passthrough === 'boolean') playback.passthrough = changes.passthrough;
  if (changes && SUBTITLE_SCALES.includes(Number(changes.subtitleScale))) playback.subtitleScale = Number(changes.subtitleScale);
  try { fs.writeFileSync(playbackFile(), JSON.stringify(playback)); } catch { /* ignore */ }
  playbackApply();
  log('playback settings', JSON.stringify(playback));
  return { ...playback };
});

ipcMain.handle('window-minimize', () => win.minimize());
ipcMain.handle('window-maximize', () => (win.isMaximized() ? win.unmaximize() : win.maximize()));
ipcMain.handle('window-close', () => win.close());
ipcMain.handle('window-fullscreen', (_e, on) => win.setFullScreen(Boolean(on)));
ipcMain.handle('window-is-fullscreen', () => win.isFullScreen());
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

app.on('second-instance', show);
app.whenReady().then(() => {
  try { fs.writeFileSync(logPath(), ''); } catch { /* ignore */ }
  playbackLoad();
  create();
  clipboardWatch();
  tray = new Tray(iconPath);
  tray.setToolTip(APP_TITLE);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Show', click: show },
    { label: 'Quit', click: () => app.quit() },
  ]));
  tray.on('click', show);
});
app.on('window-all-closed', () => {
  if (mpv) mpv.quit();
  app.quit();
});

import { app, BrowserWindow, dialog, ipcMain, Menu, Tray, nativeImage } from 'electron';
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { hwndFromBuffer, MpvEngine, MpvState } from './mpv-engine';

const SERVER_URL_PROD = 'http://127.0.0.1:3840';
const HEALTH = 'http://127.0.0.1:3840/api/health';
const LOAD_RETRIES = 20;

let hostWindow: BrowserWindow | null = null;
let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let serverChild: ReturnType<typeof spawn> | null = null;
let mpv: MpvEngine | null = null;
let closing = false;

const isDev = !app.isPackaged;
const preloadPath = path.join(__dirname, '../preload/index.js');

const appUrl = () => {
  if (isDev) return process.env.ELECTRON_RENDERER_URL || 'http://127.0.0.1:5174';
  return SERVER_URL_PROD;
};

const loadAppUrl = (win: BrowserWindow, url: string) => {
  let attempts = 0;
  const tryLoad = () => {
    attempts += 1;
    void win.loadURL(url);
  };
  win.webContents.on('did-fail-load', (_event, _code, _desc, _validated, isMainFrame) => {
    if (!isMainFrame || attempts >= LOAD_RETRIES || win.isDestroyed()) return;
    setTimeout(tryLoad, 300);
  });
  tryLoad();
};

const syncOverlay = () => {
  if (!hostWindow || !mainWindow || hostWindow.isDestroyed() || mainWindow.isDestroyed()) return;
  const bounds = hostWindow.getContentBounds();
  mainWindow.setBounds(bounds, false);
};

const sendState = (state: MpvState) => {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('player-state', state);
};

const mpvEnsure = async () => {
  if (mpv?.running()) return mpv;
  if (!hostWindow || hostWindow.isDestroyed()) throw new Error('Desktop window is not ready');
  const engine = mpv || new MpvEngine();
  mpv = engine;
  engine.on('state', sendState);
  engine.on('log', (line: string) => console.warn(`[mpv] ${line}`));
  if (!engine.running()) {
    await engine.start(hwndFromBuffer(hostWindow.getNativeWindowHandle()));
  }
  return engine;
};

const createWindow = () => {
  hostWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    backgroundColor: '#000000',
    title: 'Media Ninja',
    autoHideMenuBar: true,
    webPreferences: {
      backgroundThrottling: false,
    },
  });

  mainWindow = new BrowserWindow({
    parent: hostWindow,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    skipTaskbar: true,
    show: false,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  void hostWindow.loadURL('about:blank');
  loadAppUrl(mainWindow, appUrl());
  syncOverlay();
  mainWindow.once('ready-to-show', () => {
    syncOverlay();
    mainWindow?.show();
  });

  hostWindow.on('move', syncOverlay);
  hostWindow.on('resize', syncOverlay);
  hostWindow.on('maximize', syncOverlay);
  hostWindow.on('unmaximize', syncOverlay);
  hostWindow.on('enter-full-screen', () => {
    syncOverlay();
    mainWindow?.webContents.send('player-fullscreen', true);
  });
  hostWindow.on('leave-full-screen', () => {
    syncOverlay();
    mainWindow?.webContents.send('player-fullscreen', false);
  });

  hostWindow.on('closed', () => {
    hostWindow = null;
    mpv?.destroy();
    mpv = null;
    if (!closing && mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
    if (!closing && hostWindow && !hostWindow.isDestroyed()) {
      closing = true;
      hostWindow.close();
    }
  });
};

const serverStartIfNeeded = async () => {
  try {
    const res = await fetch(HEALTH);
    if (res.ok) return;
  } catch {
    /* not running */
  }
  const mainJs = path.resolve(__dirname, '../../../server/dist/main.js');
  if (!fs.existsSync(mainJs)) {
    console.warn(`Server bundle missing at ${mainJs}. Start the server with npm run dev.`);
    return;
  }
  serverChild = spawn(process.execPath, [mainJs], {
    cwd: path.resolve(__dirname, '../../../server'),
    stdio: 'ignore',
    detached: false,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
  });
};

app.whenReady().then(async () => {
  ipcMain.handle('pick-folder', async () => {
    const result = hostWindow
      ? await dialog.showOpenDialog(hostWindow, { properties: ['openDirectory'] })
      : await dialog.showOpenDialog({ properties: ['openDirectory'] });
    if (result.canceled || !result.filePaths[0]) return null;
    return result.filePaths[0];
  });

  ipcMain.handle('player-available', async () => {
    const engine = mpv || new MpvEngine();
    mpv = engine;
    return Boolean(await engine.find());
  });

  ipcMain.handle('player-load', async (_event, opts: { path: string; startSeconds?: number; audioIndex?: number }) => {
    const engine = await mpvEnsure();
    await engine.load(opts.path, opts.startSeconds || 0, opts.audioIndex || 0);
  });
  ipcMain.handle('player-pause', async () => { await mpv?.pause(); });
  ipcMain.handle('player-resume', async () => { await mpv?.resume(); });
  ipcMain.handle('player-toggle', async () => { await mpv?.togglePause(); });
  ipcMain.handle('player-seek', async (_event, seconds: number) => { await mpv?.seek(seconds); });
  ipcMain.handle('player-volume', async (_event, volume: number) => { await mpv?.setVolume(volume); });
  ipcMain.handle('player-muted', async (_event, muted: boolean) => { await mpv?.setMuted(muted); });
  ipcMain.handle('player-speed', async (_event, speed: number) => { await mpv?.setSpeed(speed); });
  ipcMain.handle('player-audio', async (_event, index: number) => { await mpv?.setAudio(index); });
  ipcMain.handle('player-stop', async () => { await mpv?.stop(); });
  ipcMain.handle('player-fullscreen', async (_event, on?: boolean) => {
    if (!hostWindow) return false;
    const next = typeof on === 'boolean' ? on : !hostWindow.isFullScreen();
    hostWindow.setFullScreen(next);
    return next;
  });

  await serverStartIfNeeded();
  createWindow();

  const icon = nativeImage.createEmpty();
  tray = new Tray(icon);
  tray.setToolTip('Media Ninja');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Show', click: () => hostWindow?.show() },
    { label: 'Quit', click: () => app.quit() },
  ]));

  app.on('activate', () => {
    if (!hostWindow) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', () => {
  closing = true;
  mpv?.destroy();
  mpv = null;
  if (serverChild) {
    try { serverChild.kill(); } catch { /* ignore */ }
  }
});

import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, Tray, nativeImage } from 'electron';
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import iconIco from '../../resources/icon.ico?asset';
import iconPng from '../../resources/icon.png?asset';

const DEFAULT_SERVER_URL = 'http://127.0.0.1:18470';
const LOAD_RETRIES = 20;

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let serverChild: ReturnType<typeof spawn> | null = null;
let serverUrl = DEFAULT_SERVER_URL;

const isDev = !app.isPackaged;
if (isDev) app.commandLine.appendSwitch('remote-debugging-port', '9222');
if (process.platform === 'win32') app.setAppUserModelId('com.kage.app');
const appIcon = process.platform === 'win32' ? iconIco : iconPng;
const preloadPath = path.join(__dirname, '../preload/index.js');

const normalizeUrl = (raw: string) => raw.trim().replace(/\/+$/, '');

const readUrlFile = (file: string) => {
  try {
    if (!fs.existsSync(file)) return null;
    const text = normalizeUrl(fs.readFileSync(file, 'utf8'));
    return text || null;
  } catch {
    return null;
  }
};

const resolveServerUrl = () => {
  const fromEnv = process.env.MEDIA_NINJA_URL?.trim();
  if (fromEnv) return normalizeUrl(fromEnv);
  if (app.isPackaged) {
    const nextToExe = readUrlFile(path.join(path.dirname(app.getPath('exe')), 'server.url'));
    if (nextToExe) return nextToExe;
  }
  return DEFAULT_SERVER_URL;
};

const isLoopback = (url: string) => {
  try {
    const { hostname } = new URL(url);
    return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1';
  } catch {
    return true;
  }
};

const appUrl = () => {
  if (isDev && !process.env.MEDIA_NINJA_URL) {
    return process.env.ELECTRON_RENDERER_URL || 'http://127.0.0.1:5174';
  }
  return serverUrl;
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

const createWindow = () => {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    show: false,
    backgroundColor: '#0B0B0D',
    frame: false,
    icon: appIcon,
    title: 'Media Ninja',
    autoHideMenuBar: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });
  loadAppUrl(mainWindow, appUrl());
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
};

const serverStartIfNeeded = async () => {
  if (!isLoopback(serverUrl)) return;
  try {
    const res = await fetch(`${serverUrl}/api/health`);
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
  serverUrl = resolveServerUrl();
  console.log(`Media Ninja server ${serverUrl}`);

  ipcMain.handle('window-minimize', () => { mainWindow?.minimize(); });
  ipcMain.handle('window-maximize', () => {
    if (!mainWindow) return;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });
  ipcMain.handle('window-close', () => { mainWindow?.close(); });

  ipcMain.handle('pick-folder', async () => {
    const result = mainWindow
      ? await dialog.showOpenDialog(mainWindow, { properties: ['openDirectory'] })
      : await dialog.showOpenDialog({ properties: ['openDirectory'] });
    if (result.canceled || !result.filePaths[0]) return null;
    return result.filePaths[0];
  });

  await serverStartIfNeeded();
  createWindow();
  clipboardWatch();

  tray = new Tray(nativeImage.createFromPath(iconPng));
  tray.setToolTip('Media Ninja');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Show', click: () => mainWindow?.show() },
    { label: 'Quit', click: () => app.quit() },
  ]));

  app.on('activate', () => {
    if (!mainWindow) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

const HOST_FILE = /https?:\/\/(?:www\.)?(?:rapidgator\.net|rg\.to)\/file\/[a-zA-Z0-9]+/gi;

const hostUrlsFromClipboard = (text: string): string[] => {
  const found = [...text.matchAll(HOST_FILE)].map((match) => match[0].replace(/[.,;:!?)]+$/, ''));
  return [...new Set(found)];
};

const clipboardWatch = () => {
  let lastText = '';
  setInterval(() => {
    const text = clipboard.readText();
    if (text === lastText) return;
    lastText = text;
    const urls = hostUrlsFromClipboard(text);
    if (!urls.length || !mainWindow || mainWindow.isDestroyed()) return;
    mainWindow.webContents.send('clipboard-urls', urls);
  }, 1000);
};

app.on('before-quit', () => {
  if (serverChild) {
    try { serverChild.kill(); } catch { /* ignore */ }
  }
});

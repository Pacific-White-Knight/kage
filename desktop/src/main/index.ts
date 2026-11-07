import { app, BrowserWindow, dialog, ipcMain, Menu, Tray, nativeImage } from 'electron';
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import iconIco from '../../resources/icon.ico?asset';
import iconPng from '../../resources/icon.png?asset';

const SERVER_URL_PROD = 'http://127.0.0.1:3840';
const HEALTH = 'http://127.0.0.1:3840/api/health';
const LOAD_RETRIES = 20;

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let serverChild: ReturnType<typeof spawn> | null = null;

const isDev = !app.isPackaged;
if (isDev) app.commandLine.appendSwitch('remote-debugging-port', '9222');
if (process.platform === 'win32') app.setAppUserModelId('com.kage.app');
const appIcon = process.platform === 'win32' ? iconIco : iconPng;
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

app.on('before-quit', () => {
  if (serverChild) {
    try { serverChild.kill(); } catch { /* ignore */ }
  }
});

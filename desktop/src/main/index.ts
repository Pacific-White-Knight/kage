import { app, BrowserWindow, dialog, ipcMain, Menu, Tray, nativeImage } from 'electron';
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';

const SERVER_URL_DEV = 'http://127.0.0.1:5173';
const SERVER_URL_PROD = 'http://127.0.0.1:3840';
const HEALTH = 'http://127.0.0.1:3840/api/health';

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let serverChild: ReturnType<typeof spawn> | null = null;

const isDev = !app.isPackaged;

const preloadPath = path.join(__dirname, '../preload/index.js');

const createWindow = () => {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    backgroundColor: '#07080b',
    title: 'Media Ninja',
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  const url = isDev ? SERVER_URL_DEV : SERVER_URL_PROD;
  void mainWindow.loadURL(url);
  mainWindow.on('closed', () => { mainWindow = null; });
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

const mpvPlay = (filePath: string) => {
  const child = spawn('mpv', [
    '--vo=gpu-next',
    '--gpu-api=d3d11',
    '--target-colorspace-hint=yes',
    '--force-window=yes',
    filePath,
  ], {
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  });
  child.unref();
};

app.whenReady().then(async () => {
  ipcMain.handle('pick-folder', async () => {
    const result = await dialog.showOpenDialog({ properties: ['openDirectory'] });
    if (result.canceled || !result.filePaths[0]) return null;
    return result.filePaths[0];
  });
  ipcMain.handle('play-mpv', async (_event, filePath: string) => {
    mpvPlay(filePath);
  });

  await serverStartIfNeeded();
  createWindow();

  const icon = nativeImage.createEmpty();
  tray = new Tray(icon);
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

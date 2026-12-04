// Updates for the installed app, from the server it shows: /api/updates/apps lists the newest
// release's apps and /api/updates/apps/desktop/download hands out the installer (the server keeps a
// copy from the GitHub release; server/src/updates). PCs that reach the server over the LAN or
// Tailscale never need GitHub.
//
// A newer version downloads in the background (checked against the release's SHA-256), then the
// app asks to restart when you're not watching anything; the tray offers it too. Installing runs
// the NSIS installer silently (--updated /S --force-run, as electron-updater does): it replaces
// the app and starts it again. Development runs (not packaged) never update.
const { app, dialog } = require('electron');
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');

const FIRST_CHECK_MS = 60 * 1000;
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;
const ASK_EVERY_MS = 60 * 1000;

/** Whether version `a` is newer than `b`, part by part ("0.1.12" > "0.1.9"). */
const versionNewer = (a, b) => {
  const parts = (v) => { const m = /^v?(\d+(?:\.\d+)*)/.exec(String(v || '').trim()); return m ? m[1].split('.').map(Number) : null; };
  const x = parts(a);
  const y = parts(b);
  if (!x || !y) return false;
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d > 0;
  }
  return false;
};

/**
 * `serverUrl()`: the server being shown (null on the connect page). `canAsk()`: whether a dialog
 * now would interrupt nothing (not playing, window in front). `onChange()`: the tray menu redraws.
 */
const updaterCreate = ({ serverUrl, canAsk, parent, log, onChange }) => {
  /** 'idle' | 'downloading' | 'ready' */
  let state = 'idle';
  let version = null;
  let file = null;
  let asked = false;
  let checking = false;
  const timers = [];

  const check = async () => {
    const server = serverUrl();
    if (!app.isPackaged || !server || checking || state !== 'idle') return;
    checking = true;
    try {
      const res = await fetch(`${server}/api/updates/apps`, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) return;
      const entry = ((await res.json()).apps || []).find((a) => a.app === 'desktop');
      if (!entry || !versionNewer(entry.version, app.getVersion())) return;
      state = 'downloading';
      log('update: downloading Kage', entry.version, 'from', server);
      const dest = path.join(app.getPath('temp'), `Kage-Setup-${String(entry.version).replace(/[^\w.-]+/g, '_')}.exe`);
      const got = await fetch(`${server}${entry.url}`, { signal: AbortSignal.timeout(30 * 60_000) });
      if (!got.ok || !got.body) throw new Error(`the server answered ${got.status}`);
      const hash = crypto.createHash('sha256');
      const body = Readable.fromWeb(got.body);
      body.on('data', (chunk) => hash.update(chunk));
      await pipeline(body, fs.createWriteStream(dest));
      const sha = hash.digest('hex');
      if (entry.sha256 && sha !== entry.sha256) {
        fs.rmSync(dest, { force: true });
        throw new Error('the download was damaged (checksum mismatch)');
      }
      version = entry.version;
      file = dest;
      state = 'ready';
      log('update: Kage', version, 'is ready to install');
      onChange();
    } catch (err) {
      if (state === 'downloading') state = 'idle';
      log('update: check failed:', err && err.message ? err.message : String(err));
    } finally {
      checking = false;
    }
  };

  const install = () => {
    if (state !== 'ready' || !file) return;
    log('update: installing Kage', version);
    try {
      spawn(file, ['--updated', '/S', '--force-run'], { detached: true, stdio: 'ignore' }).unref();
    } catch (err) {
      log('update: installer did not start:', err.message);
      return;
    }
    app.quit();
  };

  /** Once per run: asks when nothing is playing and the window is in front. */
  const maybeAsk = async () => {
    if (state !== 'ready' || asked || !canAsk()) return;
    asked = true;
    const { response } = await dialog.showMessageBox(parent(), {
      type: 'info',
      title: 'Kage update',
      message: `Kage ${version} is ready to install`,
      detail: 'Kage closes, updates and opens again. It takes a few seconds.',
      buttons: ['Restart now', 'Later'],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 0) install();
  };

  timers.push(setTimeout(() => { void check(); }, FIRST_CHECK_MS));
  timers.push(setInterval(() => { void check(); }, CHECK_EVERY_MS));
  timers.push(setInterval(() => { void maybeAsk(); }, ASK_EVERY_MS));

  return {
    /** The tray's item while an update waits (null: none). */
    trayItem: () => (state === 'ready' ? { label: `Restart to update (${version})`, click: install } : null),
    /** A new server (connect page): check it soon. */
    serverChanged: () => { timers.push(setTimeout(() => { void check(); }, FIRST_CHECK_MS)); },
    stop: () => timers.forEach((t) => clearTimeout(t)),
  };
};

module.exports = { updaterCreate, versionNewer };

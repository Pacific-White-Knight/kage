#!/usr/bin/env node
/**
 * Installs the newest APK from kageamp/dist/ on the phone connected over USB (adb install -r,
 * keeps the app's data). Usage: npm run install:phone [-- <adb serial>]
 * Approve the Play Protect prompt on the phone if it appears.
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dist = path.resolve(__dirname, '..', 'dist');
const apks = fs.existsSync(dist)
  ? fs.readdirSync(dist).filter((f) => /^kageamp-.*\.apk$/.test(f))
    .map((f) => ({ f, t: fs.statSync(path.join(dist, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t)
  : [];
if (!apks.length) {
  console.error('No kageamp-*.apk in kageamp/dist. Build one first (npm run build:apk or npm run release).');
  process.exit(1);
}
const apk = path.join(dist, apks[0].f);

const sdkDir = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT
  || (process.platform === 'win32' ? path.join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk') : path.join(os.homedir(), 'Android', 'Sdk'));
const adb = path.join(sdkDir, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb');
if (!fs.existsSync(adb)) {
  console.error(`adb not found at ${adb}. Set ANDROID_HOME.`);
  process.exit(1);
}

const serial = process.argv[2];
const target = serial ? ['-s', serial] : [];
const devices = execFileSync(adb, ['devices'], { encoding: 'utf8' })
  .split('\n').slice(1).map((l) => l.trim()).filter((l) => /\tdevice$/.test(l));
if (!devices.length) {
  console.error('No phone connected (adb devices is empty). Plug it in and allow USB debugging.');
  process.exit(1);
}
if (!serial && devices.length > 1) {
  console.error(`Several devices connected; pass a serial: npm run install:phone -- <serial>\n${devices.join('\n')}`);
  process.exit(1);
}

console.log(`Installing ${path.basename(apk)} …`);
try {
  execFileSync(adb, [...target, 'install', '-r', apk], { stdio: 'inherit' });
} catch {
  console.error('\nInstall failed. INSTALL_FAILED_UPDATE_INCOMPATIBLE means the installed app has another'
    + ' signing key: uninstall it first (loses downloads and sign-in), then run this again.');
  process.exit(1);
}

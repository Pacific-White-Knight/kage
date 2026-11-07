#!/usr/bin/env node
/**
 * Builds a standalone release APK (JS bundled in, no dev server needed) and copies it to
 * mobile/dist/. Usage: npm run build:apk [-- --clean]
 *
 * Windows notes:
 * - CMake 3.22's bundled ninja can't handle paths over 260 chars, which react-native-worklets
 *   hits. We pin a newer SDK CMake (ninja 1.12+, long-path aware) via cmake.dir.
 *   Install it once with: sdkmanager "cmake;3.31.6"
 * - The release build is signed with the debug keystore from the Expo template, which is fine
 *   for sideloading. A real upload key comes with the Play internal-testing track (phase 6).
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const CMAKE_VERSION = '3.31.6';
const root = path.resolve(__dirname, '..');
const androidDir = path.join(root, 'android');
const clean = process.argv.includes('--clean');

const sdkDir = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT
  || (process.platform === 'win32' ? path.join(process.env.LOCALAPPDATA || '', 'Android', 'Sdk') : path.join(os.homedir(), 'Android', 'Sdk'));
if (!fs.existsSync(sdkDir)) {
  console.error(`Android SDK not found at ${sdkDir}. Set ANDROID_HOME.`);
  process.exit(1);
}
const cmakeDir = path.join(sdkDir, 'cmake', CMAKE_VERSION);
if (!fs.existsSync(cmakeDir)) {
  console.error(`CMake ${CMAKE_VERSION} missing. Run: sdkmanager "cmake;${CMAKE_VERSION}"`);
  process.exit(1);
}

const run = (cmd, args, cwd) => execFileSync(cmd, args, {
  cwd,
  stdio: 'inherit',
  shell: process.platform === 'win32',
  env: { ...process.env, ANDROID_HOME: sdkDir, NODE_ENV: 'production' },
});

if (clean || !fs.existsSync(androidDir)) {
  run('npx', ['expo', 'prebuild', '--platform', 'android', '--clean', '--no-install'], root);
}

const forward = (p) => p.replace(/\\/g, '/');
fs.writeFileSync(
  path.join(androidDir, 'local.properties'),
  `sdk.dir=${forward(sdkDir)}\ncmake.dir=${forward(cmakeDir)}\n`,
);

const gradlew = path.join(androidDir, process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');
run(gradlew, ['assembleRelease', '--console=plain'], androidDir);

const version = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8')).expo.version;
const apk = path.join(androidDir, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');
const outDir = path.join(root, 'dist');
fs.mkdirSync(outDir, { recursive: true });
const dest = path.join(outDir, `media-ninja-music-${version}.apk`);
fs.copyFileSync(apk, dest);
console.log(`\nAPK: ${dest} (${(fs.statSync(dest).size / 1024 / 1024).toFixed(1)} MB)`);

#!/usr/bin/env node
/**
 * Builds a standalone release APK (JS bundled in, no dev server needed) and copies it to
 * kage-mobile/dist/. Usage: npm run build:apk [-- --clean] [-- --aab]
 *   --clean  regenerate android/ (after app.json, plugin or native dependency changes)
 *   --aab    also build the Play Store bundle (dist/kage-<version>.aab)
 * Bump app.json's version by hand for now (no release script yet); the versionCode is stamped below.
 *
 * Windows notes:
 * - CMake 3.22's bundled ninja can't handle paths over 260 chars, which react-native-worklets
 *   hits. We pin a newer SDK CMake (ninja 1.12+, long-path aware) via cmake.dir.
 *   Install it once with: sdkmanager "cmake;3.31.6"
 * - Signing: plugins/with-release-signing.js signs with the Kage Android key (shared by every Kage
 *   Android app) from ~/.kage-android/signing.properties (or KAGE_ANDROID_SIGNING); without it,
 *   the debug key. The
 *   certificate is printed at the end so a debug-signed build can't slip out unnoticed.
 * - CPU types: native code is compiled for 64-bit ARM (every current phone and tablet) and x86_64
 *   (the emulator) unless KAGE_ANDROID_ABIS says otherwise (GitHub's release builds: arm64-v8a
 *   only). The template's default of four types doubles the native build time.
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const CMAKE_VERSION = '3.31.6';
const root = path.resolve(__dirname, '..');
const androidDir = path.join(root, 'android');
const clean = process.argv.includes('--clean');
const aab = process.argv.includes('--aab');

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

// android/ made before the signing plugin's current version (the old ~/.kageamp key path) would
// quietly sign with the debug key: regenerate it.
const gradleFile = path.join(androidDir, 'app', 'build.gradle');
const staleSigning = fs.existsSync(gradleFile) && !fs.readFileSync(gradleFile, 'utf8').includes('kage-android-release-signing');
if (staleSigning) console.log('android/ has an older signing setup: regenerating it.');
// android/ made for another package id (app.json's android.package changed, as in the rename to Kage):
// building it would keep the old id, so regenerate it.
const appPackage = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8')).expo.android.package;
const stalePackage = fs.existsSync(gradleFile) && !fs.readFileSync(gradleFile, 'utf8').includes(`applicationId '${appPackage}'`);
if (stalePackage) console.log(`android/ was made for another package id (now ${appPackage}): regenerating it.`);

if (clean || staleSigning || stalePackage || !fs.existsSync(androidDir)) {
  run('npx', ['expo', 'prebuild', '--platform', 'android', '--clean', '--no-install'], root);
}

// The versionCode is minutes since 1970, as the release workflow stamps it into app.json before it
// builds: every build, local or released, is newer than the ones before. Android won't install an
// older one over a newer one, and the in-app update (src/lib/app-update.ts) offers only newer ones.
// A local build (app.json still has its small hand-set number) gets the current minute.
const appCode = Number(JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8')).expo.android.versionCode) || 1;
// KAGE_VERSION_CODE sets it outright (to try the in-app update with a build that counts as old).
const versionCode = Number(process.env.KAGE_VERSION_CODE) || (appCode > 10_000_000 ? appCode : Math.floor(Date.now() / 60_000));
fs.writeFileSync(gradleFile, fs.readFileSync(gradleFile, 'utf8').replace(/versionCode \d+/, `versionCode ${versionCode}`));
console.log(`versionCode ${versionCode}`);

const forward = (p) => p.replace(/\\/g, '/');
fs.writeFileSync(
  path.join(androidDir, 'local.properties'),
  `sdk.dir=${forward(sdkDir)}\ncmake.dir=${forward(cmakeDir)}\n`,
);

const gradlew = path.join(androidDir, process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');
const abis = process.env.KAGE_ANDROID_ABIS || 'arm64-v8a,x86_64';
run(gradlew, [
  ...(aab ? ['assembleRelease', 'bundleRelease'] : ['assembleRelease']),
  `-PreactNativeArchitectures=${abis}`,
  '--console=plain',
], androidDir);

const version = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8')).expo.version;
const apk = path.join(androidDir, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');
const outDir = path.join(root, 'dist');
fs.mkdirSync(outDir, { recursive: true });
const dest = path.join(outDir, `kage-${version}.apk`);
fs.copyFileSync(apk, dest);
console.log(`\nAPK: ${dest} (${(fs.statSync(dest).size / 1024 / 1024).toFixed(1)} MB)`);
if (aab) {
  const bundle = path.join(androidDir, 'app', 'build', 'outputs', 'bundle', 'release', 'app-release.aab');
  const aabDest = path.join(outDir, `kage-${version}.aab`);
  fs.copyFileSync(bundle, aabDest);
  console.log(`AAB: ${aabDest} (${(fs.statSync(aabDest).size / 1024 / 1024).toFixed(1)} MB)`);
}

// Which key signed it (apksigner from the newest build-tools).
const toolsDir = path.join(sdkDir, 'build-tools');
const newest = fs.existsSync(toolsDir)
  ? fs.readdirSync(toolsDir).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).pop()
  : null;
const apksigner = newest && path.join(toolsDir, newest, process.platform === 'win32' ? 'apksigner.bat' : 'apksigner');
if (apksigner && fs.existsSync(apksigner)) {
  const out = execFileSync(apksigner, ['verify', '--print-certs', dest], { encoding: 'utf8', shell: process.platform === 'win32' });
  const dn = /certificate DN: (.*)/.exec(out)?.[1] ?? '?';
  const sha = /certificate SHA-256 digest: (.*)/.exec(out)?.[1] ?? '?';
  console.log(`Signed by: ${dn}\nSHA-256:   ${sha}`);
  if (/Android Debug/i.test(dn)) console.warn('WARNING: signed with the DEBUG key (no ~/.kage-android/signing.properties). Fine for testing, not for release.');
}

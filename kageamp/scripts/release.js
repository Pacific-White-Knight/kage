#!/usr/bin/env node
/**
 * Versioned release: bumps app.json (version + android.versionCode, which must grow for every
 * install over an older build and every Play upload), then builds a clean, release-signed APK
 * and Play bundle into kageamp/dist/.
 *
 *   npm run release              # patch: 1.0.0 → 1.0.1
 *   npm run release -- minor     # 1.0.1 → 1.1.0
 *   npm run release -- major     # 1.1.0 → 2.0.0
 *   npm run release -- 1.4.0     # exact version
 *   npm run release -- --same    # rebuild the current version (no bump)
 *
 * Refuses to run without the release key (~/.kage-android/signing.properties or KAGE_ANDROID_SIGNING):
 * a release signed with the debug key couldn't be updated later.
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.resolve(__dirname, '..');
const appJsonPath = path.join(root, 'app.json');
const args = process.argv.slice(2);
const same = args.includes('--same');
const level = args.find((a) => !a.startsWith('--')) || 'patch';

const signing = process.env.KAGE_ANDROID_SIGNING || path.join(os.homedir(), '.kage-android', 'signing.properties');
if (!fs.existsSync(signing)) {
  console.error(`No release key settings at ${signing}. See kageamp/README.md, "Releases".`);
  process.exit(1);
}

const bump = (version, how) => {
  if (/^\d+\.\d+\.\d+$/.test(how)) return how;
  const [major, minor, patch] = version.split('.').map(Number);
  if (how === 'major') return `${major + 1}.0.0`;
  if (how === 'minor') return `${major}.${minor + 1}.0`;
  if (how === 'patch') return `${major}.${minor}.${patch + 1}`;
  console.error(`Unknown bump "${how}" (use patch, minor, major or x.y.z)`);
  process.exit(1);
  return version;
};

const appJson = JSON.parse(fs.readFileSync(appJsonPath, 'utf8'));
const before = { version: appJson.expo.version, code: appJson.expo.android.versionCode || 1 };
if (!same) {
  appJson.expo.version = bump(before.version, level);
  // Minutes since 1970, like the GitHub release builds (.github/workflows/release.yml), so a local
  // release still installs over a CI build and the other way round.
  appJson.expo.android.versionCode = Math.max(before.code + 1, Math.floor(Date.now() / 60_000));
  fs.writeFileSync(appJsonPath, `${JSON.stringify(appJson, null, 2)}\n`);
}
console.log(`KageAmp ${appJson.expo.version} (versionCode ${appJson.expo.android.versionCode})${same ? ' — rebuild' : ` — was ${before.version} (${before.code})`}`);

// app.json feeds the generated android/ project, so a release always regenerates it.
execFileSync(process.execPath, [path.join(__dirname, 'build-apk.js'), '--clean', '--aab'], { cwd: root, stdio: 'inherit' });

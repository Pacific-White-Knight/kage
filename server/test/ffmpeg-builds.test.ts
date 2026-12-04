import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import {
  FFMPEG_BUILD_VERSION,
  ffmpegBinaryNames,
  ffmpegBuildDir,
  ffmpegBuildFor,
  ffmpegBuildUrl,
  ffmpegBuildsRoot,
  ffmpegIsFull,
} from '../src/ffmpeg/ffmpeg-builds.ts';

const SUPPORTED = [
  ['win32', 'x64', /_portable_win64-clang-gpl\.zip$/],
  ['win32', 'arm64', /_portable_winarm64-clang-gpl\.zip$/],
  ['darwin', 'arm64', /_portable_macarm64-gpl\.tar\.xz$/],
  ['darwin', 'x64', /_portable_mac64-gpl\.tar\.xz$/],
  ['linux', 'x64', /_portable_linux64-gpl\.tar\.xz$/],
  ['linux', 'arm64', /_portable_linuxarm64-gpl\.tar\.xz$/],
] as const;

test('every OS Kage runs on has a pinned build, with a checksum and size', () => {
  for (const [platform, arch, file] of SUPPORTED) {
    const build = ffmpegBuildFor(platform, arch);
    assert.ok(build, `${platform}-${arch}`);
    assert.match(build.file, file);
    assert.ok(build.file.includes(`_${FFMPEG_BUILD_VERSION}_`), 'asset of the pinned version');
    assert.match(build.sha256, /^[0-9a-f]{64}$/);
    assert.ok(build.size > 10_000_000, 'a whole ffmpeg, not a stub');
  }
});

test('no build where Jellyfin makes none', () => {
  assert.equal(ffmpegBuildFor('freebsd', 'x64'), null);
  assert.equal(ffmpegBuildFor('linux', 'ia32'), null);
});

test('download URL is the pinned GitHub release', () => {
  const build = ffmpegBuildFor('darwin', 'arm64')!;
  assert.equal(ffmpegBuildUrl(build),
    `https://github.com/jellyfin/jellyfin-ffmpeg/releases/download/v${FFMPEG_BUILD_VERSION}/${build.file}`);
});

test('installs under the data folder, one folder per version', () => {
  const data = path.join('data', 'Kage');
  assert.equal(ffmpegBuildsRoot(data), path.join(data, 'ffmpeg'));
  assert.equal(ffmpegBuildDir(data), path.join(data, 'ffmpeg', FFMPEG_BUILD_VERSION));
  assert.equal(ffmpegBuildDir(data, '7.0'), path.join(data, 'ffmpeg', '7.0'));
});

test('binary names have .exe on Windows only', () => {
  assert.deepEqual(ffmpegBinaryNames('win32'), { ffmpeg: 'ffmpeg.exe', ffprobe: 'ffprobe.exe' });
  assert.deepEqual(ffmpegBinaryNames('darwin'), { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' });
  assert.deepEqual(ffmpegBinaryNames('linux'), { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' });
});

test('full means chromaprint and tonemap both', () => {
  assert.equal(ffmpegIsFull({ chromaprint: true, tonemap: true }), true);
  assert.equal(ffmpegIsFull({ chromaprint: false, tonemap: true }), false);
  assert.equal(ffmpegIsFull({ chromaprint: true, tonemap: false }), false);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  appDataRoot,
  commandLookup,
  driveKeyOf,
  examplePath,
  gpuDecode,
  hardwareEncoders,
  openCommand,
  platformKind,
  recordingsDirDefault,
  sevenZipCandidates,
  SOFTWARE_ENCODER,
  toolDirs,
  trashName,
} from '../src/platform/os.ts';

test('platformKind maps Node platforms', () => {
  assert.equal(platformKind('win32'), 'windows');
  assert.equal(platformKind('darwin'), 'mac');
  assert.equal(platformKind('linux'), 'linux');
  assert.equal(platformKind('freebsd'), 'linux');
});

test('appDataRoot follows each OS', () => {
  assert.equal(appDataRoot('windows', { APPDATA: 'C:\\Users\\a\\AppData\\Roaming' }, 'C:\\Users\\a'), 'C:\\Users\\a\\AppData\\Roaming');
  assert.match(appDataRoot('mac', {}, '/Users/a'), /^[\\/]Users[\\/]a[\\/]Library[\\/]Application Support$/);
  assert.equal(appDataRoot('linux', { XDG_DATA_HOME: '/data/xdg' }, '/home/a'), '/data/xdg');
  assert.match(appDataRoot('linux', {}, '/home/a'), /^[\\/]home[\\/]a[\\/]\.local[\\/]share$/);
});

test('recordingsDirDefault: top of the drive on Windows, of the external disk elsewhere', () => {
  assert.equal(recordingsDirDefault('D:\\Kage\\server\\dist\\livetv', 'windows'), 'D:\\Kage Recordings');
  assert.equal(recordingsDirDefault('/Volumes/Media/Kage/server/dist', 'mac', '/Users/a'), '/Volumes/Media/Kage Recordings');
  assert.equal(recordingsDirDefault('/Applications/Kage Server.app/Contents/server/dist', 'mac', '/Users/a'), '/Users/a/Kage Recordings');
  assert.equal(recordingsDirDefault('/media/a/disk/kage/dist', 'linux', '/home/a'), '/media/a/disk/Kage Recordings');
});

test('the trash and examples use each OS\'s words', () => {
  assert.equal(trashName('windows'), 'Recycle Bin');
  assert.equal(trashName('mac'), 'Trash');
  assert.equal(examplePath('Recordings', 'windows'), 'D:\\Recordings');
  assert.equal(examplePath('Recordings', 'mac'), '/Volumes/Media/Recordings');
});

test('openCommand opens files with the OS\'s own opener', () => {
  assert.deepEqual(openCommand('C:\\a.mkv', 'windows'), ['cmd.exe', ['/c', 'start', '', 'C:\\a.mkv']]);
  assert.deepEqual(openCommand('/a.mkv', 'mac'), ['open', ['/a.mkv']]);
  assert.deepEqual(openCommand('/a.mkv', 'linux'), ['xdg-open', ['/a.mkv']]);
});

test('driveKeyOf on Windows: drive letters and shares, a share of this PC counts as its drive', () => {
  assert.equal(driveKeyOf('z:\\movies\\a.mkv', 'windows'), 'Z:');
  assert.equal(driveKeyOf('\\\\NAS\\Media\\a.mkv', 'windows'), '\\\\nas\\media');
  assert.equal(driveKeyOf('\\\\localhost\\Y\\a.mkv', 'windows'), 'Y:');
  assert.equal(driveKeyOf('\\\\localhost\\d$\\a.mkv', 'windows'), 'D:');
});

test('driveKeyOf on a Mac: the device each folder is on, read once per folder', () => {
  const devices: Record<string, number> = { '/Volumes/A/movies': 11, '/Volumes/B/tv': 12 };
  let stats = 0;
  const stat = (dir: string) => {
    stats += 1;
    if (!(dir in devices)) throw new Error('ENOENT');
    return devices[dir];
  };
  assert.equal(driveKeyOf('/Volumes/A/movies/a.mkv', 'mac', stat), 'dev:11');
  assert.equal(driveKeyOf('/Volumes/A/movies/b.mkv', 'mac', stat), 'dev:11');
  assert.equal(driveKeyOf('/Volumes/B/tv/c.mkv', 'mac', stat), 'dev:12');
  assert.equal(stats, 2);
  // Unreadable (an offline share): the shared fallback, and not remembered.
  assert.equal(driveKeyOf('/Volumes/Gone/x/d.mkv', 'mac', stat), '/');
  assert.equal(driveKeyOf('/Volumes/Gone/x/d.mkv', 'mac', stat), '/');
  assert.equal(stats, 4);
});

test('video hardware: D3D11 on Windows, VideoToolbox on a Mac', () => {
  assert.deepEqual(gpuDecode('windows'), { hwaccel: 'd3d11va', framesFormat: 'd3d11' });
  assert.deepEqual(gpuDecode('mac'), { hwaccel: 'videotoolbox', framesFormat: 'videotoolbox_vld' });
  assert.equal(gpuDecode('linux').framesFormat, null);
  assert.deepEqual(hardwareEncoders('windows').map((e) => e.name), ['h264_nvenc', 'h264_amf']);
  assert.deepEqual(hardwareEncoders('mac').map((e) => e.name), ['h264_videotoolbox']);
  // Unchanged on Windows: NVENC holds quality with -cq, AMF with its own default, x264 with -crf.
  assert.deepEqual(hardwareEncoders('windows')[0].quality, ['-cq', '23', '-b:v', '0']);
  assert.deepEqual(hardwareEncoders('windows')[1].quality, []);
  assert.deepEqual(SOFTWARE_ENCODER.quality, ['-crf', '23']);
});

test('helper programs: Homebrew folders on a Mac, 7-Zip\'s own 7zz first', () => {
  assert.equal(commandLookup('windows'), 'where');
  assert.equal(commandLookup('mac'), 'which');
  assert.deepEqual(toolDirs('windows'), []);
  assert.deepEqual(toolDirs('mac'), ['/opt/homebrew/bin', '/usr/local/bin']);
  assert.deepEqual(sevenZipCandidates('windows'), ['7z', '7za', 'C:\\Program Files\\7-Zip\\7z.exe', 'C:\\Program Files (x86)\\7-Zip\\7z.exe']);
  const mac = sevenZipCandidates('mac');
  assert.equal(mac[0], '7zz');
  assert.ok(mac.includes('/opt/homebrew/bin/7zz'));
});

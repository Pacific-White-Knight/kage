// Runs the server's Mac code (server/src/platform) for real, on the Mac runner (.github/workflows/mac-check.yml),
// against the built server (server/dist). This repo's workflow logs are public: it prints no names, no paths in
// the home folder, nothing from the keychain.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const dist = path.resolve(__dirname, '../../server/dist/platform');
const platform = require(path.join(dist, 'os'));
const { trashSend } = require(path.join(dist, 'trash'));
const keepAwake = require(path.join(dist, 'keep-awake'));
const { folderPlaces } = require(path.join(dist, 'places'));
const fetchMod = require(path.resolve(dist, '../ffmpeg/ffmpeg-fetch'));
const builds = require(path.resolve(dist, '../ffmpeg/ffmpeg-builds'));

const home = os.homedir();
const tidy = (text) => String(text).split(home).join('~');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let failed = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${tidy(detail)})` : ''}`);
  if (!ok) failed += 1;
};
const note = (name, detail) => console.log(`NOTE  ${name}: ${tidy(detail)}`);

/** The same search the server does (ffmpeg.service binaryFind): the PATH, then Homebrew's folders. */
const toolFind = (name) => {
  const found = spawnSync(platform.commandLookup(), [name], { encoding: 'utf8' });
  if (found.status === 0 && found.stdout.trim()) return found.stdout.trim().split('\n')[0];
  return platform.toolDirs().map((dir) => path.join(dir, name)).find((full) => fs.existsSync(full)) ?? null;
};

const ffmpegRun = (ffmpeg, args) => spawnSync(ffmpeg, args, { maxBuffer: 64 * 1024 * 1024 });

const caffeinateAssertions = () => (execFileSync('pmset', ['-g', 'assertions'], { encoding: 'utf8' }).match(/\(caffeinate\)/g) || []).length;

const main = async () => {
  check('platform is mac', platform.platformKind() === 'mac');
  check('data folder in Application Support', platform.appDataRoot().endsWith('/Library/Application Support'), platform.appDataRoot());
  check('drive key is the disk\'s device', /^dev:\d+$/.test(platform.driveKeyOf(path.join(os.tmpdir(), 'x.mkv'))), platform.driveKeyOf(path.join(os.tmpdir(), 'x.mkv')));

  // Trash: a small file of our own, made for this.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kage-check-'));
  const file = path.join(dir, 'kage-trash-check.txt');
  fs.writeFileSync(file, 'Kage Server: Trash check from the Mac CI job. Safe to delete.\n');
  const [moved] = await trashSend([file]);
  check('moves a file to the Trash', moved.ok && !fs.existsSync(file), moved.error || '');
  const [gone] = await trashSend([path.join(dir, 'not-there.txt')]);
  check('reports a file it can\'t move', !gone.ok && Boolean(gone.error), gone.error || '');

  // Keep awake: caffeinate's assertion comes and goes.
  const before = caffeinateAssertions();
  keepAwake.keepAwakeSet(true);
  await sleep(1500);
  check('keep awake holds a sleep assertion', keepAwake.keepAwakeHeld() && caffeinateAssertions() > before);
  keepAwake.keepAwakeSet(false);
  await sleep(1500);
  check('keep awake lets go', !keepAwake.keepAwakeHeld() && caffeinateAssertions() === before);

  const places = await folderPlaces();
  check('folder browser lists Home and Computer', places.some((p) => p.name === 'Home') && places.some((p) => p.path === '/'), `${places.length} places`);

  const sevenZip = platform.sevenZipCandidates().find((bin) => spawnSync(bin, ['-h'], { stdio: 'ignore' }).status === 0);
  note('7-Zip', sevenZip ? path.basename(sevenZip) : 'not installed (brew install sevenzip): file-host downloads can\'t be extracted');

  // ffmpeg: Kage's own, downloaded and installed the way the server does it (ffmpeg-fetch), into a
  // throwaway data folder. The rest of the checks run with it.
  const system = toolFind('ffmpeg');
  note('ffmpeg on this Mac', system ? 'yes' : 'no');
  const data = path.join(dir, 'data');
  let lastPhase = '';
  let ffmpeg = null;
  try {
    const started = Date.now();
    const installed = await fetchMod.ffmpegFetch(data, (phase) => {
      if (phase !== lastPhase) note('getting ffmpeg', phase);
      lastPhase = phase;
    });
    ffmpeg = installed.ffmpeg;
    check('downloads and installs Kage\'s own ffmpeg', fs.existsSync(installed.ffmpeg) && fs.existsSync(installed.ffprobe),
      `${builds.FFMPEG_BUILD_VERSION} in ${((Date.now() - started) / 1000).toFixed(0)} s`);
  } catch (err) {
    check('downloads and installs Kage\'s own ffmpeg', false, err instanceof Error ? err.message : String(err));
    return;
  }
  const found = fetchMod.ffmpegManagedFind(data);
  check('finds the installed copy', Boolean(found && found.current && found.ffmpeg === ffmpeg));
  if (!found) return;
  const version = ffmpegRun(ffmpeg, ['-hide_banner', '-version']).stdout.toString().split('\n')[0];
  note('ffmpeg', version);
  const muxers = ffmpegRun(ffmpeg, ['-hide_banner', '-muxers']).stdout.toString();
  const filters = ffmpegRun(ffmpeg, ['-hide_banner', '-filters']).stdout.toString();
  const chromaprint = /chromaprint/.test(muxers);
  const tonemap = /\bzscale\b/.test(filters) && /\btonemap\b/.test(filters);
  check('it\'s full: chromaprint and HDR tone mapping', builds.ffmpegIsFull({ chromaprint, tonemap }), `chromaprint ${chromaprint}, tonemap ${tonemap}`);
  const probe = ffmpegRun(found.ffprobe, ['-hide_banner', '-version']);
  check('its ffprobe runs', probe.status === 0);

  // Encoding: the server's encoder list, the same probe transcode.service runs, then a real clip.
  const encoder = platform.hardwareEncoders()[0];
  const sample = path.join(dir, 'sample.mp4');
  const encode = ffmpegRun(ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=24:duration=3',
    '-c:v', encoder.name, ...encoder.args, ...encoder.quality, '-pix_fmt', 'yuv420p', sample,
  ]);
  check(`${encoder.name} encodes`, encode.status === 0 && fs.existsSync(sample), encode.stderr.toString().trim().slice(0, 300));
  const sample10 = path.join(dir, 'sample-10bit.mp4');
  const encode10 = ffmpegRun(ffmpeg, [
    '-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=24:duration=3',
    '-c:v', 'hevc_videotoolbox', '-profile:v', 'main10', '-pix_fmt', 'p010le', '-tag:v', 'hvc1', sample10,
  ]);
  if (encode10.status !== 0) note('10-bit HEVC sample', `couldn't make one: ${encode10.stderr.toString().trim().slice(0, 200)}`);

  // Decoding for detection: the GPU path exactly as ffmpeg.service frameThumbs / blackIntervals build it.
  const gpu = platform.gpuDecode();
  const thumbs = (input, format, onGpu) => ffmpegRun(ffmpeg, [
    '-hide_banner', '-nostats', '-loglevel', 'error', '-threads', '1', '-hwaccel', gpu.hwaccel,
    ...(onGpu ? ['-hwaccel_output_format', gpu.framesFormat] : []),
    '-i', input, '-an', '-dn', '-sn',
    '-vf', onGpu ? `fps=4,hwdownload,format=${format},scale=9:8:flags=area,format=gray` : 'fps=4,scale=9:8:flags=area,format=gray',
    '-f', 'rawvideo', 'pipe:1',
  ]);
  const inputs = [[sample, 'nv12', '8-bit H.264']];
  if (encode10.status === 0) inputs.push([sample10, 'p010le', '10-bit HEVC']);
  for (const [input, format, label] of inputs) {
    if (!fs.existsSync(input)) continue;
    const onGpu = thumbs(input, format, true);
    const onCpu = thumbs(input, format, false);
    const frames = onGpu.stdout.length / 72;
    check(`GPU frame thumbnails, ${label}`, onGpu.status === 0 && frames >= 11, `${frames} frames${onGpu.status ? `; ${onGpu.stderr.toString().trim().slice(0, 200)}` : ''}`);
    note(`same as the CPU path, ${label}`, onCpu.stdout.length === onGpu.stdout.length
      ? (Buffer.compare(onCpu.stdout, onGpu.stdout) === 0 ? 'byte-identical' : 'same frame count, pixels differ slightly')
      : `CPU ${onCpu.stdout.length / 72} frames, GPU ${frames}`);
    const black = ffmpegRun(ffmpeg, [
      '-hide_banner', '-nostats', '-threads', '1', '-hwaccel', gpu.hwaccel, '-hwaccel_output_format', gpu.framesFormat,
      '-i', input, '-an', '-dn', '-sn', '-vf', `fps=4,hwdownload,format=${format},blackdetect=d=1:pix_th=0.10:pic_th=0.90`, '-f', 'null', '-',
    ]);
    check(`GPU black-frame scan, ${label}`, black.status === 0, black.status ? black.stderr.toString().trim().slice(-200) : '');
  }
  fs.rmSync(dir, { recursive: true, force: true });
};

main()
  .catch((err) => check('platform check ran', false, err && err.stack ? err.stack : String(err)))
  .finally(() => {
    keepAwake.keepAwakeSet(false);
    console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
    process.exitCode = failed ? 1 : 0;
  });

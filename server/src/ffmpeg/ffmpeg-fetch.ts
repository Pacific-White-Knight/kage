import { execFile } from 'child_process';
import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import {
  FFMPEG_BUILD_VERSION,
  ffmpegBinaryNames,
  ffmpegBuildDir,
  ffmpegBuildFor,
  ffmpegBuildUrl,
  ffmpegBuildsRoot,
} from './ffmpeg-builds';

/**
 * Downloads and installs Kage's own ffmpeg (ffmpeg-builds) into <data>/ffmpeg/<version>. Only Node
 * and the OS's own tar: FfmpegService runs it when the machine has no full ffmpeg, and
 * scripts/mac/platform-check.cjs runs it from dist on the Mac runner.
 */

export interface IManagedFfmpeg {
  ffmpeg: string;
  ffprobe: string;
  version: string;
  /** This Kage's pinned version (an older one still works while the new one downloads). */
  current: boolean;
}

export type FfmpegFetchPhase = 'download' | 'unpack' | 'check';

const binariesIn = (dir: string) => {
  const names = ffmpegBinaryNames();
  const ffmpeg = path.join(dir, names.ffmpeg);
  const ffprobe = path.join(dir, names.ffprobe);
  return fs.existsSync(ffmpeg) && fs.existsSync(ffprobe) ? { ffmpeg, ffprobe } : null;
};

/** The installed copy: this version's when it's there, else the newest older one, else null. */
export const ffmpegManagedFind = (dataDir: string): IManagedFfmpeg | null => {
  const current = binariesIn(ffmpegBuildDir(dataDir));
  if (current) return { ...current, version: FFMPEG_BUILD_VERSION, current: true };
  let versions: string[] = [];
  try {
    versions = fs.readdirSync(ffmpegBuildsRoot(dataDir), { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
      .map((entry) => entry.name)
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  } catch {
    return null;
  }
  for (const version of versions) {
    const found = binariesIn(ffmpegBuildDir(dataDir, version));
    if (found) return { ...found, version, current: false };
  }
  return null;
};

const run = (bin: string, args: string[], cwd?: string) => new Promise<string>((resolve, reject) => {
  execFile(bin, args, { cwd, windowsHide: true, timeout: 10 * 60_000, maxBuffer: 8 * 1024 * 1024 },
    (err, stdout, stderr) => (err ? reject(new Error(`${path.basename(bin)}: ${stderr?.trim() || err.message}`)) : resolve(`${stdout}\n${stderr}`)));
});

/** Windows 10+ ships bsdtar, which reads zip too; macOS's tar is bsdtar; Linux's reads .tar.xz. */
const tarBin = () => (process.platform === 'win32'
  ? path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
  : process.platform === 'darwin' ? '/usr/bin/tar' : 'tar');

/** The folder holding ffmpeg and ffprobe, wherever the archive put them. */
const binariesLocate = (dir: string, depth = 0): string | null => {
  if (binariesIn(dir)) return dir;
  if (depth >= 3) return null;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const found = binariesLocate(path.join(dir, entry.name), depth + 1);
    if (found) return found;
  }
  return null;
};

/** Antivirus on Windows opens freshly written programs to scan them, which blocks a rename for a moment. */
const renameRetry = async (from: string, to: string) => {
  for (let attempt = 1; ; attempt += 1) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (attempt >= 10 || (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES')) throw err;
      await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
    }
  }
};

const download = async (url: string, dest: string, sha256: string, size: number,
  progress: (phase: FfmpegFetchPhase, done: number, total: number) => void, signal?: AbortSignal) => {
  const res = await fetch(url, { redirect: 'follow', signal: signal ?? AbortSignal.timeout(30 * 60_000) });
  if (!res.ok || !res.body) throw new Error(`GitHub answered ${res.status} for ${path.basename(url)}`);
  const total = Number(res.headers.get('content-length')) || size;
  const hash = createHash('sha256');
  let done = 0;
  const body = Readable.fromWeb(res.body as import('stream/web').ReadableStream<Uint8Array>);
  body.on('data', (chunk: Buffer) => {
    hash.update(chunk);
    done += chunk.length;
    progress('download', done, total);
  });
  await pipeline(body, fs.createWriteStream(dest));
  if (hash.digest('hex') !== sha256) throw new Error('ffmpeg didn\'t download intact (checksum mismatch)');
};

/**
 * Downloads this machine's build, checks its SHA-256, unpacks it, checks that it runs, and moves
 * it into <data>/ffmpeg/<version>; older versions are removed (one still in use stays until the
 * next time). Throws with a message for people when there's no build for this OS or a step fails.
 */
export const ffmpegFetch = async (
  dataDir: string,
  progress: (phase: FfmpegFetchPhase, done: number, total: number) => void = () => undefined,
  signal?: AbortSignal,
): Promise<IManagedFfmpeg> => {
  const build = ffmpegBuildFor();
  if (!build) throw new Error(`Kage has no ready-made ffmpeg for ${process.platform} on ${process.arch}: install ffmpeg yourself`);
  const root = ffmpegBuildsRoot(dataDir);
  const final = ffmpegBuildDir(dataDir);
  const staging = path.join(root, `.staging-${process.pid}`);
  fs.rmSync(staging, { recursive: true, force: true });
  fs.mkdirSync(path.join(staging, 'unpacked'), { recursive: true });
  try {
    await download(ffmpegBuildUrl(build), path.join(staging, build.file), build.sha256, build.size, progress, signal);

    progress('unpack', 0, 1);
    await run(tarBin(), ['-xf', build.file, '-C', 'unpacked'], staging);
    const found = binariesLocate(path.join(staging, 'unpacked'));
    if (!found) throw new Error('The ffmpeg download has no ffmpeg and ffprobe in it');
    const bins = binariesIn(found)!;
    if (process.platform !== 'win32') {
      fs.chmodSync(bins.ffmpeg, 0o755);
      fs.chmodSync(bins.ffprobe, 0o755);
    }

    // Moved into place before it first runs: Windows keeps a program's folder busy for a moment
    // after it exits (and while antivirus looks at it), and refuses to rename it meanwhile.
    fs.rmSync(final, { recursive: true, force: true });
    await renameRetry(found, final);
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }

  progress('check', 0, 1);
  const installed = binariesIn(final);
  try {
    if (!installed) throw new Error('ffmpeg didn\'t install');
    const version = await run(installed.ffmpeg, ['-hide_banner', '-version']);
    if (!/ffmpeg version/i.test(version)) throw new Error('The downloaded ffmpeg didn\'t start');
    await run(installed.ffprobe, ['-hide_banner', '-version']);
  } catch (err) {
    try { fs.rmSync(final, { recursive: true, force: true }); } catch { /* removed next time */ }
    throw err;
  }

  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (entry.name === FFMPEG_BUILD_VERSION || !entry.isDirectory()) continue;
    // An older ffmpeg still running (Windows keeps its file locked) is removed next time.
    try { fs.rmSync(path.join(root, entry.name), { recursive: true, force: true }); } catch { /* next time */ }
  }
  return { ...installed!, version: FFMPEG_BUILD_VERSION, current: true };
};

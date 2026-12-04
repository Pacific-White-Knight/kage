import fs from 'fs';
import os from 'os';
import path from 'path';

/**
 * What differs between the operating systems the server runs on, as plain rules. No imports
 * from the app, so test/platform.test.ts can load it directly. The parts that run programs
 * (trash, autostart task, installer, folder picker, keep awake) are beside it in platform/.
 * Every rule takes the OS as its last argument, defaulting to this machine's.
 */

export type PlatformKind = 'windows' | 'mac' | 'linux';

export const platformKind = (platform: NodeJS.Platform = process.platform): PlatformKind => {
  if (platform === 'win32') return 'windows';
  if (platform === 'darwin') return 'mac';
  return 'linux';
};

/**
 * Where per-user app data lives; the data folder (Kage Server) goes inside it:
 * %APPDATA% on Windows, ~/Library/Application Support on a Mac, $XDG_DATA_HOME or ~/.local/share
 * on Linux. Docker sets KAGE_DATA instead.
 */
export const appDataRoot = (
  kind: PlatformKind = platformKind(),
  env: NodeJS.ProcessEnv = process.env,
  home: string = os.homedir(),
): string => {
  if (kind === 'windows') return env.APPDATA || path.join(home, 'AppData', 'Roaming');
  if (kind === 'mac') return path.join(home, 'Library', 'Application Support');
  return env.XDG_DATA_HOME || path.join(home, '.local', 'share');
};

/**
 * "Kage Recordings" on the drive the server runs from (`here`): at the top of it on Windows
 * (C:\, D:\); on a Mac or Linux the top of the system disk ("/") isn't writable, so it's the top of
 * the external disk the server is on (/Volumes/X, /mnt/x, /media/user/x), else the home folder.
 */
export const recordingsDirDefault = (here: string, kind: PlatformKind = platformKind(), home: string = os.homedir()): string => {
  if (kind === 'windows') return path.win32.join(path.win32.parse(here).root, 'Kage Recordings');
  const volume = /^(\/Volumes\/[^/]+|\/mnt\/[^/]+|\/media\/[^/]+\/[^/]+)(\/|$)/.exec(here)?.[1];
  return path.posix.join(volume ?? home, 'Kage Recordings');
};

/** A full path to a folder called `name`, written the way this OS writes them (for error messages). */
export const examplePath = (name: string, kind: PlatformKind = platformKind()): string => {
  if (kind === 'windows') return `D:\\${name}`;
  if (kind === 'mac') return `/Volumes/Media/${name}`;
  return `/mnt/media/${name}`;
};

/** What deleted files go to, in the words the OS uses. */
export const trashName = (kind: PlatformKind = platformKind()): string => (kind === 'windows' ? 'Recycle Bin' : 'Trash');

/** The program and arguments that open a file in its default app on this machine. */
export const openCommand = (target: string, kind: PlatformKind = platformKind()): [string, string[]] => {
  if (kind === 'windows') return ['cmd.exe', ['/c', 'start', '', target]];
  if (kind === 'mac') return ['open', [target]];
  return ['xdg-open', [target]];
};

// ── Drives ─────────────────────────────────────────────────────────────────

/** Device ids by folder (POSIX), so a read costs one stat per folder rather than per file. */
const deviceByDir = new Map<string, string>();

/**
 * Which drive a path is on, so reads of one disk share a limit (common/drive-limit).
 * Windows: the drive letter, or for a share of this machine (\\THIS-PC\Y\...) the drive it shares,
 * so the same disk reached two ways counts once; other shares count per share.
 * Mac and Linux: the device the folder is on (each mount has its own), or "/" when it can't be read.
 */
export const driveKeyOf = (
  filePath: string,
  kind: PlatformKind = platformKind(),
  statDev: (dir: string) => number | bigint = (dir) => fs.statSync(dir).dev,
): string => {
  if (kind !== 'windows') {
    const dir = path.posix.dirname(filePath);
    const known = deviceByDir.get(dir);
    if (known) return known;
    let key = '/';
    try {
      key = `dev:${statDev(dir)}`;
    } catch {
      return key; // not cached: a share that's back later gets its own key
    }
    deviceByDir.set(dir, key);
    return key;
  }
  const letter = /^([a-z]):/i.exec(filePath);
  if (letter) return `${letter[1].toUpperCase()}:`;
  const unc = /^[\\/]{2}([^\\/]+)[\\/]+([^\\/]+)/.exec(filePath);
  if (unc) {
    const host = unc[1].toLowerCase();
    const share = unc[2];
    const local = host === os.hostname().toLowerCase() || host === 'localhost' || host === '127.0.0.1';
    if (local && /^[a-z]\$?$/i.test(share)) return `${share[0].toUpperCase()}:`;
    return `\\\\${host}\\${share.toLowerCase()}`;
  }
  return '/';
};

// ── Video hardware ─────────────────────────────────────────────────────────

/**
 * How ffmpeg decodes on the GPU for analysis (ffmpeg.service frameThumbs / blackIntervals):
 * `hwaccel` for every decode, and `framesFormat` to keep the frames on the GPU so only the few
 * kept are copied back (null: no such path here, frames always come back to the CPU).
 * Windows: Direct3D 11. Mac: VideoToolbox. Linux: whatever ffmpeg finds (VAAPI, NVDEC).
 */
export const gpuDecode = (kind: PlatformKind = platformKind()): { hwaccel: string; framesFormat: string | null } => {
  if (kind === 'windows') return { hwaccel: 'd3d11va', framesFormat: 'd3d11' };
  if (kind === 'mac') return { hwaccel: 'videotoolbox', framesFormat: 'videotoolbox_vld' };
  return { hwaccel: 'auto', framesFormat: null };
};

export interface IVideoEncoder {
  name: string;
  args: string[];
  /** Without a target bitrate (playing at home): what holds the quality. */
  quality: string[];
}

const NVENC: IVideoEncoder = { name: 'h264_nvenc', args: ['-preset', 'p5', '-rc', 'vbr'], quality: ['-cq', '23', '-b:v', '0'] };
const AMF: IVideoEncoder = { name: 'h264_amf', args: ['-quality', 'balanced'], quality: [] };
/**
 * Apple's encoder, on every Mac. Constant quality (-q:v) only exists on Apple silicon, so a
 * generous bitrate stands in for it: ample for the 1080p most conversions are, fine for 4K.
 */
const VIDEOTOOLBOX: IVideoEncoder = {
  name: 'h264_videotoolbox',
  args: ['-allow_sw', '0'],
  quality: ['-b:v', '12000k', '-maxrate', '16000k', '-bufsize', '24000k'],
};
export const SOFTWARE_ENCODER: IVideoEncoder = { name: 'libx264', args: ['-preset', 'veryfast'], quality: ['-crf', '23'] };

/** The GPU encoders to try for HLS conversions, best first; libx264 when none works. */
export const hardwareEncoders = (kind: PlatformKind = platformKind()): IVideoEncoder[] => {
  if (kind === 'windows') return [NVENC, AMF];
  if (kind === 'mac') return [VIDEOTOOLBOX];
  return [NVENC];
};

// ── Helper programs ────────────────────────────────────────────────────────

/** Finds a program on the PATH: `where` on Windows, `which` elsewhere. */
export const commandLookup = (kind: PlatformKind = platformKind()): string => (kind === 'windows' ? 'where' : 'which');

/**
 * Folders to look in when a program isn't on the PATH. A Mac app started at login gets a short
 * PATH without Homebrew's folders (/opt/homebrew/bin on Apple silicon, /usr/local/bin on Intel).
 */
export const toolDirs = (kind: PlatformKind = platformKind()): string[] => {
  if (kind === 'mac') return ['/opt/homebrew/bin', '/usr/local/bin'];
  if (kind === 'linux') return ['/usr/local/bin', '/usr/bin'];
  return [];
};

/**
 * 7-Zip, to try in order. 7zz is 7-Zip's own build for Mac and Linux (Homebrew: sevenzip), which
 * opens RAR; 7z / 7za are the older p7zip.
 */
export const sevenZipCandidates = (kind: PlatformKind = platformKind()): string[] => {
  if (kind === 'windows') return ['7z', '7za', 'C:\\Program Files\\7-Zip\\7z.exe', 'C:\\Program Files (x86)\\7-Zip\\7z.exe'];
  const names = ['7zz', '7z', '7za'];
  return [...names, ...toolDirs(kind).flatMap((dir) => names.map((name) => path.posix.join(dir, name)))];
};

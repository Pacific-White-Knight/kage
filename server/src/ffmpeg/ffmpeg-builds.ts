import path from 'path';

/**
 * The ffmpeg Kage downloads for itself when the machine has no full one (ffmpeg-fetch): Jellyfin's
 * portable builds, made for media servers, with chromaprint (intro / credits matching), zscale and
 * tonemap (HDR), and each OS's GPU decoders and encoders. Self-contained: just ffmpeg and ffprobe.
 * No imports from the app, so test/ffmpeg-builds.test.ts can load it directly.
 *
 * To move to a newer release: change FFMPEG_BUILD_VERSION and every sha256 / size below (from the
 * release's asset digests: gh api repos/jellyfin/jellyfin-ffmpeg/releases/tags/v<version>), then let
 * the Mac check (.github/workflows/mac-check.yml) run it.
 */
export const FFMPEG_BUILD_VERSION = '8.1.3-2';

export interface IFfmpegBuild {
  /** The release asset's file name. */
  file: string;
  sha256: string;
  /** Bytes, for progress before the server says. */
  size: number;
}

const asset = (name: string, sha256: string, size: number): IFfmpegBuild => ({
  file: `jellyfin-ffmpeg_${FFMPEG_BUILD_VERSION}_portable_${name}`,
  sha256,
  size,
});

/** By Node's process.platform and process.arch. */
const BUILDS: Record<string, IFfmpegBuild> = {
  'win32-x64': asset('win64-clang-gpl.zip', 'b65dd5011a80b5abec08bd559489cf188217238c8e38b5bf553504c974f5694d', 68466554),
  'win32-arm64': asset('winarm64-clang-gpl.zip', 'e1e0373cb989440590ce2d124f40988e3165ed338971ae14a97476cd61284785', 55843231),
  'darwin-arm64': asset('macarm64-gpl.tar.xz', 'd898cc819e7c4e9219d6410ddbdaada0838f14bec6ff89e283639915394cb43f', 32904768),
  'darwin-x64': asset('mac64-gpl.tar.xz', 'd394180f1155f84857544a48a99869f5741ccc50c5a1f73d2797429a2b326448', 38099916),
  'linux-x64': asset('linux64-gpl.tar.xz', '1df84d04c4322902dba81c290508cdf3d89524d210b9fe03154bea6c4e3bfbb6', 60657368),
  'linux-arm64': asset('linuxarm64-gpl.tar.xz', '6522585818059cc886363fb1dee86ac9b8579fec3b914337fb92974ef9eb9884', 54093080),
};

/** The build for this machine, or null where Jellyfin has none (then the user installs ffmpeg). */
export const ffmpegBuildFor = (platform: string = process.platform, arch: string = process.arch): IFfmpegBuild | null =>
  BUILDS[`${platform}-${arch}`] ?? null;

export const ffmpegBuildUrl = (build: IFfmpegBuild) =>
  `https://github.com/jellyfin/jellyfin-ffmpeg/releases/download/v${FFMPEG_BUILD_VERSION}/${build.file}`;

/** <data>/ffmpeg: every downloaded version lives under it, one folder each. */
export const ffmpegBuildsRoot = (dataDir: string) => path.join(dataDir, 'ffmpeg');

/** <data>/ffmpeg/<version>: this version's ffmpeg and ffprobe. */
export const ffmpegBuildDir = (dataDir: string, version: string = FFMPEG_BUILD_VERSION) => path.join(ffmpegBuildsRoot(dataDir), version);

/** The two programs' file names on this OS. */
export const ffmpegBinaryNames = (platform: string = process.platform) => {
  const ext = platform === 'win32' ? '.exe' : '';
  return { ffmpeg: `ffmpeg${ext}`, ffprobe: `ffprobe${ext}` };
};

/**
 * Whether an ffmpeg is "full": everything Kage uses works with it. Without chromaprint intro and
 * credits matching can't fingerprint audio; without zscale + tonemap HDR can't be converted.
 */
export const ffmpegIsFull = (caps: { chromaprint: boolean; tonemap: boolean }) => caps.chromaprint && caps.tonemap;

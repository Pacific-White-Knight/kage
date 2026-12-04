import fs from 'fs';
import path from 'path';
import { envGet } from './env';
import { appDataRoot } from '../platform/os';
import { scheduledTaskDisable } from '../platform/scheduled-task';
import { databaseFileMigrate, dataDirMigrate, LEGACY_TASK_NAME } from './rename-migration';

let defaultDir: string | null = null;

/**
 * Kage Server in the OS's app data folder (platform/os appDataRoot): %APPDATA%\Kage Server on
 * Windows (moved from %APPDATA%\media-ninja on the first start, see rename-migration),
 * ~/Library/Application Support/Kage Server on a Mac, ~/.local/share/Kage Server on Linux.
 */
const defaultDirGet = (): string => {
  if (!defaultDir) defaultDir = dataDirMigrate(appDataRoot(), () => scheduledTaskDisable(LEGACY_TASK_NAME));
  return defaultDir;
};

export const dataDirGet = (): string => envGet('DATA') || defaultDirGet();

/** The library database in the data folder: kage.sqlite (renamed from media-ninja.sqlite once). */
export const databasePathGet = (dir: string): string => databaseFileMigrate(dir);

export const fingerprintsDirGet = (): string => path.join(dataDirGet(), 'fingerprints');

export const downloadsDirGet = (): string => path.join(dataDirGet(), 'downloads');

/** Local copies of the audio windows used for intro/credits analysis (read once from the library). */
export const segmentAudioDirGet = (): string => path.join(dataDirGet(), 'audio-cache', 'segments');

/** The data dir whose folders were already created (once per process, see dataDirEnsure). */
let ensuredDir: string | null = null;

/**
 * The data dir, with its standard folders created. Called on hot paths (every image URL), so the
 * folders are made once per process: five mkdirSync calls per call cost ~0.4 ms on Windows, which
 * added ~90 ms to a 104-show list.
 */
export const dataDirEnsure = (): string => {
  const dir = dataDirGet();
  if (ensuredDir === dir) return dir;
  fs.mkdirSync(path.join(dir, 'images'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'transcode'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'audio-cache'), { recursive: true });
  fs.mkdirSync(fingerprintsDirGet(), { recursive: true });
  fs.mkdirSync(downloadsDirGet(), { recursive: true });
  ensuredDir = dir;
  return dir;
};

import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';

/**
 * Moving an install from before the rename to Kage (Media Ninja). No imports from the app, so
 * test/rename-migration.test.ts can load it directly.
 */

/** The data folder's name, and the one it had before the rename. */
export const DATA_DIR_NAME = 'Kage Server';
export const LEGACY_DATA_DIR_NAME = 'media-ninja';
/** The library database's file name, and the one it had before the rename. */
export const DB_FILE = 'kage.sqlite';
export const LEGACY_DB_FILE = 'media-ninja.sqlite';
/** The logon task that started the production copy before the rename (now "Kage Server"). */
const LEGACY_TASK_NAME = 'Media Ninja Server';

/**
 * <appData>\Kage Server. The first start after the rename moves <appData>\media-ninja there (one
 * rename on the same drive). If Windows won't move it, because something still has a file in it
 * open, this run keeps using the old folder and the next start tries again. The tray app
 * (scripts/tray/KageServer.cs) does the same before it opens the log.
 */
export const dataDirMigrate = (appData: string, onMoved?: () => void): string => {
  const dir = path.join(appData, DATA_DIR_NAME);
  const legacy = path.join(appData, LEGACY_DATA_DIR_NAME);
  if (fs.existsSync(dir) || !fs.existsSync(legacy)) return dir;
  try {
    fs.renameSync(legacy, dir);
  } catch (error) {
    console.warn(`Could not move ${legacy} to ${dir} (${(error as Error).message}); using it where it is`);
    return legacy;
  }
  console.log(`Moved the data folder ${legacy} to ${dir}`);
  onMoved?.();
  return dir;
};

/**
 * A production copy from before the rename would start at the next logon and make a new, empty
 * media-ninja folder: turn its task off. Deploying (scripts/backend-prod.ps1) removes it.
 */
export const legacyTaskDisable = () => {
  if (process.platform !== 'win32') return;
  execFile('schtasks.exe', ['/Change', '/TN', LEGACY_TASK_NAME, '/DISABLE'], { windowsHide: true }, () => undefined);
};

/**
 * <dir>/kage.sqlite, renamed from media-ninja.sqlite the first time. The -wal and -shm files go
 * first: changes not yet written into the database live in -wal, and SQLite only finds them next
 * to a database of the same name, so the database itself is renamed last. If it stops halfway,
 * the next start finishes the job.
 */
export const databaseFileMigrate = (dir: string): string => {
  const file = path.join(dir, DB_FILE);
  const legacy = path.join(dir, LEGACY_DB_FILE);
  if (!fs.existsSync(file) && fs.existsSync(legacy)) {
    for (const suffix of ['-wal', '-shm', '']) {
      if (fs.existsSync(legacy + suffix) && !fs.existsSync(file + suffix)) fs.renameSync(legacy + suffix, file + suffix);
    }
  }
  return file;
};

import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { platformKind } from './os';

/**
 * The top level of the in-app folder browser (library/server-folders): the drives and disks of the
 * machine the server runs on, and on Windows the shared folders of another computer.
 */

export interface IPlace {
  name: string;
  path: string;
}

/** A share that stopped answering fails after this instead of hanging the dialog. */
const READ_TIMEOUT_MS = 15_000;

const exists = (dir: string, ms = 1500) => Promise.race([
  fs.promises.access(dir).then(() => true, () => false),
  // A disconnected network drive can take seconds to answer: shown as missing instead.
  new Promise<boolean>((resolve) => setTimeout(() => resolve(false), ms)),
]);

const isDir = (dir: string) => fs.promises.stat(dir).then((s) => s.isDirectory(), () => false);

const subfolders = async (dir: string) => {
  try {
    return await fs.promises.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
};

/** "\\nas" or "\\nas\" on Windows: a computer, whose shares Node can't list as a folder. */
export const uncHostOf = (dir: string) => (platformKind() === 'windows' ? /^[\\/]{2}([^\\/]+)[\\/]?$/.exec(dir.trim())?.[1] ?? null : null);

/** A computer's shared folders, from `net view` (Disk shares only). */
export const sharesList = (host: string) => new Promise<IPlace[]>((resolve, reject) => {
  const unc = `\\\\${host}`;
  execFile('net', ['view', unc], { windowsHide: true, timeout: READ_TIMEOUT_MS }, (err, stdout) => {
    const lines = String(stdout || '').split(/\r?\n/);
    const start = lines.findIndex((line) => /^-{5,}/.test(line));
    const shares = start < 0 ? [] : lines.slice(start + 1)
      .map((line) => /^(.+?)\s{2,}Disk\b/i.exec(line)?.[1]?.trim())
      .filter((name): name is string => Boolean(name))
      .map((name) => ({ name, path: `${unc}\\${name}` }));
    if (shares.length) resolve(shares);
    else reject(new Error(err ? `Couldn't list the shares on ${unc}. Type the share too, like ${unc}\\media` : `${unc} has no shared folders the server can see`));
  });
});

/** Windows: the drive letters and Home. Mac: Home, Computer and /Volumes. Linux: Home, Computer, /mnt and /media. */
export const folderPlaces = async (): Promise<IPlace[]> => {
  const home = os.homedir();
  const kind = platformKind();
  if (kind === 'windows') {
    const letters = 'CDEFGHIJKLMNOPQRSTUVWXYZAB'.split('');
    const found = await Promise.all(letters.map(async (letter) => ((await exists(`${letter}:\\`)) ? letter : null)));
    const drives = found.filter((letter): letter is string => Boolean(letter)).sort()
      .map((letter) => ({ name: `${letter}:`, path: `${letter}:\\` }));
    return [...drives, { name: 'Home', path: home }];
  }
  const places: IPlace[] = [{ name: 'Home', path: home }, { name: 'Computer', path: '/' }];
  const mounts = kind === 'mac' ? ['/Volumes'] : ['/mnt', '/media', path.join('/media', path.basename(home))];
  for (const base of mounts) {
    for (const entry of await subfolders(base)) {
      const full = path.join(base, entry.name);
      if (entry.name.startsWith('.') || places.some((p) => p.path === full)) continue;
      if (kind === 'mac' && (await fs.promises.realpath(full).catch(() => full)) === '/') continue; // the boot disk, already "Computer"
      if (await isDir(full)) places.push({ name: entry.name, path: full });
    }
  }
  return places;
};

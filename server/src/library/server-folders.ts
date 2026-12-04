import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

/**
 * The server's own folders, for the in-app folder browser (Settings: library, download and
 * recording folders). Listed by the server, so it works from any device: a browser on a tablet or
 * a desktop app on another PC sees the server's drives, not its own.
 */
export interface IFolderEntry {
  name: string;
  path: string;
}

export interface IFolderListing {
  /** null: the top level (drives, home, volumes). */
  path: string | null;
  /** null at a drive's root (Up goes to the top level). */
  parent: string | null;
  folders: IFolderEntry[];
  /** Drives / volumes and the home folder, for the browser's shortcuts. */
  places: IFolderEntry[];
}

const LIST_MAX = 2000;
/** System folders nobody keeps media in. */
const SKIP = /^(\$.*|System Volume Information|Recovery|Config\.Msi|PerfLogs|lost\+found|Documents and Settings)$/i;
/**
 * Windows' old-name junctions in a profile ("My Documents" → Documents, "Application Data" →
 * AppData\Roaming…): aliases of folders already listed. Hidden only when they're links, so a real
 * folder with one of these names still shows.
 */
const LEGACY_LINKS = /^(Application Data|Cookies|Local Settings|My Documents|My Music|My Pictures|My Videos|NetHood|PrintHood|Recent|SendTo|Start Menu|Templates|Default User|All Users|Temporary Internet Files|History)$/i;
/** A share that stopped answering fails after this instead of hanging the dialog. */
const READ_TIMEOUT_MS = 15_000;

const withTimeout = <T>(work: Promise<T>, message: string) => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(message)), READ_TIMEOUT_MS); }),
  ]).finally(() => clearTimeout(timer));
};

/** "\\nas" or "\\nas\" on Windows: a computer, whose shares Node can't list as a folder. */
const uncHost = (dir: string) => (process.platform === 'win32' ? /^[\\/]{2}([^\\/]+)[\\/]?$/.exec(dir.trim())?.[1] ?? null : null);

/** A computer's shared folders, from `net view` (Disk shares only). */
const sharesList = (host: string) => new Promise<IFolderEntry[]>((resolve, reject) => {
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

const exists = (dir: string, ms = 1500) => Promise.race([
  fs.promises.access(dir).then(() => true, () => false),
  // A disconnected network drive can take seconds to answer: shown as missing instead.
  new Promise<boolean>((resolve) => setTimeout(() => resolve(false), ms)),
]);

const isDir = (dir: string) => fs.promises.stat(dir).then((s) => s.isDirectory(), () => false);

const subfolders = async (dir: string) => {
  try {
    const entries = await fs.promises.readdir(dir, { withFileTypes: true });
    return entries;
  } catch {
    return [];
  }
};

export const folderPlaces = async (): Promise<IFolderEntry[]> => {
  const home = os.homedir();
  if (process.platform === 'win32') {
    const letters = 'CDEFGHIJKLMNOPQRSTUVWXYZAB'.split('');
    const found = await Promise.all(letters.map(async (letter) => ((await exists(`${letter}:\\`)) ? letter : null)));
    const drives = found.filter((letter): letter is string => Boolean(letter)).sort()
      .map((letter) => ({ name: `${letter}:`, path: `${letter}:\\` }));
    return [...drives, { name: 'Home', path: home }];
  }
  const places: IFolderEntry[] = [{ name: 'Home', path: home }, { name: 'Computer', path: '/' }];
  // macOS: other disks are under /Volumes; Linux: /mnt and /media/<user>.
  const mounts = process.platform === 'darwin' ? ['/Volumes'] : ['/mnt', '/media', path.join('/media', path.basename(home))];
  for (const base of mounts) {
    for (const entry of await subfolders(base)) {
      const full = path.join(base, entry.name);
      if (entry.name.startsWith('.') || places.some((p) => p.path === full)) continue;
      if (process.platform === 'darwin' && (await fs.promises.realpath(full).catch(() => full)) === '/') continue; // the boot disk, already "Computer"
      if (await isDir(full)) places.push({ name: entry.name, path: full });
    }
  }
  return places;
};

/**
 * The folders in `dir` (or the top level when none is given). `nearest`: a folder that isn't there
 * yet (a default not made until first use) opens at its closest existing parent.
 */
export const folderList = async (dir?: string | null, nearest = false): Promise<IFolderListing> => {
  const places = await folderPlaces();
  if (!dir || !dir.trim()) return { path: null, parent: null, folders: places, places };
  const host = uncHost(dir);
  if (host) return { path: null, parent: null, folders: await sharesList(host), places };
  let target = path.resolve(dir.trim());
  if (nearest) {
    while (!(await isDir(target)) && path.dirname(target) !== target) target = path.dirname(target);
    if (!(await isDir(target))) return { path: null, parent: null, folders: places, places };
  }
  const slow = `${target} isn't answering (a network share that's offline?)`;
  let stat: fs.Stats;
  try {
    stat = await withTimeout(fs.promises.stat(target), slow);
  } catch (err) {
    if (err instanceof Error && err.message === slow) throw err;
    throw new Error(`${target} doesn't exist or can't be read by the server`);
  }
  if (!stat.isDirectory()) throw new Error(`${target} isn't a folder`);
  let entries: fs.Dirent[];
  try {
    entries = await withTimeout(fs.promises.readdir(target, { withFileTypes: true }), slow);
  } catch (err) {
    if (err instanceof Error && err.message === slow) throw err;
    throw new Error(`The server can't open ${target}`);
  }
  const folders: IFolderEntry[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.') || SKIP.test(entry.name)) continue;
    if (entry.isSymbolicLink() && LEGACY_LINKS.test(entry.name)) continue;
    const full = path.join(target, entry.name);
    if (entry.isDirectory() || (entry.isSymbolicLink() && await isDir(full))) folders.push({ name: entry.name, path: full });
    if (folders.length >= LIST_MAX) break;
  }
  folders.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true }));
  const up = path.dirname(target);
  return { path: target, parent: up === target ? null : up, folders, places };
};

/** Makes `name` inside `parent`, and lists the new folder. */
export const folderCreate = async (parent: string, name: string): Promise<IFolderListing> => {
  const clean = (name || '').trim();
  if (!clean || /[<>:"/\\|?*\u0000-\u001f]/.test(clean) || clean === '.' || clean === '..') {
    throw new Error('Folder names can\'t contain < > : " / \\ | ? *');
  }
  const full = path.join(path.resolve(parent), clean);
  try {
    await fs.promises.mkdir(full);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'EEXIST') throw new Error(`${clean} already exists`);
    throw new Error(`The server couldn't make ${full}${code ? ` (${code})` : ''}`);
  }
  return folderList(full);
};

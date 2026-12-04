import fs from 'fs';
import path from 'path';
import { folderPlaces, sharesList, uncHostOf } from '../platform/places';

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

const isDir = (dir: string) => fs.promises.stat(dir).then((s) => s.isDirectory(), () => false);

/**
 * The folders in `dir` (or the top level when none is given). `nearest`: a folder that isn't there
 * yet (a default not made until first use) opens at its closest existing parent.
 */
export const folderList = async (dir?: string | null, nearest = false): Promise<IFolderListing> => {
  const places = await folderPlaces();
  if (!dir || !dir.trim()) return { path: null, parent: null, folders: places, places };
  const host = uncHostOf(dir);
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

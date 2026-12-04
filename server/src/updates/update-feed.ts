import fs from 'fs';
import path from 'path';

/**
 * Updates come from the newest GitHub release (.github/workflows/release.yml): one versions.json
 * naming each app's file and version, next to the files. Kept free of Nest so it can be tested.
 */

/** The release's apps, by their key in versions.json. `server` is the Windows server (from before there was a Mac one). */
export type FeedApp = 'server' | 'server-mac' | 'desktop' | 'kageamp' | 'kage-mobile';
export const FEED_APPS: FeedApp[] = ['server', 'server-mac', 'desktop', 'kage-mobile', 'kageamp'];

/** This server's own entry in versions.json: the one it updates itself from. */
export const serverFeedApp = (platform: string = process.platform): FeedApp => (platform === 'darwin' ? 'server-mac' : 'server');

/** Whether an entry is a server (installed on the machine itself), not an app the server hands to devices. */
export const feedAppIsServer = (app: FeedApp) => app === 'server' || app === 'server-mac';

export interface IFeedEntry {
  name: string;
  /** The file's name in the release (Kage-Server-Setup.exe, Kage.apk, …). */
  file: string;
  /** "0.1.7" (server, desktop); "1.1.0 (29937830)" for the Android apps (versionCode in brackets). */
  version: string;
  commit?: string;
  run?: number;
  /** Android only: the versionCode that decides whether it's newer than what's installed. */
  versionCode?: number;
  /** Hex SHA-256 of the file, checked after every download. */
  sha256?: string;
  size?: number;
}

export type IFeed = Partial<Record<FeedApp, IFeedEntry>>;

/** The default feed: the repository's newest release. KAGE_UPDATE_FEED points elsewhere (a fork, a test folder). */
export const FEED_URL_DEFAULT = 'https://github.com/Pacific-White-Knight/kage/releases/latest/download/';

export const feedUrl = () => {
  const url = (process.env.KAGE_UPDATE_FEED || FEED_URL_DEFAULT).trim();
  return url.endsWith('/') ? url : `${url}/`;
};

const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** versions.json, keeping only well-formed entries (a file name with no path in it, a version). */
export const feedParse = (raw: unknown): IFeed => {
  const feed: IFeed = {};
  if (!raw || typeof raw !== 'object') return feed;
  for (const app of FEED_APPS) {
    const row = (raw as Record<string, unknown>)[app];
    if (!row || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    const file = text(r.file);
    const version = text(r.version);
    if (!file || !version || !/^[\w.-]+$/.test(file)) continue;
    const sha = text(r.sha256)?.toLowerCase() ?? null;
    const entry: IFeedEntry = { name: text(r.name) ?? app, file, version };
    if (text(r.commit)) entry.commit = text(r.commit)!;
    if (num(r.run) !== null) entry.run = num(r.run)!;
    const code = num(r.versionCode) ?? androidVersionCode(version);
    if (code !== null) entry.versionCode = code;
    if (sha && /^[0-9a-f]{64}$/.test(sha)) entry.sha256 = sha;
    if (num(r.size) !== null) entry.size = num(r.size)!;
    feed[app] = entry;
  }
  return feed;
};

/** The versionCode in "1.1.0 (29937830)", for releases made before versions.json had its own field. */
export const androidVersionCode = (version: string) => {
  const m = /\((\d+)\)\s*$/.exec(version);
  return m ? Number(m[1]) : null;
};

/** The numbers of a version ("0.1.12" → [0, 1, 12]); null when it doesn't start with one. */
const parts = (version: string) => {
  const m = /^v?(\d+(?:\.\d+)*)/.exec(version.trim());
  return m ? m[1].split('.').map(Number) : null;
};

/** Whether version `a` is newer than `b`, part by part ("0.1.12" > "0.1.9"). Unreadable: never. */
export const versionNewer = (a: string, b: string) => {
  const x = parts(a);
  const y = parts(b);
  if (!x || !y) return false;
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d) return d > 0;
  }
  return false;
};

/**
 * How this server was installed, which decides whether it can update itself:
 * - `installer`: the Kage Server installer (Windows): node.exe and the tray app beside the server,
 *   and VERSION.txt with the release's version. It downloads and runs the next installer.
 * - `docker`: a new image is pulled and the container recreated, outside the server.
 * - `source`: run from a checkout (npm run server:deploy, development); updated with git.
 */
export type InstallKind = 'installer' | 'docker' | 'source';

export interface IInstall {
  kind: InstallKind;
  /** The release version (installer); null when it wasn't installed from a release. */
  version: string | null;
  commit: string | null;
  /** The install folder (installer). */
  root: string;
}

/** "Kage Server 0.1.3 (0a7ddce)", written by scripts/pack-server.ps1. */
export const versionTextParse = (raw: string) => {
  const m = /Kage Server v?(\d+(?:\.\d+)+)(?:\s*\(([0-9a-f]+)\))?/i.exec(raw);
  return m ? { version: m[1], commit: m[2] ?? null } : null;
};

/**
 * `serverDir`: the server's folder (holding dist/ and package.json). `installerFiles`: whether a
 * folder holds the installer's own files (platform/install, passed in so tests load this alone).
 */
export const installDetect = (serverDir: string, installerFiles: (root: string) => boolean): IInstall => {
  const root = path.dirname(serverDir);
  let parsed: { version: string; commit: string | null } | null = null;
  try {
    parsed = versionTextParse(fs.readFileSync(path.join(root, 'VERSION.txt'), 'utf8'));
  } catch {
    /* not from a release */
  }
  const bundled = installerFiles(root);
  if (bundled && parsed) return { kind: 'installer', version: parsed.version, commit: parsed.commit, root };
  const docker = fs.existsSync('/.dockerenv') || process.env.KAGE_DOCKER === '1';
  return { kind: docker ? 'docker' : 'source', version: parsed?.version ?? null, commit: parsed?.commit ?? null, root };
};

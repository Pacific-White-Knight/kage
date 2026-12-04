import { Logger } from '@nestjs/common';
import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import { dataDirEnsure } from '../config/data-dir';
import { logoProcess } from './logo-image';
import { BROWSER_UA } from './livetv-relay';

/** A logo bigger than this isn't a logo. */
const LOGO_BYTES_MAX = 5 * 1024 * 1024;
const PARALLEL = 8;
/** A logo that failed to download is tried again after this. */
const FAILED_RETRY_MS = 24 * 3600_000;

/** `<data>/images/livetv/logos`: served by /api/images/livetv/logos/<file>. */
export const logoDirGet = () => path.join(dataDirEnsure(), 'images', 'livetv', 'logos');

/** Bump to make every kept logo download again (when the processing below changes). */
const LOGO_VERSION = 2;

/**
 * The name a logo address is kept under: a hash of the address, so a changed logo gets a new file.
 * Saved as `<base>.png`, or `<base>-dark.png` for a logo too dark to read on the guide's dark tiles.
 */
export const logoBase = (url: string) => createHash('sha1').update(`${LOGO_VERSION}
${url}`).digest('hex').slice(0, 24);
const baseOf = (file: string) => file.replace(/(-dark)?\.png$/, '');

const bodyRead = async (res: Response) => {
  const reader = res.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > LOGO_BYTES_MAX) {
      await reader.cancel();
      throw new Error('larger than 5 MB');
    }
    parts.push(value);
  }
  return Buffer.concat(parts);
};

/**
 * Downloads a logo and keeps it as a PNG (any format sharp reads, SVG included; turning SVGs
 * into PNGs also means no script in them is ever served from our origin).
 */
export const logoDownload = async (url: string, dir: string) => {
  const res = await fetch(url, { headers: { 'User-Agent': BROWSER_UA }, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const body = await bodyRead(res);
  if (!body.length) throw new Error('empty');
  const { png, dark } = await logoProcess(body);
  const file = `${logoBase(url)}${dark ? '-dark' : ''}.png`;
  const dest = path.join(dir, file);
  const tmp = `${dest}.${process.pid}.tmp`;
  await fs.promises.writeFile(tmp, png);
  await fs.promises.rename(tmp, dest);
  return file;
};

/**
 * Local copies of the channel logos. The guide asks for them by address (`url`): kept ones come
 * from our server, the rest from the original address until the next sync has them.
 */
export class LiveTvLogos {
  private readonly logger = new Logger('LiveTv');
  /** Kept logos: file name by base. */
  private files: Map<string, string> | null = null;
  private readonly failed = new Map<string, number>();
  private syncing: Promise<void> | null = null;

  private filesGet() {
    if (!this.files) {
      fs.mkdirSync(logoDirGet(), { recursive: true });
      this.files = new Map(fs.readdirSync(logoDirGet()).filter((name) => name.endsWith('.png')).map((name) => [baseOf(name), name]));
    }
    return this.files;
  }

  /** Where the guide loads a logo from, and whether it's dark (shown on a light tile). */
  get(logo: string | null) {
    if (!logo) return { url: null, dark: false };
    const file = this.filesGet().get(logoBase(logo));
    return file ? { url: `/api/images/livetv/logos/${file}`, dark: file.endsWith('-dark.png') } : { url: logo, dark: false };
  }

  /** Downloads the logos not kept yet, and deletes the ones no channel uses any more. One run at a time. */
  sync(urls: Iterable<string>) {
    if (!this.syncing) this.syncing = this.syncRun([...new Set(urls)]).finally(() => { this.syncing = null; });
    return this.syncing;
  }

  private async syncRun(urls: string[]) {
    const files = this.filesGet();
    const dir = logoDirGet();
    const wanted = new Map(urls.filter((url) => /^https?:\/\//i.test(url)).map((url) => [logoBase(url), url]));
    const now = Date.now();
    const todo = [...wanted].filter(([base, url]) => !files.has(base) && now - (this.failed.get(url) ?? 0) > FAILED_RETRY_MS);
    let saved = 0;
    let failed = 0;
    let next = 0;
    const worker = async () => {
      while (next < todo.length) {
        const [base, url] = todo[next++];
        try {
          files.set(base, await logoDownload(url, dir));
          this.failed.delete(url);
          saved += 1;
        } catch {
          this.failed.set(url, Date.now());
          failed += 1;
        }
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));

    let removed = 0;
    for (const name of fs.readdirSync(dir)) {
      if (name.endsWith('.png') && wanted.has(baseOf(name))) continue;
      // Leftover temp files too; only after a sync knows every channel (no channels = nothing to judge).
      if (!wanted.size) break;
      fs.rmSync(path.join(dir, name), { force: true });
      if (files.get(baseOf(name)) === name) files.delete(baseOf(name));
      removed += 1;
    }
    if (saved || failed || removed) {
      this.logger.log(`Logos: ${saved} downloaded, ${failed} failed, ${removed} removed, ${files.size} kept`);
    }
  }
}

import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { dataDirEnsure } from '../config/data-dir';

/**
 * Downscaled copies of cached artwork (`/api/images/...?w=320`, `&f=webp` for WebP), made on first
 * request and kept on disk. Requested widths snap up to a fixed ladder so the cache stays small
 * and hit rates high. The web snaps to the same ladder (web/src/lib/art.ts); 1920 and 2560 are
 * for wide backdrops (the home hero on a high-DPI screen, tablets).
 */
export const IMAGE_WIDTHS = [96, 160, 240, 320, 480, 640, 960, 1280, 1920, 2560] as const;

export type ImageFormat = 'jpeg' | 'webp';

export const imageWidthPick = (raw: unknown): number | null => {
  const wanted = Number(raw);
  if (!Number.isFinite(wanted) || wanted <= 0) return null;
  return IMAGE_WIDTHS.find((width) => width >= wanted) ?? IMAGE_WIDTHS[IMAGE_WIDTHS.length - 1];
};

const inflight = new Map<string, Promise<string>>();

/** Path of a JPEG / WebP at most `width` px wide; built once per source version (mtime), width and format. */
export const imageResized = async (source: string, width: number, format: ImageFormat = 'jpeg'): Promise<string> => {
  const stat = fs.statSync(source);
  const key = `${createHash('sha1').update(source).digest('hex')}-${Math.floor(stat.mtimeMs)}`;
  const dir = path.join(dataDirEnsure(), 'image-cache', String(width));
  const dest = path.join(dir, `${key}.${format === 'webp' ? 'webp' : 'jpg'}`);
  if (fs.existsSync(dest)) return dest;
  const pending = inflight.get(dest);
  if (pending) return pending;
  const job = (async () => {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${dest}.${process.pid}.tmp`;
    const pipeline = sharp(source).rotate().resize({ width, withoutEnlargement: true });
    await (format === 'webp' ? pipeline.webp({ quality: 80, effort: 4 }) : pipeline.jpeg({ quality: 82, mozjpeg: true })).toFile(tmp);
    fs.renameSync(tmp, dest);
    return dest;
  })().finally(() => inflight.delete(dest));
  inflight.set(dest, job);
  return job;
};

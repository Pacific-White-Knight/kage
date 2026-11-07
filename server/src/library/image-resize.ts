import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { dataDirEnsure } from '../config/data-dir';

/**
 * Downscaled copies of cached artwork for small screens (`/api/images/...?w=320`).
 * Requested widths snap up to a fixed ladder so the disk cache stays small and hit rates high.
 */
export const IMAGE_WIDTHS = [96, 160, 240, 320, 480, 640, 960] as const;

export const imageWidthPick = (raw: unknown): number | null => {
  const wanted = Number(raw);
  if (!Number.isFinite(wanted) || wanted <= 0) return null;
  return IMAGE_WIDTHS.find((width) => width >= wanted) ?? IMAGE_WIDTHS[IMAGE_WIDTHS.length - 1];
};

const inflight = new Map<string, Promise<string>>();

/** Path of a JPEG at most `width` px wide; built once per source version (mtime) and width. */
export const imageResized = async (source: string, width: number): Promise<string> => {
  const stat = fs.statSync(source);
  const key = `${createHash('sha1').update(source).digest('hex')}-${Math.floor(stat.mtimeMs)}`;
  const dir = path.join(dataDirEnsure(), 'image-cache', String(width));
  const dest = path.join(dir, `${key}.jpg`);
  if (fs.existsSync(dest)) return dest;
  const pending = inflight.get(dest);
  if (pending) return pending;
  const job = (async () => {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${dest}.${process.pid}.tmp`;
    await sharp(source)
      .rotate()
      .resize({ width, withoutEnlargement: true })
      .jpeg({ quality: 82, mozjpeg: true })
      .toFile(tmp);
    fs.renameSync(tmp, dest);
    return dest;
  })().finally(() => inflight.delete(dest));
  inflight.set(dest, job);
  return job;
};

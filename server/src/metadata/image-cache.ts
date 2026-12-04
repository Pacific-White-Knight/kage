import fs from 'fs';
import path from 'path';
import { dataDirEnsure } from '../config/data-dir';

export const imageCachePath = (destRelative: string): string => path.join(dataDirEnsure(), 'images', destRelative);

export const imageCacheWriteBuffer = (destRelative: string, buffer: Buffer): string => {
  const dest = imageCachePath(destRelative);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, buffer);
  return destRelative;
};

export const imageCacheWriteUrl = async (url: string, destRelative: string, headers?: Record<string, string>): Promise<string | null> => {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Kage/0.1 (https://github.com/Pacific-White-Knight/kage)', ...(headers || {}) },
  });
  if (!res.ok) return null;
  const buffer = Buffer.from(await res.arrayBuffer());
  return imageCacheWriteBuffer(destRelative, buffer);
};

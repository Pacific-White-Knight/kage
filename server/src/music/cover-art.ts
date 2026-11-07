import { createHash } from 'crypto';
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { dataDirEnsure } from '../config/data-dir';

const toHex = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');

/**
 * Cover tint for the app's Now Playing: an average weighted by saturation, ignoring near-black and
 * near-white pixels, so black borders and white text don't win. Grey covers stay grey.
 */
export const coverTint = (rgb: Buffer): string => {
  let r = 0;
  let g = 0;
  let b = 0;
  let weight = 0;
  let pr = 0;
  let pg = 0;
  let pb = 0;
  for (let i = 0; i + 2 < rgb.length; i += 3) {
    const R = rgb[i];
    const G = rgb[i + 1];
    const B = rgb[i + 2];
    pr += R; pg += G; pb += B;
    const max = Math.max(R, G, B);
    const min = Math.min(R, G, B);
    if (max < 40 || min > 225) continue;
    const sat = max ? (max - min) / max : 0;
    const w = 0.05 + sat * sat;
    r += R * w; g += G * w; b += B * w; weight += w;
  }
  const pixels = rgb.length / 3;
  if (weight < pixels * 0.02) {
    return `#${toHex(pr / pixels)}${toHex(pg / pixels)}${toHex(pb / pixels)}`;
  }
  return `#${toHex(r / weight)}${toHex(g / weight)}${toHex(b / weight)}`;
};

/** Tint of an image file or buffer ('' when sharp can't read it). */
export const imageTint = async (input: string | Buffer): Promise<string> => {
  try {
    const { data } = await sharp(input).resize(32, 32, { fit: 'cover' }).removeAlpha().raw()
      .toBuffer({ resolveWithObject: true });
    return coverTint(data);
  } catch {
    return '';
  }
};

const sha1 = (data: Buffer) => createHash('sha1').update(data).digest('hex');

const extFor = (data: Buffer) => {
  if (data.length > 8 && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) return 'png';
  if (data.length > 12 && data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return 'jpg';
};

/** Album cover hashes, so every track of an album doesn't re-read the same file. */
const albumHashCache = new Map<string, string>();

const fileHash = (relative: string): string | null => {
  const cached = albumHashCache.get(relative);
  if (cached) return cached;
  try {
    const hash = sha1(fs.readFileSync(path.join(dataDirEnsure(), 'images', relative)));
    albumHashCache.set(relative, hash);
    return hash;
  } catch {
    return null;
  }
};

/**
 * A track's own embedded picture, stored only when it differs from its album's cover.
 * Content-addressed (`tracks/<ab>/<sha1>.<ext>`), so identical art across tracks is one file.
 * Returns null when the track should just use the album cover.
 */
export const trackArtStore = async (
  picture: Buffer | null,
  albumCoverPath: string | null,
): Promise<{ coverPath: string; coverColor: string } | null> => {
  if (!picture || picture.length < 100) return null;
  const hash = sha1(picture);
  if (albumCoverPath && fileHash(albumCoverPath) === hash) return null;
  const relative = `tracks/${hash.slice(0, 2)}/${hash}.${extFor(picture)}`;
  const dest = path.join(dataDirEnsure(), 'images', relative);
  if (!fs.existsSync(dest)) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const tmp = `${dest}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, picture);
    fs.renameSync(tmp, dest);
  }
  return { coverPath: relative, coverColor: await imageTint(picture) };
};

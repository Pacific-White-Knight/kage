import os from 'os';
import { envGet } from '../config/env';
import { WeightedLimit } from './limit';

/**
 * Reads of library files (spinning drives) are limited per physical drive, shared by every job:
 * more parallel readers on one hard disk make it seek between files and lower total throughput.
 * Work on our own caches (AppData, SSD) is not limited here, only by CPU.
 *
 * A read costs its file's bitrate: a USB hard disk serving several readers delivers ~50–70 MB/s
 * (one sequential reader gets ~180 MB/s), and a reader's demand grows with the bitrate. Measured
 * on the library drives with GPU frame decodes: 4K remuxes (~20–25 Mbit/s) peak at 3 at once
 * (4 is slower), while ~4 Mbit/s 1080p files still gain at 6.
 */
const envNumber = (name: string, fallback: number, min: number, max: number) => {
  const raw = Number(envGet(name));
  return Number.isFinite(raw) && raw >= min ? Math.min(max, raw) : fallback;
};

/** Mbit/s of source bitrate one drive streams at once. */
const DRIVE_BUDGET_MBPS = envNumber('DRIVE_MBPS', 80, 1, 10_000);
/** Reads one drive serves at once, however light. */
const READS_PER_DRIVE = Math.floor(envNumber('DRIVE_READS', 6, 1, 16));
/** Reads of a file whose bitrate is unknown: two at once, the old fixed limit. */
const UNKNOWN_WEIGHT = DRIVE_BUDGET_MBPS / 2;
/** Container headers only (ffprobe): a seek and a few hundred KB. */
export const DRIVE_HEADER_READ = 1;

const limits = new Map<string, WeightedLimit>();

/**
 * Which drive a path is on: the drive letter, or for a share of this machine (\\THIS-PC\Y\...)
 * the drive it shares, so the same disk reached two ways counts once. Other shares count per share.
 */
export const driveKeyOf = (filePath: string): string => {
  const letter = /^([a-z]):/i.exec(filePath);
  if (letter) return `${letter[1].toUpperCase()}:`;
  const unc = /^[\\/]{2}([^\\/]+)[\\/]+([^\\/]+)/.exec(filePath);
  if (unc) {
    const host = unc[1].toLowerCase();
    const share = unc[2];
    const local = host === os.hostname().toLowerCase() || host === 'localhost' || host === '127.0.0.1';
    if (local && /^[a-z]\$?$/i.test(share)) return `${share[0].toUpperCase()}:`;
    return `\\\\${host}\\${share.toLowerCase()}`;
  }
  return '/';
};

/** What reading a file through costs (its bitrate in Mbit/s), from the library row's size and duration. */
export const driveWeightOf = (source?: { size?: number | null; duration?: number | null } | null): number => {
  const size = Number(source?.size);
  const duration = Number(source?.duration);
  if (!(size > 0) || !(duration > 0)) return UNKNOWN_WEIGHT;
  return Math.max(DRIVE_HEADER_READ, (size * 8) / duration / 1e6);
};

/** Runs `work` (a read of `filePath`) once its drive has room for `weight` (see driveWeightOf). */
export const driveRead = <T>(filePath: string, work: () => Promise<T>, weight = UNKNOWN_WEIGHT): Promise<T> => {
  const key = driveKeyOf(filePath);
  let limit = limits.get(key);
  if (!limit) {
    limit = new WeightedLimit(DRIVE_BUDGET_MBPS, READS_PER_DRIVE);
    limits.set(key, limit);
  }
  return limit.run(weight, work);
};

export const driveLimitText = () => `${DRIVE_BUDGET_MBPS} Mbit/s and up to ${READS_PER_DRIVE} reads per drive`;

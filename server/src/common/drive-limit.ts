import os from 'os';
import { Limit } from './limit';

/**
 * Reads of library files (spinning drives) are limited per physical drive, shared by every job:
 * more parallel readers on one hard disk make it seek between files and lower total throughput.
 * Work on our own caches (AppData, SSD) is not limited here, only by CPU.
 */
const READS_PER_DRIVE = (() => {
  const raw = Number(process.env.MEDIA_NINJA_DRIVE_READS);
  return Number.isFinite(raw) && raw >= 1 ? Math.min(16, Math.floor(raw)) : 2;
})();

const limits = new Map<string, Limit>();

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

/** Runs `work` (a read of `filePath`) once its drive has a free read slot. */
export const driveRead = <T>(filePath: string, work: () => Promise<T>): Promise<T> => {
  const key = driveKeyOf(filePath);
  let limit = limits.get(key);
  if (!limit) {
    limit = new Limit(READS_PER_DRIVE);
    limits.set(key, limit);
  }
  return limit.run(work);
};

export const readsPerDrive = () => READS_PER_DRIVE;

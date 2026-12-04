import { Injectable, Logger } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';
import { pipeline } from 'stream/promises';
import zlib from 'zlib';
import { DataSource } from 'typeorm';
import { dataDirEnsure } from '../config/data-dir';

/** Backups kept in <data>/backups (the task's description promises the last 7). */
export const BACKUPS_KEPT = 7;
/** Pages copied per step: ~25 MB at SQLite's 4 KB pages, so the server keeps answering between steps. */
const PAGES_PER_STEP = 6400;
/** kage-<stamp>.sqlite.gz; before the rename to Kage they were media-ninja-<stamp>.sqlite.gz. */
const BACKUP_NAME = /^(?:kage|media-ninja)-(\d{4}-\d{2}-\d{2}-\d{6})\.sqlite\.gz$/;
const stampOfName = (name: string) => BACKUP_NAME.exec(name)?.[1] ?? '';

export interface IBackupResult {
  file: string;
  bytes: number;
  removed: number;
  message: string;
}

export const backupsDirGet = (): string => path.join(dataDirEnsure(), 'backups');

const stampOf = (date: Date) => {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
};

const sizeLabel = (bytes: number) => (bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(2)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`);

/**
 * Copies the live database with SQLite's online backup, which reads a consistent snapshot
 * (WAL included) while the server keeps writing. A plain file copy would miss what's still in
 * the -wal file and can catch the database mid-write. The snapshot is then gzipped (on libuv's
 * thread pool, so requests keep flowing); restore = gunzip it over kage.sqlite.
 */
@Injectable()
export class DbBackupService {
  private readonly logger = new Logger(DbBackupService.name);

  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async run(): Promise<IBackupResult> {
    const db = (this.dataSource.driver as unknown as { databaseConnection: Database.Database }).databaseConnection;
    const dir = backupsDirGet();
    fs.mkdirSync(dir, { recursive: true });
    const base = path.join(dir, `kage-${stampOf(new Date())}`);
    const file = `${base}.sqlite.gz`;
    // Both steps write temporary names: a crash midway never leaves a half backup that counts as one.
    const snapshot = `${base}.sqlite.partial`;
    const packing = `${file}.partial`;
    // The snapshot keeps the live database's WAL mode, so opening it to verify leaves -wal / -shm
    // files beside it (a read-only connection doesn't remove them on close).
    const tidy = () => {
      for (const temp of [snapshot, `${snapshot}-wal`, `${snapshot}-shm`, packing]) {
        try { fs.rmSync(temp, { force: true }); } catch { /* ignore */ }
      }
    };
    tidy();
    let rawBytes = 0;
    try {
      await db.backup(snapshot, { progress: () => PAGES_PER_STEP });
      this.verify(snapshot);
      rawBytes = fs.statSync(snapshot).size;
      await pipeline(fs.createReadStream(snapshot), zlib.createGzip({ level: 6 }), fs.createWriteStream(packing));
      fs.renameSync(packing, file);
    } finally {
      tidy();
    }
    const bytes = fs.statSync(file).size;
    const { kept, removed } = this.prune(dir);
    const message = `${sizeLabel(bytes)} · ${kept} backup${kept === 1 ? '' : 's'} kept`;
    this.logger.log(`Saved ${file} (${sizeLabel(rawBytes)} → ${message}${removed ? `, removed ${removed} older` : ''})`);
    return { file, bytes, removed, message };
  }

  /** The copy opens as a database and has the tables (a cheap check, not a full integrity scan). */
  private verify(file: string) {
    const copy = new Database(file, { readonly: true, fileMustExist: true });
    try {
      const row = copy.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'").get() as { n: number };
      if (!row?.n) throw new Error('The backup has no tables');
    } finally {
      copy.close();
    }
  }

  /** Keeps the newest BACKUPS_KEPT; only files this task named are touched. */
  private prune(dir: string): { kept: number; removed: number } {
    // Newest first by the time in the name (old and new prefixes sort apart alphabetically).
    const names = fs.readdirSync(dir).filter((entry) => BACKUP_NAME.test(entry))
      .sort((a, b) => stampOfName(b).localeCompare(stampOfName(a)));
    let removed = 0;
    for (const old of names.slice(BACKUPS_KEPT)) {
      try {
        fs.rmSync(path.join(dir, old), { force: true });
        removed += 1;
      } catch (err) {
        this.logger.warn(`Could not remove old backup ${old}: ${err instanceof Error ? err.message : err}`);
      }
    }
    return { kept: names.length - removed, removed };
  }
}

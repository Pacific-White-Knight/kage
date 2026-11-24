import { Injectable } from '@nestjs/common';
import { Subject } from 'rxjs';
import { InjectRepository } from '@nestjs/typeorm';
import fs from 'fs';
import path from 'path';
import { Repository } from 'typeorm';
import { DownloadIntake, DownloadPackage, DownloadPart } from '../entities';
import { archivePasswordList, downloadConfigRead } from './download-config';
import { hostLabelOf } from './url-extract';

export interface IDownloadPartDto {
  id: string;
  packageId: string;
  url: string;
  hostId: string | null;
  hostLabel: string;
  hostFileId: string | null;
  fileName: string | null;
  size: number | null;
  availability: DownloadPart['availability'];
  availabilityError: string | null;
  bytesDone: number;
  bytesTotal: number;
  status: DownloadPart['status'];
  percent: number;
}

export interface IDownloadPackageDto {
  id: string;
  name: string;
  source: DownloadPackage['source'];
  status: DownloadPackage['status'];
  destDir: string | null;
  error: string | null;
  extractPercent: number;
  /** Place in the extraction line (1 = next up); null unless the package waits in it. */
  extractPosition: number | null;
  archivePasswordSet: boolean;
  passwordTriedCount: number;
  onlineCount: number;
  offlineCount: number;
  unsupportedCount: number;
  checkingCount: number;
  uncheckedCount: number;
  parts: IDownloadPartDto[];
  createdAt: string;
}

export interface IDownloadOverallDto {
  bytesDone: number;
  bytesTotal: number;
  percent: number;
  bytesPerSecond: number;
  waitingChunks: number;
  etaSeconds: number | null;
  activePackages: number;
  activeChunks: number;
  packageLimit: number;
  chunkLimit: number;
}

export interface IDownloadProgressDto {
  overall: IDownloadOverallDto;
  packages: IDownloadPackageDto[];
  intake?: IDownloadIntakeDto[];
}

export interface IDownloadIntakeDto {
  id: string;
  sourcePath: string;
  destPath: string | null;
  proposedPath: string | null;
  status: DownloadIntake['status'];
  kind: DownloadIntake['kind'];
  title: string | null;
  tmdbId: number | null;
  seasonNumber: number | null;
  episodeNumber: number | null;
  episodeTitle: string | null;
  groupKey: string | null;
  error: string | null;
  filePercent: number;
  packageId: string | null;
  size: number;
  createdAt: string;
}

/** Packages waiting to be extracted, next one first (updatedAt: when each joined the line). */
export const extractLineOf = (rows: DownloadPackage[]): DownloadPackage[] => rows
  .filter((pkg) => pkg.status === 'extract_waiting')
  .sort((a, b) => new Date(a.updatedAt).getTime() - new Date(b.updatedAt).getTime());

const BYTE_STATUSES = new Set(['queued', 'downloading']);

export const partDto = (part: DownloadPart): IDownloadPartDto => {
  const total = part.bytesTotal || part.size || 0;
  return {
    id: part.id,
    packageId: part.packageId,
    url: part.url,
    hostId: part.hostId,
    hostLabel: hostLabelOf(part.hostId),
    hostFileId: part.hostFileId,
    fileName: part.fileName,
    size: part.size,
    availability: part.availability,
    availabilityError: part.availabilityError,
    bytesDone: part.bytesDone,
    bytesTotal: total,
    status: part.status,
    percent: total > 0 ? Math.min(100, Math.round((part.bytesDone / total) * 100)) : 0,
  };
};

export const packageNameOf = (pkg: DownloadPackage): string => {
  const named = pkg.parts?.find((part) => part.fileName)?.fileName;
  if (named) return named.replace(/\.(part\d+|r\d{2}|7z\.\d{3})$/i, '');
  const count = pkg.parts?.length || 0;
  return count === 1 ? '1 link' : `${count} links`;
};

export const packageDto = (pkg: DownloadPackage, extractPosition: number | null = null): IDownloadPackageDto => {
  const parts = (pkg.parts || []).map(partDto);
  const count = (availability: DownloadPart['availability']) => parts.filter((part) => part.availability === availability).length;
  return {
    id: pkg.id,
    name: packageNameOf(pkg),
    source: pkg.source,
    status: pkg.status,
    destDir: pkg.destDir,
    error: pkg.error,
    extractPercent: pkg.extractPercent || 0,
    extractPosition,
    archivePasswordSet: Boolean(pkg.archivePassword),
    passwordTriedCount: archivePasswordList().length,
    onlineCount: count('online'),
    offlineCount: count('offline'),
    unsupportedCount: count('unsupported'),
    checkingCount: count('checking'),
    uncheckedCount: count('unchecked'),
    parts,
    createdAt: pkg.createdAt instanceof Date ? pkg.createdAt.toISOString() : String(pkg.createdAt),
  };
};

const pathUnder = (filePath: string, dir: string) => {
  const rel = path.relative(path.resolve(dir), path.resolve(filePath));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
};

const fileSizeOf = (filePath: string | null) => {
  if (!filePath) return 0;
  try {
    return fs.existsSync(filePath) ? fs.statSync(filePath).size : 0;
  } catch {
    return 0;
  }
};

export const intakeDto = (row: DownloadIntake, packageId: string | null = null): IDownloadIntakeDto => ({
  id: row.id,
  sourcePath: row.sourcePath,
  destPath: row.destPath,
  proposedPath: row.proposedPath,
  status: row.status,
  kind: row.kind,
  title: row.title,
  tmdbId: row.tmdbId ?? null,
  seasonNumber: row.seasonNumber ?? null,
  episodeNumber: row.episodeNumber ?? null,
  episodeTitle: row.episodeTitle,
  groupKey: row.groupKey,
  error: row.error,
  filePercent: row.filePercent || 0,
  packageId,
  size: fileSizeOf(row.status === 'copied' && row.destPath ? row.destPath : row.sourcePath),
  createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
});

const pkgPartial = (pkg: DownloadPackage) =>
  (pkg.parts || []).some((part) => (part.bytesDone || 0) > 0);

const pkgBytes = (pkg: DownloadPackage) => {
  let done = 0;
  let total = 0;
  for (const part of pkg.parts || []) {
    const size = part.bytesTotal || part.size || 0;
    done += part.bytesDone || 0;
    total += size;
  }
  return { done, total };
};

@Injectable()
export class DownloadProgressService {
  readonly progress$ = new Subject<IDownloadProgressDto>();
  private last: IDownloadProgressDto | null = null;
  private activeChunks = 0;
  private emitAt = 0;
  private speedBytes = 0;
  private speedAt = 0;
  private bytesPerSecond = 0;

  constructor(
    @InjectRepository(DownloadPackage) private readonly packages: Repository<DownloadPackage>,
    @InjectRepository(DownloadIntake) private readonly intake: Repository<DownloadIntake>,
  ) {}

  chunkAdjust(delta: number) {
    this.activeChunks = Math.max(0, this.activeChunks + delta);
  }

  chunksGet() {
    return this.activeChunks;
  }

  snapshotGet(): IDownloadProgressDto | null {
    return this.last;
  }

  async emit(force = false) {
    const now = Date.now();
    if (!force && now - this.emitAt < 250) return;
    this.emitAt = now;
    const rows = await this.packages.find({ relations: ['parts'], order: { createdAt: 'DESC' } });
    const intake = await this.intake.find({ order: { createdAt: 'DESC' }, take: 80 });
    const dto = this.fromRows(rows, intake);
    this.last = dto;
    this.progress$.next(dto);
  }

  fromRows(rows: DownloadPackage[], intakeRows: DownloadIntake[] = []): IDownloadProgressDto {
    const cfg = downloadConfigRead();
    const line = new Map(extractLineOf(rows).map((pkg, index) => [pkg.id, index + 1]));
    const packages = rows.map((pkg) => packageDto(pkg, line.get(pkg.id) ?? null));
    const live = rows.filter((pkg) => BYTE_STATUSES.has(pkg.status) || (pkg.status === 'collected' && pkgPartial(pkg)));
    let bytesDone = 0;
    let bytesTotal = 0;
    for (const pkg of live) {
      const bytes = pkgBytes(pkg);
      bytesDone += bytes.done;
      bytesTotal += bytes.total;
    }
    let waitingChunks = 0;
    for (const pkg of rows) {
      const parts = pkg.parts || [];
      if (pkg.status === 'queued') {
        waitingChunks += parts.filter((part) => part.status !== 'done').length;
      } else if (pkg.status === 'downloading') {
        waitingChunks += parts.filter((part) => part.status !== 'downloading' && part.status !== 'done').length;
      }
    }
    const now = Date.now();
    if (bytesDone < this.speedBytes || !this.speedAt) {
      this.bytesPerSecond = 0;
      this.speedBytes = bytesDone;
      this.speedAt = now;
    } else {
      const dt = (now - this.speedAt) / 1000;
      if (dt >= 0.4) {
        this.bytesPerSecond = Math.max(0, (bytesDone - this.speedBytes) / dt);
        this.speedBytes = bytesDone;
        this.speedAt = now;
      }
    }
    if (!live.some((pkg) => pkg.status === 'downloading')) this.bytesPerSecond = 0;
    const remain = Math.max(0, bytesTotal - bytesDone);
    return {
      overall: {
        bytesDone,
        bytesTotal,
        percent: bytesTotal > 0 ? Math.min(100, Math.round((bytesDone / bytesTotal) * 1000) / 10) : 0,
        bytesPerSecond: this.bytesPerSecond,
        waitingChunks,
        etaSeconds: this.bytesPerSecond > 0 && remain > 0 ? remain / this.bytesPerSecond : null,
        activePackages: rows.filter((pkg) => pkg.status === 'downloading').length,
        activeChunks: this.activeChunks,
        packageLimit: cfg.packageLimit,
        chunkLimit: cfg.chunkLimit,
      },
      packages,
      intake: intakeRows.map((row) => {
        const pkg = rows.find((item) => item.destDir && pathUnder(row.sourcePath, item.destDir));
        return intakeDto(row, pkg?.id ?? null);
      }),
    };
  }
}

import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { ActivityLogService } from '../activity/activity-log.service';
import { mapPool } from '../common/limit';
import { secretMask } from '../config/app-config';
import { DownloadIntake, DownloadPackage, DownloadPart } from '../entities';
import { downloadsDirGet } from '../config/data-dir';
import {
  archivePasswordAdd,
  archivePasswordRemove,
  downloadAccountGet,
  downloadAccountSave,
  downloadConfigRead,
  downloadConfigWrite,
} from './download-config';
import { DownloadPoolService } from './download-pool.service';
import { DownloadProgressService, IDownloadIntakeDto, IDownloadProgressDto, packageDto } from './download-progress.service';
import { ExtractService } from './extract.service';
import { InboxService } from './inbox.service';
import { HostAuthError } from './hosts/host-adapter';
import { HostRegistry } from './hosts/host-registry';
import { HostSessionService } from './hosts/host-session.service';
import { RapidgatorAdapter } from './hosts/rapidgator';
import { hostUrlMatch, hostUrlsFromText, IHostUrl, packageKeyFromHits } from './url-extract';

const CHECK_CONCURRENCY = 4;
const LIVE_STATUSES: DownloadPackage['status'][] = [
  'checking', 'incomplete', 'collected', 'queued', 'downloading', 'extract_waiting', 'extracting',
];
/** Waiting for or in the download or the extraction line. */
const QUEUE_STATUSES: DownloadPackage['status'][] = ['queued', 'downloading', 'extract_waiting', 'extracting'];

@Injectable()
export class DownloadService implements OnModuleInit {
  private readonly logger = new Logger(DownloadService.name);

  constructor(
    @InjectRepository(DownloadPackage) private readonly packages: Repository<DownloadPackage>,
    @InjectRepository(DownloadPart) private readonly parts: Repository<DownloadPart>,
    @InjectRepository(DownloadIntake) private readonly intake: Repository<DownloadIntake>,
    private readonly hosts: HostRegistry,
    private readonly sessions: HostSessionService,
    private readonly pool: DownloadPoolService,
    private readonly progress: DownloadProgressService,
    private readonly extract: ExtractService,
    private readonly inbox: InboxService,
    private readonly activity: ActivityLogService,
  ) {}

  onModuleInit() {
    void this.progress.emit(true);
  }

  async snapshot(): Promise<{ packages: ReturnType<typeof packageDto>[]; progress: IDownloadProgressDto; intake: IDownloadIntakeDto[] }> {
    const rows = await this.packages.find({ relations: ['parts'], order: { createdAt: 'DESC' } });
    const intake = await this.intake.find({ order: { createdAt: 'DESC' }, take: 80 });
    const progress = this.progress.fromRows(rows, intake);
    return { packages: progress.packages, progress, intake: progress.intake || [] };
  }

  async settingsGet() {
    const cfg = downloadConfigRead();
    const hosts = this.hosts.list();
    const bin = await this.extract.sevenZipFind();
    const version = await this.extract.sevenZipVersion();
    return {
      downloadDir: cfg.downloadDir,
      defaultDownloadDir: downloadsDirGet(),
      moviesDir: cfg.moviesDir,
      tvDir: cfg.tvDir,
      musicDir: cfg.musicDir,
      packageLimit: cfg.packageLimit,
      chunkLimit: cfg.chunkLimit,
      sevenZipPath: cfg.sevenZipPath,
      sevenZipFound: Boolean(bin),
      sevenZipVersion: version,
      archivePasswords: cfg.archivePasswords,
      hosts: hosts.map((host) => ({ id: host.id, label: host.label })),
      accounts: hosts.map((host) => {
        const account = downloadAccountGet(host.id);
        return {
          hostId: host.id,
          label: host.label,
          username: account?.username || '',
          passwordMasked: secretMask(account?.password || ''),
          configured: Boolean(account),
        };
      }),
    };
  }

  settingsSave(body: {
    downloadDir?: string;
    moviesDir?: string;
    tvDir?: string;
    musicDir?: string;
    packageLimit?: number;
    chunkLimit?: number;
    sevenZipPath?: string;
  }) {
    const patch: Parameters<typeof downloadConfigWrite>[0] = {};
    if (body.downloadDir !== undefined) patch.downloadDir = body.downloadDir.trim();
    if (body.moviesDir !== undefined) patch.moviesDir = body.moviesDir.trim();
    if (body.tvDir !== undefined) patch.tvDir = body.tvDir.trim();
    if (body.musicDir !== undefined) patch.musicDir = body.musicDir.trim();
    if (body.packageLimit !== undefined) patch.packageLimit = body.packageLimit;
    if (body.chunkLimit !== undefined) patch.chunkLimit = body.chunkLimit;
    if (body.sevenZipPath !== undefined) patch.sevenZipPath = body.sevenZipPath.trim();
    downloadConfigWrite(patch);
    this.extract.cacheClear();
    this.pool.limitsSync();
    this.inbox.kick();
    return this.settingsGet();
  }

  accountSave(hostId: string, body: { username?: string; password?: string }) {
    const adapter = this.hosts.byId(hostId);
    if (!adapter) throw new NotFoundException('Unknown host');
    downloadAccountSave(hostId, body.username || '', body.password);
    this.sessions.invalidate(hostId);
    return this.settingsGet();
  }

  async accountTest(hostId: string, body: { username?: string; password?: string; code?: string }) {
    const adapter = this.hosts.byId(hostId);
    if (!adapter) throw new NotFoundException('Unknown host');
    if (body.username || body.password) {
      downloadAccountSave(hostId, body.username || '', body.password);
      this.sessions.invalidate(hostId);
    }
    try {
      const session = await this.sessions.sessionGet(adapter, body.code);
      if (adapter instanceof RapidgatorAdapter) {
        const info = await adapter.userInfo(session);
        return {
          ok: true,
          message: `${adapter.label} signed in`,
          needsCode: false,
          premium: info.premium,
          premiumUntil: info.premiumUntil,
          trafficLeft: info.trafficLeft,
        };
      }
      return { ok: true, message: `${adapter.label} signed in`, needsCode: false };
    } catch (err) {
      const needsCode = err instanceof HostAuthError && err.needsCode;
      return { ok: false, message: err instanceof Error ? err.message : String(err), needsCode };
    }
  }

  passwordAdd(password: string) {
    archivePasswordAdd(password);
    return this.settingsGet();
  }

  passwordRemove(index: number) {
    archivePasswordRemove(index);
    return this.settingsGet();
  }

  intakePropose(id: string, body: { title?: string; year?: number | null; destPath?: string }) {
    return this.inbox.filePropose(id, body);
  }

  intakeFile(id: string, destPath?: string) {
    return this.inbox.fileApply(id, destPath);
  }

  intakeSkip(id: string) {
    return this.inbox.fileSkip(id);
  }

  intakeDismiss(id: string) {
    return this.inbox.fileDismiss(id);
  }

  intakeGroupPropose(id: string, body: { title?: string; year?: number | null; tmdbId?: number | null }) {
    return this.inbox.groupPropose(id, body);
  }

  intakeGroupFile(id: string) {
    return this.inbox.groupFile(id);
  }

  intakeGroupSkip(id: string) {
    return this.inbox.groupSkip(id);
  }

  intakeGroupDismiss(id: string) {
    return this.inbox.groupDismiss(id);
  }

  inboxScan() {
    return this.inbox.scanNow();
  }

  async packageAdd(body: { text?: string; urls?: string[]; source?: 'paste' | 'clipboard'; archivePassword?: string }) {
    const hits = this.hitsFrom(body);
    if (!hits.length) throw new BadRequestException('No file-host links found');
    const urlKey = packageKeyFromHits(hits);
    const existing = await this.packages.findOne({
      where: { urlKey, status: In(LIVE_STATUSES) },
      relations: ['parts'],
    });
    if (existing) {
      return { package: packageDto(existing), created: false, partCount: existing.parts.length };
    }
    const pkg = this.packages.create({
      source: body.source === 'clipboard' ? 'clipboard' : 'paste',
      status: 'checking',
      destDir: null,
      error: null,
      extractPercent: 0,
      archivePassword: body.archivePassword?.trim() || null,
      urlKey,
      parts: hits.map((hit) => {
        const adapter = hit.hostId ? this.hosts.byId(hit.hostId) : null;
        const hostName = hit.hostId ? hit.hostId.charAt(0).toUpperCase() + hit.hostId.slice(1) : 'this host';
        return this.parts.create({
          url: hit.url,
          hostId: hit.hostId,
          hostFileId: hit.fileId,
          fileName: null,
          size: null,
          availability: adapter ? 'checking' : 'unsupported',
          availabilityError: adapter ? null : `No adapter for ${hostName} yet`,
          bytesDone: 0,
          bytesTotal: 0,
          status: 'queued',
          path: null,
        });
      }),
    });
    const saved = await this.packages.save(pkg);
    this.activity.push('info', 'Download', `Added ${saved.parts.length} link(s)`);
    void this.checkRun(saved.id);
    await this.progress.emit(true);
    return { package: packageDto(saved), created: true, partCount: saved.parts.length };
  }

  async packageStart(id: string) {
    const pkg = await this.packageGet(id);
    if (QUEUE_STATUSES.includes(pkg.status)) return packageDto(pkg);
    if (pkg.parts.some((part) => part.availability !== 'online')) {
      throw new BadRequestException('Every link must be online before starting');
    }
    pkg.status = 'queued';
    pkg.error = null;
    pkg.updatedAt = new Date();
    await this.packages.save(pkg);
    await this.progress.emit(true);
    this.pool.kick();
    return packageDto(pkg);
  }

  async packageCancel(id: string) {
    const pkg = await this.packageGet(id);
    const running = this.pool.cancel(id);
    if (!running && QUEUE_STATUSES.includes(pkg.status)) {
      for (const part of pkg.parts) {
        if (part.status === 'downloading') part.status = 'queued';
      }
      pkg.status = 'collected';
      pkg.error = 'Stopped';
      pkg.updatedAt = new Date();
      await this.packages.save(pkg);
      await this.progress.emit(true);
    }
    return { ok: true };
  }

  async packageRecheck(id: string) {
    const pkg = await this.packageGet(id);
    if (QUEUE_STATUSES.includes(pkg.status) && pkg.status !== 'queued') {
      throw new BadRequestException('Stop the download before rechecking');
    }
    pkg.status = 'checking';
    pkg.error = null;
    pkg.updatedAt = new Date();
    for (const part of pkg.parts) {
      const adapter = part.hostId ? this.hosts.byId(part.hostId) : null;
      if (!adapter) {
        part.availability = 'unsupported';
        const hostName = part.hostId ? part.hostId.charAt(0).toUpperCase() + part.hostId.slice(1) : 'this host';
        part.availabilityError = part.availabilityError || `No adapter for ${hostName} yet`;
        continue;
      }
      part.availability = 'checking';
      part.availabilityError = null;
    }
    await this.packages.save(pkg);
    await this.progress.emit(true);
    void this.checkRun(pkg.id);
    return packageDto(pkg);
  }

  async packagePassword(id: string, password: string) {
    const pkg = await this.packageGet(id);
    const value = password.trim();
    if (!value) throw new BadRequestException('Password is required');
    pkg.archivePassword = value;
    await this.packages.save(pkg);
    if (pkg.status === 'needs_password' || pkg.parts.every((part) => part.status === 'done')) {
      await this.pool.extractEnqueue(pkg.id);
    }
    await this.progress.emit(true);
    return packageDto(await this.packageGet(id));
  }

  async packageDelete(id: string) {
    const pkg = await this.packages.findOne({ where: { id }, relations: ['parts'] });
    if (!pkg) {
      await this.progress.emit(true);
      return { ok: true };
    }
    this.pool.cancel(id);
    await this.inbox.dismissForPackage(pkg.destDir);
    await this.packages.remove(pkg);
    await this.progress.emit(true);
    return { ok: true };
  }

  async partDelete(packageId: string, partId: string) {
    const pkg = await this.packageGet(packageId);
    if (QUEUE_STATUSES.includes(pkg.status) && pkg.status !== 'queued') {
      throw new BadRequestException('Stop the download before removing a link');
    }
    const part = pkg.parts.find((row) => row.id === partId);
    if (!part) throw new NotFoundException('Link not found');
    await this.parts.remove(part);
    const next = await this.packages.findOne({ where: { id: packageId }, relations: ['parts'] });
    if (!next || !next.parts.length) {
      if (next) await this.packages.remove(next);
      await this.progress.emit(true);
      return { ok: true, package: null };
    }
    next.status = this.statusFromParts(next.parts);
    next.updatedAt = new Date();
    await this.packages.save(next);
    await this.progress.emit(true);
    return { ok: true, package: packageDto(next) };
  }

  async sevenZipStatus() {
    const bin = await this.extract.sevenZipFind();
    const version = await this.extract.sevenZipVersion();
    return { found: Boolean(bin), path: bin, version };
  }

  private hitsFrom(body: { text?: string; urls?: string[] }): IHostUrl[] {
    if (Array.isArray(body.urls) && body.urls.length) {
      return body.urls.map((url) => hostUrlMatch(url)).filter((hit) => hit.url);
    }
    return hostUrlsFromText(body.text || '');
  }

  private async packageGet(id: string): Promise<DownloadPackage> {
    const pkg = await this.packages.findOne({ where: { id }, relations: ['parts'] });
    if (!pkg) throw new NotFoundException('Package not found');
    return pkg;
  }

  private async checkRun(id: string) {
    const pkg = await this.packages.findOne({ where: { id }, relations: ['parts'] });
    if (!pkg) return;
    try {
      await mapPool(pkg.parts, CHECK_CONCURRENCY, async (part) => {
        await this.partCheck(part);
      });
      const fresh = await this.packages.findOne({ where: { id }, relations: ['parts'] });
      if (!fresh) return;
      fresh.status = this.statusFromParts(fresh.parts);
      fresh.error = fresh.status === 'incomplete' ? 'One or more links are offline' : null;
      fresh.updatedAt = new Date();
      await this.packages.save(fresh);
      await this.progress.emit(true);
    } catch (err) {
      this.logger.warn(`Link check failed: ${err instanceof Error ? err.message : err}`);
      pkg.status = 'incomplete';
      pkg.error = err instanceof Error ? err.message : String(err);
      await this.packages.save(pkg);
      await this.progress.emit(true);
    }
  }

  private async partCheck(part: DownloadPart) {
    if (!part.hostId || !part.hostFileId) {
      part.availability = 'unsupported';
      part.availabilityError = part.availabilityError || 'No provider for this URL';
      await this.parts.save(part);
      return;
    }
    const adapter = this.hosts.byId(part.hostId);
    if (!adapter) {
      part.availability = 'unsupported';
      const hostName = part.hostId.charAt(0).toUpperCase() + part.hostId.slice(1);
      part.availabilityError = `No adapter for ${hostName} yet`;
      await this.parts.save(part);
      return;
    }
    if (!downloadAccountGet(adapter.id)) {
      part.availability = 'unchecked';
      part.availabilityError = `Save a ${adapter.label} account in Downloader settings`;
      await this.parts.save(part);
      return;
    }
    try {
      const session = await this.sessions.sessionGet(adapter);
      const info = await adapter.fileInfo(session, part.url, part.hostFileId);
      part.fileName = info.name || part.fileName;
      part.size = info.size ?? part.size;
      part.bytesTotal = info.size || part.bytesTotal || 0;
      part.availability = info.online ? 'online' : 'offline';
      part.availabilityError = info.online ? null : (info.error || 'Offline');
    } catch (err) {
      if (err instanceof HostAuthError) {
        part.availability = 'unchecked';
        part.availabilityError = err.message;
        this.sessions.invalidate(adapter.id);
      } else {
        part.availability = 'offline';
        part.availabilityError = err instanceof Error ? err.message : String(err);
      }
    }
    await this.parts.save(part);
    await this.progress.emit();
  }

  private statusFromParts(parts: DownloadPart[]): DownloadPackage['status'] {
    if (parts.some((part) => part.availability === 'checking')) return 'checking';
    if (parts.every((part) => part.availability === 'online')) return 'collected';
    return 'incomplete';
  }
}

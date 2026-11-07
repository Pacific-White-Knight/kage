import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import fs from 'fs';
import path from 'path';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { In, Repository } from 'typeorm';
import { ActivityLogService } from '../activity/activity-log.service';
import { sleep } from '../common/limit';
import { DownloadPackage, DownloadPart } from '../entities';
import { archivePasswordList, archivePasswordRemember, downloadConfigRead } from './download-config';
import { DownloadProgressService } from './download-progress.service';
import { ExtractService } from './extract.service';
import { HostAuthError } from './hosts/host-adapter';
import { HostRegistry } from './hosts/host-registry';
import { HostSessionService } from './hosts/host-session.service';

class SlotGate {
  active = 0;
  constructor(public max: number) {}
  tryEnter(): boolean {
    if (this.active >= this.max) return false;
    this.active += 1;
    return true;
  }
  leave() {
    this.active = Math.max(0, this.active - 1);
  }
  setMax(n: number) {
    this.max = Math.max(1, n);
  }
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) MediaNinja/0.1';

@Injectable()
export class DownloadPoolService implements OnModuleInit {
  private readonly logger = new Logger(DownloadPoolService.name);
  private readonly packagesBusy = new Set<string>();
  private readonly aborts = new Map<string, AbortController>();
  private packageSlots = new SlotGate(5);
  private chunkSlots = new SlotGate(20);

  constructor(
    @InjectRepository(DownloadPackage) private readonly packages: Repository<DownloadPackage>,
    @InjectRepository(DownloadPart) private readonly parts: Repository<DownloadPart>,
    private readonly hosts: HostRegistry,
    private readonly sessions: HostSessionService,
    private readonly extract: ExtractService,
    private readonly progress: DownloadProgressService,
    private readonly activity: ActivityLogService,
  ) {}

  onModuleInit() {
    this.limitsSync();
    void this.recoverOrphans()
      .then(() => this.recoverPlainFiles())
      .then(() => this.tick());
    setInterval(() => { void this.tick(); }, 1000);
  }

  limitsSync() {
    const cfg = downloadConfigRead();
    this.packageSlots.setMax(cfg.packageLimit);
    this.chunkSlots.setMax(cfg.chunkLimit);
  }

  cancel(id: string): boolean {
    const running = this.packagesBusy.has(id);
    this.aborts.get(id)?.abort();
    return running;
  }

  private async recoverOrphans() {
    const stuck = await this.packages.find({
      where: { status: In(['downloading', 'extracting']) },
      relations: ['parts'],
    });
    if (!stuck.length) return;
    for (const pkg of stuck) {
      for (const part of pkg.parts || []) {
        if (part.status === 'downloading') part.status = 'queued';
      }
      pkg.status = 'queued';
      pkg.error = null;
      pkg.updatedAt = new Date();
      await this.packages.save(pkg);
    }
    this.logger.log(`Resumed ${stuck.length} package(s) left mid-transfer after restart`);
    await this.progress.emit(true);
  }

  private async recoverPlainFiles() {
    const failed = await this.packages.find({
      where: { status: 'failed' },
      relations: ['parts'],
    });
    let fixed = 0;
    for (const pkg of failed) {
      const parts = pkg.parts || [];
      if (!parts.length || parts.some((part) => part.status !== 'done')) continue;
      const files = parts
        .map((part) => part.path)
        .filter((file): file is string => Boolean(file && fs.existsSync(file)));
      if (!files.length || this.extract.archiveLead(files)) continue;
      pkg.status = 'extracted';
      pkg.extractPercent = 100;
      pkg.error = null;
      pkg.updatedAt = new Date();
      await this.packages.save(pkg);
      fixed += 1;
    }
    if (fixed) {
      this.logger.log(`Marked ${fixed} finished non-archive package(s) as extracted`);
      await this.progress.emit(true);
    }
  }

  kick() {
    void this.tick();
  }

  private async tick() {
    this.limitsSync();
    const queued = await this.packages.find({
      where: { status: 'queued' },
      relations: ['parts'],
      order: { createdAt: 'ASC' },
    });
    for (const pkg of queued) {
      if (this.packagesBusy.has(pkg.id)) continue;
      if (!this.packageSlots.tryEnter()) break;
      this.packagesBusy.add(pkg.id);
      void this.packageRun(pkg.id).finally(() => {
        this.packagesBusy.delete(pkg.id);
        this.packageSlots.leave();
        this.aborts.delete(pkg.id);
        void this.progress.emit(true);
        void this.tick();
      });
    }
  }

  private async packageRun(id: string) {
    const abort = new AbortController();
    this.aborts.set(id, abort);
    const pkg = await this.packages.findOne({ where: { id }, relations: ['parts'] });
    if (!pkg) return;
    try {
      const cfg = downloadConfigRead();
      const dest = pkg.destDir || path.join(cfg.downloadDir, `${id.slice(0, 8)}`);
      fs.mkdirSync(dest, { recursive: true });
      pkg.destDir = dest;
      pkg.status = 'downloading';
      pkg.error = null;
      pkg.updatedAt = new Date();
      await this.packages.save(pkg);
      this.activity.push('info', 'Download', `Downloading ${pkg.parts.length} file(s)`);
      await this.progress.emit(true);

      const pending = pkg.parts.filter((part) => part.status !== 'done');
      await Promise.all(pending.map((part) => this.partDownload(pkg, part, abort.signal)));
      if (abort.signal.aborted) {
        await this.mark(pkg, 'collected', 'Stopped');
        return;
      }
      const failed = pkg.parts.filter((part) => part.status === 'failed');
      if (failed.length) {
        await this.mark(pkg, 'failed', failed[0].availabilityError || 'A file failed to download');
        return;
      }
      await this.extractRun(pkg, abort.signal);
    } catch (err) {
      if (abort.signal.aborted) {
        await this.mark(pkg, 'collected', 'Stopped');
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error(message);
      await this.mark(pkg, 'failed', message);
    }
  }

  async extractRun(idOrPkg: string | DownloadPackage, signal?: AbortSignal) {
    const pkg = typeof idOrPkg === 'string'
      ? await this.packages.findOne({ where: { id: idOrPkg }, relations: ['parts'] })
      : idOrPkg;
    if (!pkg) return;
    const dest = pkg.destDir;
    if (!dest) {
      await this.mark(pkg, 'failed', 'No download folder for this package');
      return;
    }
    const files = (pkg.parts || [])
      .map((part) => part.path)
      .filter((file): file is string => Boolean(file && fs.existsSync(file)));
    const lead = this.extract.archiveLead(files);
    if (!lead) {
      pkg.status = 'extracted';
      pkg.extractPercent = 100;
      pkg.error = null;
      pkg.updatedAt = new Date();
      await this.packages.save(pkg);
      this.activity.push('info', 'Download', 'No archive to extract');
      await this.progress.emit(true);
      return;
    }
    pkg.status = 'extracting';
    pkg.extractPercent = 0;
    pkg.error = null;
    pkg.updatedAt = new Date();
    await this.packages.save(pkg);
    await this.progress.emit(true);
    const passwords = [pkg.archivePassword || '', ...archivePasswordList()].filter(Boolean);
    const result = await this.extract.extract(lead, dest, passwords, (pct) => {
      pkg.extractPercent = pct;
      void this.packages.update(pkg.id, { extractPercent: pct });
      void this.progress.emit();
    }, signal);
    if (signal?.aborted) {
      await this.mark(pkg, 'collected', 'Stopped');
      return;
    }
    if (result.ok) {
      if (result.password) archivePasswordRemember(result.password);
      else if (pkg.archivePassword) archivePasswordRemember(pkg.archivePassword);
      pkg.status = 'extracted';
      pkg.extractPercent = 100;
      pkg.error = null;
      pkg.updatedAt = new Date();
      await this.packages.save(pkg);
      this.activity.push('info', 'Download', 'Extracted archive');
      await this.progress.emit(true);
      return;
    }
    if (result.needsPassword) {
      pkg.status = 'needs_password';
      pkg.error = result.error || 'Archive needs a password';
      pkg.updatedAt = new Date();
      await this.packages.save(pkg);
      await this.progress.emit(true);
      return;
    }
    await this.mark(pkg, 'failed', result.error || 'Extract failed');
  }

  private async partDownload(pkg: DownloadPackage, part: DownloadPart, signal: AbortSignal) {
    while (!this.chunkSlots.tryEnter()) {
      if (signal.aborted) return;
      await sleep(200);
    }
    this.progress.chunkAdjust(1);
    try {
      if (!part.hostId || !part.hostFileId) {
        part.status = 'failed';
        part.availabilityError = 'Unsupported host';
        await this.parts.save(part);
        return;
      }
      const adapter = this.hosts.byId(part.hostId);
      if (!adapter) {
        part.status = 'failed';
        part.availabilityError = 'Unknown host';
        await this.parts.save(part);
        return;
      }
      part.status = 'downloading';
      await this.parts.save(part);
      await this.progress.emit(true);
      const session = await this.sessions.sessionGet(adapter);
      const destDir = pkg.destDir!;
      const name = this.fileNameSafe(part.fileName || part.hostFileId);
      const dest = path.join(destDir, name);
      const tmp = `${dest}.part`;
      let tries = 0;
      while (tries < 3) {
        tries += 1;
        try {
          const direct = await adapter.directUrl(session, part.hostFileId);
          await this.streamToFile(part, direct, dest, tmp, signal);
          return;
        } catch (err) {
          if (signal.aborted) return;
          if (err instanceof HostAuthError) {
            this.sessions.invalidate(adapter.id);
          }
          if (tries >= 3) throw err;
          await sleep(1500 * tries);
        }
      }
    } catch (err) {
      if (signal.aborted) return;
      part.status = 'failed';
      part.availabilityError = err instanceof Error ? err.message : String(err);
      await this.parts.save(part);
    } finally {
      this.chunkSlots.leave();
      this.progress.chunkAdjust(-1);
      await this.progress.emit(true);
    }
  }

  private async streamToFile(part: DownloadPart, url: string, dest: string, tmp: string, signal: AbortSignal) {
    const existing = fs.existsSync(tmp) ? fs.statSync(tmp).size : 0;
    const headers: Record<string, string> = { 'User-Agent': UA, Accept: '*/*' };
    if (existing > 0) headers.Range = `bytes=${existing}-`;
    const res = await fetch(url, { headers, signal, redirect: 'follow' });
    if (res.status === 416) {
      if (fs.existsSync(tmp)) fs.renameSync(tmp, dest);
      part.status = 'done';
      part.path = dest;
      part.bytesDone = part.bytesTotal || part.size || existing;
      await this.parts.save(part);
      return;
    }
    if (!res.ok) throw new Error(`Download HTTP ${res.status}`);
    const totalHeader = Number(res.headers.get('content-length') || 0);
    const resumed = res.status === 206;
    if (!resumed && existing > 0 && fs.existsSync(tmp)) fs.unlinkSync(tmp);
    const startAt = resumed ? existing : 0;
    const knownTotal = resumed && totalHeader ? startAt + totalHeader : (totalHeader || part.size || 0);
    part.bytesTotal = knownTotal;
    part.bytesDone = startAt;
    await this.parts.save(part);

    const file = fs.createWriteStream(tmp, { flags: resumed ? 'a' : 'w' });
    if (!res.body) throw new Error('Empty download body');
    const node = Readable.fromWeb(res.body as import('stream/web').ReadableStream<Uint8Array>);
    let lastSave = 0;
    node.on('data', (buf: Buffer) => {
      part.bytesDone += buf.length;
      if (Date.now() - lastSave < 400) return;
      lastSave = Date.now();
      void this.parts.update(part.id, { bytesDone: part.bytesDone, bytesTotal: part.bytesTotal });
      void this.progress.emit();
    });
    const onAbort = () => { node.destroy(); file.destroy(); };
    signal.addEventListener('abort', onAbort);
    try {
      await pipeline(node, file);
    } finally {
      signal.removeEventListener('abort', onAbort);
    }
    fs.renameSync(tmp, dest);
    part.status = 'done';
    part.path = dest;
    part.bytesDone = fs.statSync(dest).size;
    part.bytesTotal = part.bytesDone;
    await this.parts.save(part);
  }

  private fileNameSafe(name: string) {
    const base = path.basename(name).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '');
    return base || 'file';
  }

  private async mark(pkg: DownloadPackage, status: DownloadPackage['status'], error: string | null) {
    pkg.status = status;
    pkg.error = error;
    pkg.updatedAt = new Date();
    await this.packages.save(pkg);
    if (status === 'failed') this.activity.push('error', 'Download', error || 'Failed');
    else if (error === 'Stopped') this.activity.push('info', 'Download', 'Download stopped');
    await this.progress.emit(true);
  }
}

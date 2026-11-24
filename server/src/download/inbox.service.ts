import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import fs from 'fs';
import path from 'path';
import { In, Repository } from 'typeorm';
import { ActivityLogService } from '../activity/activity-log.service';
import { VIDEO_EXTENSIONS } from '../common/enums';
import { DownloadIntake, DownloadPackage, LibraryRoot } from '../entities';
import { IParsedEpisode, mediaPathParse, titleNormalize } from '../metadata/filename-parser';
import { ITmdbEpisode, ITmdbSearchHit } from '../metadata/tmdb.service';
import { LibraryJobService } from '../scan/library-job.service';
import { MovieMatcher } from '../scan/matchers/movie.matcher';
import { TvMatcher } from '../scan/matchers/tv.matcher';
import { ScanService } from '../scan/scan.service';
import { downloadConfigRead } from './download-config';
import { DownloadProgressService } from './download-progress.service';
import { archivePartName } from './extract.service';

const STABLE_MS = 1500;
const SIZE_POLLS = 2;

@Injectable()
export class InboxService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(InboxService.name);
  private watcher: fs.FSWatcher | null = null;
  private watchDir = '';
  private readonly pending = new Map<string, NodeJS.Timeout>();
  private readonly busy = new Set<string>();
  private readonly movingIds = new Set<string>();
  private scanTimer: NodeJS.Timeout | null = null;

  constructor(
    @InjectRepository(DownloadIntake) private readonly intake: Repository<DownloadIntake>,
    @InjectRepository(DownloadPackage) private readonly packages: Repository<DownloadPackage>,
    @InjectRepository(LibraryRoot) private readonly roots: Repository<LibraryRoot>,
    private readonly movies: MovieMatcher,
    private readonly tv: TvMatcher,
    private readonly scan: ScanService,
    private readonly jobs: LibraryJobService,
    private readonly activity: ActivityLogService,
    private readonly progress: DownloadProgressService,
  ) {}

  onModuleInit() {
    this.watchStart();
    this.scanTimer = setInterval(() => {
      this.watchStart();
      void this.inboxSweep();
    }, 8000);
    void this.recoverMoves().then(() => this.inboxSweep());
  }

  onModuleDestroy() {
    this.watchStop();
    if (this.scanTimer) clearInterval(this.scanTimer);
  }

  kick() {
    this.watchStart();
    void this.inboxSweep();
  }

  async scanNow() {
    const dir = downloadConfigRead().downloadDir;
    if (!dir) throw new BadRequestException('Set a download folder in Downloader settings');
    if (!fs.existsSync(dir)) throw new BadRequestException('The download folder is missing');
    this.watchStart();
    const removed = await this.pruneGone();
    const before = new Set((await this.intake.find()).map((row) => row.id));
    let videos = 0;
    for (const file of this.walk(dir)) {
      if (!this.fileEligible(file)) continue;
      videos += 1;
      await this.fileHandle(file, { wait: false });
    }
    const created = (await this.intake.find()).filter((row) => !before.has(row.id)).length;
    await this.progress.emit(true);
    return { downloadDir: dir, videos, removed, created };
  }

  private watchStart() {
    const dir = downloadConfigRead().downloadDir;
    if (!dir || !fs.existsSync(dir)) return;
    if (this.watcher && this.watchDir === dir) return;
    this.watchStop();
    this.watchDir = dir;
    try {
      this.watcher = fs.watch(dir, { recursive: true }, (_event, file) => {
        if (!file) return;
        this.queue(path.join(dir, file));
      });
    } catch (err) {
      this.logger.warn(`Could not watch ${dir}: ${err instanceof Error ? err.message : err}`);
    }
  }

  private watchStop() {
    try { this.watcher?.close(); } catch { /* ignore */ }
    this.watcher = null;
    this.watchDir = '';
  }

  private queue(filePath: string) {
    const abs = path.resolve(filePath);
    const prev = this.pending.get(abs);
    if (prev) clearTimeout(prev);
    this.pending.set(abs, setTimeout(() => {
      this.pending.delete(abs);
      void this.fileHandle(abs);
    }, STABLE_MS));
  }

  private async inboxSweep() {
    const dir = downloadConfigRead().downloadDir;
    if (!dir || !fs.existsSync(dir)) return;
    const removed = await this.pruneGone();
    if (removed) await this.progress.emit(true);
    for (const file of this.walk(dir)) this.queue(file);
  }

  private async pruneGone() {
    const rows = await this.intake.find();
    let removed = 0;
    for (const row of rows) {
      if (row.status === 'moving' || row.status === 'copied') continue;
      if (fs.existsSync(row.sourcePath)) continue;
      await this.intake.remove(row);
      removed += 1;
    }
    return removed;
  }

  private walk(dir: string): string[] {
    const out: string[] = [];
    let entries: fs.Dirent[] = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...this.walk(full));
      else out.push(full);
    }
    return out;
  }

  private async fileHandle(filePath: string, opts?: { wait?: boolean }) {
    if (this.busy.has(filePath)) return;
    this.busy.add(filePath);
    try {
      if (!this.fileEligible(filePath)) return;
      if (await this.destBusy(filePath)) return;
      if (opts?.wait !== false && !(await this.sizeStable(filePath))) return;
      const existing = await this.intake.findOne({ where: { sourcePath: filePath } });
      const staleTv = existing?.status === 'skipped' && existing.error === 'TV filing is not built yet';
      if (existing && !staleTv && (existing.status === 'copied' || existing.status === 'skipped' || existing.status === 'review' || existing.status === 'unmatched' || existing.status === 'moving')) return;
      const destExisting = await this.intake.findOne({ where: { destPath: filePath } });
      if (destExisting) return;

      const parsed = mediaPathParse(filePath);
      const row = existing || this.intake.create({
        sourcePath: filePath,
        destPath: null,
        status: 'pending',
        kind: parsed?.kind === 'episode' ? 'episode' : parsed?.kind === 'movie' ? 'movie' : 'other',
        title: parsed?.title || path.basename(filePath),
        error: null,
      });
      if (parsed?.kind === 'episode') {
        await this.fileHandleEpisode(row, filePath, parsed);
        return;
      }
      if (parsed?.kind !== 'movie') {
        row.kind = 'other';
        row.status = 'skipped';
        row.error = 'Not recognized as a movie';
        await this.intake.save(row);
        await this.progress.emit(true);
        return;
      }
      row.kind = 'movie';
      row.title = parsed.year ? `${parsed.title} (${parsed.year})` : parsed.title;
      const cfg = downloadConfigRead();
      if (!cfg.moviesDir) {
        row.status = 'failed';
        row.error = 'Set a movies folder in Downloader settings';
        await this.intake.save(row);
        await this.progress.emit(true);
        return;
      }
      const hit = await this.movies.bestHit(parsed.title, parsed.year);
      if (!hit) {
        row.status = 'unmatched';
        row.error = 'No TMDB match';
        await this.intake.save(row);
        await this.progress.emit(true);
        return;
      }
      if (this.sameTree(cfg.moviesDir, cfg.downloadDir) || this.under(cfg.moviesDir, cfg.downloadDir)) {
        row.status = 'failed';
        row.error = 'Movies folder cannot be inside the download folder';
        await this.intake.save(row);
        await this.progress.emit(true);
        return;
      }
      this.propose(row, filePath, hit.title, hit.year || parsed.year, cfg.moviesDir);
      await this.intake.save(row);
      await this.progress.emit(true);
    } catch (err) {
      this.logger.warn(`Inbox skip ${filePath}: ${err instanceof Error ? err.message : err}`);
    } finally {
      this.busy.delete(filePath);
    }
  }

  async filePropose(id: string, body: { title?: string; year?: number | null; destPath?: string }) {
    const row = await this.intakeGet(id);
    if (row.status === 'moving' || this.movingIds.has(row.id)) throw new BadRequestException('This file is already moving');
    if (!fs.existsSync(row.sourcePath)) throw new BadRequestException('The downloaded file is gone');
    const cfg = downloadConfigRead();
    if (!cfg.moviesDir) throw new BadRequestException('Set a movies folder in Downloader settings');
    if (body.destPath?.trim()) {
      const dest = path.resolve(body.destPath.trim());
      if (!this.under(dest, cfg.moviesDir)) throw new BadRequestException('Destination must be inside the movies folder');
      row.proposedPath = dest;
      row.title = path.basename(path.dirname(dest));
    } else {
      const title = (body.title || row.title || path.basename(row.sourcePath, path.extname(row.sourcePath))).trim();
      if (!title) throw new BadRequestException('A title is required');
      this.propose(row, row.sourcePath, title, body.year ?? null, cfg.moviesDir);
    }
    row.kind = 'movie';
    row.status = 'review';
    row.error = null;
    await this.intake.save(row);
    await this.progress.emit(true);
    return row;
  }

  async fileApply(id: string, destPath?: string) {
    const row = await this.intakeGet(id);
    if (row.status === 'copied') throw new BadRequestException('Already filed');
    if (row.status === 'moving' || this.movingIds.has(row.id)) return row;
    const cfg = downloadConfigRead();
    const libraryDir = this.libraryDirOf(row, cfg);
    if (!libraryDir) throw new BadRequestException(row.kind === 'episode' ? 'Set a TV folder in Downloader settings' : 'Set a movies folder in Downloader settings');
    const dest = path.resolve(destPath?.trim() || row.proposedPath || '');
    if (!dest) throw new BadRequestException('Choose a destination name first');
    if (!this.under(dest, libraryDir)) throw new BadRequestException(row.kind === 'episode' ? 'Destination must be inside the TV folder' : 'Destination must be inside the movies folder');
    if (this.sameTree(libraryDir, cfg.downloadDir) || this.under(libraryDir, cfg.downloadDir)) {
      throw new BadRequestException(row.kind === 'episode' ? 'TV folder cannot be inside the download folder' : 'Movies folder cannot be inside the download folder');
    }
    if (!fs.existsSync(row.sourcePath)) {
      if (fs.existsSync(dest)) {
        row.destPath = dest;
        row.sourcePath = dest;
        row.title = path.basename(path.dirname(dest));
        row.status = 'copied';
        row.filePercent = 100;
        row.error = null;
        await this.intake.save(row);
        this.activity.push('info', 'Download', `Filed ${row.title}`);
        await this.progress.emit(true);
        await this.libraryScan(libraryDir);
        return row;
      }
      throw new BadRequestException('The downloaded file is gone');
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    row.proposedPath = dest;
    row.status = 'moving';
    row.filePercent = 0;
    row.error = null;
    await this.intake.save(row);
    await this.progress.emit(true);
    this.movingIds.add(row.id);
    void this.fileMoveRun(row, dest);
    return row;
  }

  async fileSkip(id: string) {
    const row = await this.intakeGet(id);
    if (row.status === 'moving' || this.movingIds.has(row.id)) throw new BadRequestException('This file is already moving');
    row.status = 'skipped';
    row.error = 'Left in the download folder';
    await this.intake.save(row);
    await this.progress.emit(true);
    return row;
  }

  async fileDismiss(id: string) {
    const row = await this.intakeGet(id);
    if (row.status === 'moving' || this.movingIds.has(row.id)) throw new BadRequestException('This file is already moving');
    await this.intake.remove(row);
    await this.progress.emit(true);
  }

  async dismissForPackage(destDir: string | null) {
    if (!destDir) return 0;
    const rows = await this.intake.find();
    const gone = rows.filter((row) => this.under(row.sourcePath, destDir) || (row.destPath && this.under(row.destPath, destDir)));
    if (!gone.length) return 0;
    await this.intake.remove(gone);
    return gone.length;
  }

  async groupPropose(id: string, body: { title?: string; year?: number | null; tmdbId?: number | null }) {
    const lead = await this.intakeGet(id);
    if (lead.kind !== 'episode') throw new BadRequestException('That is not a TV group');
    const rows = await this.groupRows(lead);
    if (rows.some((row) => row.status === 'moving' || this.movingIds.has(row.id))) {
      throw new BadRequestException('This season is already moving');
    }
    const cfg = downloadConfigRead();
    if (!cfg.tvDir) throw new BadRequestException('Set a TV folder in Downloader settings');
    const title = (body.title || lead.title || '').trim();
    if (!title) throw new BadRequestException('A show title is required');
    const year = body.year ?? null;
    const hit = body.tmdbId
      ? { id: body.tmdbId, title, year }
      : await this.tv.bestHit(title, year);
    if (!hit) throw new BadRequestException('No TMDB match for that show');
    const season = lead.seasonNumber ?? 1;
    const episodes = await this.tv.seasonEpisodes(hit.id, season);
    for (const row of rows) {
      if (row.status === 'copied') continue;
      this.proposeEpisode(row, row.sourcePath, hit, episodes, cfg.tvDir);
      await this.intake.save(row);
    }
    await this.progress.emit(true);
    return rows[0];
  }

  async groupFile(id: string) {
    const lead = await this.intakeGet(id);
    if (lead.kind !== 'episode') throw new BadRequestException('That is not a TV group');
    const rows = await this.groupRows(lead);
    if (rows.some((row) => row.status === 'moving' || this.movingIds.has(row.id))) return lead;
    const ready = rows.filter((row) => row.status === 'review' || row.status === 'failed');
    if (!ready.length) throw new BadRequestException('Nothing left to move in this season');
    const cfg = downloadConfigRead();
    if (!cfg.tvDir) throw new BadRequestException('Set a TV folder in Downloader settings');
    if (this.sameTree(cfg.tvDir, cfg.downloadDir) || this.under(cfg.tvDir, cfg.downloadDir)) {
      throw new BadRequestException('TV folder cannot be inside the download folder');
    }
    for (const row of ready) {
      const dest = path.resolve(row.proposedPath || '');
      if (!dest) throw new BadRequestException('Choose a show name first');
      if (!this.under(dest, cfg.tvDir)) throw new BadRequestException('Destination must be inside the TV folder');
      if (!fs.existsSync(row.sourcePath) && !fs.existsSync(dest)) throw new BadRequestException('The downloaded file is gone');
    }
    for (const row of ready) {
      row.status = 'moving';
      row.filePercent = 0;
      row.error = null;
      this.movingIds.add(row.id);
      await this.intake.save(row);
    }
    await this.progress.emit(true);
    void this.groupMoveRun(ready);
    return lead;
  }

  async groupSkip(id: string) {
    const lead = await this.intakeGet(id);
    const rows = await this.groupRows(lead);
    if (rows.some((row) => row.status === 'moving' || this.movingIds.has(row.id))) {
      throw new BadRequestException('This season is already moving');
    }
    for (const row of rows) {
      if (row.status === 'copied') continue;
      row.status = 'skipped';
      row.error = 'Left in the download folder';
      await this.intake.save(row);
    }
    await this.progress.emit(true);
    return lead;
  }

  async groupDismiss(id: string) {
    const lead = await this.intakeGet(id);
    const rows = await this.groupRows(lead);
    if (rows.some((row) => row.status === 'moving' || this.movingIds.has(row.id))) {
      throw new BadRequestException('This file is already moving');
    }
    await this.intake.remove(rows);
    await this.progress.emit(true);
  }

  private async groupMoveRun(rows: DownloadIntake[]) {
    for (const row of rows) {
      const dest = path.resolve(row.proposedPath || '');
      await this.fileMoveRun(row, dest);
    }
  }

  private async groupRows(lead: DownloadIntake) {
    if (!lead.groupKey) return [lead];
    const rows = await this.intake.find({ where: { groupKey: lead.groupKey } });
    return rows.length ? rows : [lead];
  }

  private async fileHandleEpisode(row: DownloadIntake, filePath: string, parsed: IParsedEpisode) {
    row.kind = 'episode';
    row.seasonNumber = parsed.season;
    row.episodeNumber = parsed.episode;
    row.title = parsed.year ? `${parsed.title} (${parsed.year})` : parsed.title;
    const cfg = downloadConfigRead();
    if (!cfg.tvDir) {
      row.status = 'failed';
      row.error = 'Set a TV folder in Downloader settings';
      await this.intake.save(row);
      await this.progress.emit(true);
      return;
    }
    if (this.sameTree(cfg.tvDir, cfg.downloadDir) || this.under(cfg.tvDir, cfg.downloadDir)) {
      row.status = 'failed';
      row.error = 'TV folder cannot be inside the download folder';
      await this.intake.save(row);
      await this.progress.emit(true);
      return;
    }
    const hit = await this.tv.bestHit(parsed.title, parsed.year);
    if (!hit) {
      row.status = 'unmatched';
      row.error = 'No TMDB match';
      row.groupKey = this.tvGroupKey(null, parsed.title, parsed.season);
      await this.intake.save(row);
      await this.progress.emit(true);
      return;
    }
    const episodes = await this.tv.seasonEpisodes(hit.id, parsed.season);
    this.proposeEpisode(row, filePath, hit, episodes, cfg.tvDir);
    await this.intake.save(row);
    await this.progress.emit(true);
  }

  private async intakeGet(id: string) {
    const row = await this.intake.findOne({ where: { id } });
    if (!row) throw new NotFoundException('File not found');
    return row;
  }

  private propose(row: DownloadIntake, sourcePath: string, title: string, year: number | null, moviesDir: string) {
    const folderName = this.nameSafe(year ? `${title} (${year})` : title);
    row.title = folderName;
    row.proposedPath = path.join(moviesDir, folderName, `${folderName}${path.extname(sourcePath)}`);
    row.status = 'review';
    row.error = null;
  }

  private proposeEpisode(
    row: DownloadIntake,
    sourcePath: string,
    show: Pick<ITmdbSearchHit, 'id' | 'title' | 'year'>,
    episodes: ITmdbEpisode[],
    tvDir: string,
  ) {
    const season = row.seasonNumber ?? 1;
    const episode = row.episodeNumber ?? 1;
    const epHit = episodes.find((item) => item.episodeNumber === episode);
    const showFolder = this.nameSafe(show.year ? `${show.title} (${show.year})` : show.title, 'Show');
    const seasonFolder = `Season ${this.pad(season)}`;
    const code = `S${this.pad(season)}E${this.pad(episode)}`;
    const epName = epHit?.title ? this.nameSafe(epHit.title, 'Episode') : '';
    const fileName = `${showFolder} - ${code}${epName ? ` - ${epName}` : ''}${path.extname(sourcePath)}`;
    row.kind = 'episode';
    row.title = showFolder;
    row.tmdbId = show.id;
    row.seasonNumber = season;
    row.episodeNumber = episode;
    row.episodeTitle = epHit?.title || null;
    row.groupKey = this.tvGroupKey(show.id, show.title, season);
    row.proposedPath = path.join(tvDir, showFolder, seasonFolder, fileName);
    row.status = 'review';
    row.error = null;
  }

  private tvGroupKey(tmdbId: number | null, title: string, season: number) {
    return `tv:${tmdbId || titleNormalize(title)}:s${season}`;
  }

  private libraryDirOf(row: DownloadIntake, cfg: ReturnType<typeof downloadConfigRead>) {
    return row.kind === 'episode' ? cfg.tvDir : cfg.moviesDir;
  }

  private pad(value: number) {
    return String(value).padStart(2, '0');
  }

  private async recoverMoves() {
    const rows = await this.intake.find({ where: { status: 'moving' } });
    for (const row of rows) {
      const src = row.sourcePath;
      const dest = row.proposedPath;
      if (src && dest && path.resolve(src) !== path.resolve(dest) && fs.existsSync(src) && fs.existsSync(dest)) {
        if (fs.statSync(dest).size !== fs.statSync(src).size) {
          try { fs.unlinkSync(dest); } catch { /* leftover partial copy */ }
        }
      }
      row.status = 'review';
      row.filePercent = 0;
      row.error = 'Move was interrupted — original file is still in the download folder';
      await this.intake.save(row);
    }
    if (rows.length) await this.progress.emit(true);
  }

  private async fileMoveRun(row: DownloadIntake, dest: string) {
    try {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      const src = path.resolve(row.sourcePath);
      if (src !== dest) {
        if (fs.existsSync(dest) && fs.existsSync(src) && await this.copyDurable(src, dest)) {
          fs.unlinkSync(src);
        } else {
          if (fs.existsSync(dest) && fs.existsSync(src)) {
            try { fs.unlinkSync(dest); } catch { /* leftover partial copy */ }
          }
          if (fs.existsSync(src)) await this.moveFile(src, dest, (pct) => this.filePercentSet(row, pct));
        }
      }
      if (!fs.existsSync(dest)) {
        throw new Error(fs.existsSync(src) ? 'Move did not finish — original file was left in place' : 'The downloaded file is gone');
      }
      row.destPath = dest;
      row.sourcePath = dest;
      if (row.kind !== 'episode') row.title = path.basename(path.dirname(dest));
      row.status = 'copied';
      row.filePercent = 100;
      row.error = null;
      await this.intake.save(row);
      this.activity.push('info', 'Download', `Filed ${row.title}`);
      await this.progress.emit(true);
      await this.libraryScan(this.libraryDirOf(row, downloadConfigRead()));
    } catch (err) {
      row.status = 'review';
      row.filePercent = 0;
      row.error = err instanceof Error ? err.message : String(err);
      await this.intake.save(row);
      await this.progress.emit(true);
    } finally {
      this.movingIds.delete(row.id);
    }
  }

  private filePercentSet(row: DownloadIntake, pct: number) {
    row.filePercent = pct;
    void this.intake.update(row.id, { filePercent: pct });
    void this.progress.emit();
  }

  private async copyDurable(from: string, to: string) {
    if (!fs.existsSync(from) || !fs.existsSync(to)) return false;
    const handle = await fs.promises.open(to, 'r+');
    try { await handle.sync(); } finally { await handle.close(); }
    return fs.statSync(to).size === fs.statSync(from).size;
  }

  private async moveFile(from: string, to: string, onPercent: (pct: number) => void) {
    try {
      fs.renameSync(from, to);
      onPercent(100);
      return;
    } catch {
      /* different drive — copy then delete */
    }
    const total = fs.statSync(from).size || 1;
    await new Promise<void>((resolve, reject) => {
      const read = fs.createReadStream(from);
      const write = fs.createWriteStream(to);
      let done = 0;
      let last = 0;
      let failed = false;
      const fail = (err: Error) => {
        if (failed) return;
        failed = true;
        read.destroy();
        write.destroy();
        try { fs.unlinkSync(to); } catch { /* ignore */ }
        reject(err);
      };
      read.on('data', (buf: Buffer) => {
        done += buf.length;
        const now = Date.now();
        if (now - last < 400 && done < total) return;
        last = now;
        onPercent(Math.min(99, Math.round((done / total) * 100)));
      });
      read.on('error', fail);
      write.on('error', fail);
      write.on('close', () => { if (!failed) resolve(); });
      read.pipe(write);
    });
    if (!(await this.copyDurable(from, to))) {
      try { fs.unlinkSync(to); } catch { /* ignore */ }
      throw new Error('Copy did not finish — original file was left in place');
    }
    fs.unlinkSync(from);
    onPercent(100);
  }

  private async destBusy(filePath: string): Promise<boolean> {
    const rows = await this.packages.find({ where: { status: In(['downloading', 'extract_waiting', 'extracting', 'queued']) } });
    return rows.some((pkg) => pkg.destDir && this.under(filePath, pkg.destDir));
  }

  private fileEligible(filePath: string): boolean {
    if (!fs.existsSync(filePath)) return false;
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return false;
    const base = path.basename(filePath);
    if (base.startsWith('.') || base === 'Thumbs.db' || /\.sample\./i.test(base)) return false;
    if (filePath.endsWith('.part')) return false;
    if (archivePartName(filePath)) return false;
    const ext = path.extname(filePath).toLowerCase();
    if (!VIDEO_EXTENSIONS.has(ext)) return false;
    const cfg = downloadConfigRead();
    if (!cfg.downloadDir) return false;
    if (!this.under(filePath, cfg.downloadDir)) return false;
    if (cfg.moviesDir && this.under(filePath, cfg.moviesDir)) return false;
    if (cfg.tvDir && this.under(filePath, cfg.tvDir)) return false;
    if (cfg.musicDir && this.under(filePath, cfg.musicDir)) return false;
    return true;
  }

  private async sizeStable(filePath: string): Promise<boolean> {
    let last = -1;
    for (let i = 0; i < SIZE_POLLS; i += 1) {
      if (!fs.existsSync(filePath)) return false;
      const size = fs.statSync(filePath).size;
      if (size === last) return true;
      last = size;
      await new Promise((resolve) => setTimeout(resolve, STABLE_MS));
    }
    return false;
  }

  private async libraryScan(libraryDir: string) {
    if (!libraryDir) return;
    const root = (await this.roots.find()).find((row) => this.sameTree(row.path, libraryDir));
    if (!root) return;
    if (this.jobs.isRunning()) return;
    void this.scan.scanStart({ rootId: root.id, matchAfter: true });
  }

  private nameSafe(value: string, fallback = 'Movie') {
    return value.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '').replace(/[. ]+$/, '').trim() || fallback;
  }

  private under(filePath: string, dir: string) {
    const rel = path.relative(path.resolve(dir), path.resolve(filePath));
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
  }

  private sameTree(a: string, b: string) {
    return path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
  }
}

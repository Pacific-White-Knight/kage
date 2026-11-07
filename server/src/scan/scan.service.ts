import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import fs from 'fs';
import path from 'path';
import { Repository } from 'typeorm';
import { AUDIO_EXTENSIONS, HdrKind, LibraryKind, VIDEO_EXTENSIONS } from '../common/enums';
import { mapPool } from '../common/limit';
import { fingerprintsDirGet } from '../config/data-dir';
import { LibraryRoot, MediaFile, MediaSegment, SegmentAnalysis } from '../entities';
import { FfmpegService } from '../ffmpeg/ffmpeg.service';
import { IScanProgress, isJobCancelled, LibraryJobService } from './library-job.service';
import { MatchKind, MatchService } from './match.service';

const SCAN_CONCURRENCY = (() => {
  const raw = Number(process.env.MEDIA_NINJA_SCAN_CONCURRENCY);
  if (Number.isFinite(raw) && raw >= 1) return Math.min(32, Math.floor(raw));
  return 8;
})();

@Injectable()
export class ScanService {
  private readonly logger = new Logger(ScanService.name);

  constructor(
    @InjectRepository(LibraryRoot) private readonly roots: Repository<LibraryRoot>,
    @InjectRepository(MediaFile) private readonly files: Repository<MediaFile>,
    @InjectRepository(MediaSegment) private readonly segments: Repository<MediaSegment>,
    @InjectRepository(SegmentAnalysis) private readonly analyses: Repository<SegmentAnalysis>,
    private readonly ffmpeg: FfmpegService,
    private readonly jobs: LibraryJobService,
    private readonly match: MatchService,
  ) {}

  progressGet(): IScanProgress {
    return this.jobs.progressGet();
  }

  async scanStart(opts: { rootId?: string; kind?: LibraryKind; matchAfter?: boolean } = {}): Promise<boolean> {
    return this.jobs.run(async () => {
      const list = opts.rootId
        ? await this.roots.find({ where: { id: opts.rootId } })
        : opts.kind
          ? await this.roots.find({ where: { kind: opts.kind } })
          : await this.roots.find();
      if (!list.length) {
        this.jobs.emit('done', 0, 0, 'No folders to scan');
        return;
      }
      let index = 0;
      for (const root of list) {
        this.jobs.throwIfCancelled();
        index += 1;
        this.jobs.emit('scanning', index, list.length, `Scanning ${root.path}`, root.id);
        await this.rootScan(root);
      }
      this.jobs.throwIfCancelled();
      if (opts.matchAfter !== false) {
        await this.match.matchUnmatched(this.matchScope(list));
        return;
      }
      this.jobs.emit('done', list.length, list.length, 'Scan complete');
    });
  }

  private matchScope(list: LibraryRoot[]): { kind?: MatchKind } {
    const kinds = [...new Set(list.map((root) => root.kind))];
    if (kinds.length === 1 && kinds[0] !== LibraryKind.MIXED) return { kind: kinds[0] as MatchKind };
    return {};
  }

  private async rootScan(root: LibraryRoot) {
    const discovered = this.walk(root.path, root.kind);
    this.logger.log(`Probing ${discovered.length} file(s) in ${root.path} (${SCAN_CONCURRENCY} at a time)`);
    let current = 0;
    await mapPool(discovered, SCAN_CONCURRENCY, async (filePath) => {
      this.jobs.throwIfCancelled();
      current += 1;
      this.jobs.emit('probing', current, discovered.length, path.basename(filePath), root.id);
      try {
        await this.fileIngest(root, filePath);
      } catch (err) {
        if (isJobCancelled(err)) throw err;
        this.logger.warn(`Skip ${filePath}: ${err instanceof Error ? err.message : err}`);
      }
    });
    this.jobs.throwIfCancelled();
  }

  private walk(rootPath: string, kind: LibraryKind): string[] {
    const results: string[] = [];
    const visit = (dir: string) => {
      this.jobs.throwIfCancelled();
      let entries: fs.Dirent[] = [];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (entry.name.startsWith('.')) continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (['@eaDir', '#recycle', 'extras', 'featurettes'].includes(entry.name.toLowerCase())) continue;
          visit(full);
          continue;
        }
        const ext = path.extname(entry.name).toLowerCase();
        const isVideo = VIDEO_EXTENSIONS.has(ext);
        const isAudio = AUDIO_EXTENSIONS.has(ext);
        if (kind === LibraryKind.MUSIC && isAudio) results.push(full);
        else if (kind === LibraryKind.MOVIE && isVideo) results.push(full);
        else if (kind === LibraryKind.TV && isVideo) results.push(full);
        else if (kind === LibraryKind.MIXED && (isVideo || isAudio)) results.push(full);
      }
    };
    visit(rootPath);
    return results;
  }

  private async fileIngest(root: LibraryRoot, filePath: string) {
    const stat = fs.statSync(filePath);
    const existing = await this.files.findOne({ where: { path: filePath } });
    if (existing && existing.size === stat.size && existing.mtime === Math.floor(stat.mtimeMs)) {
      return;
    }

    let duration: number | null = null;
    let videoCodec: string | null = null;
    let audioCodecs: string[] = [];
    let width: number | null = null;
    let height: number | null = null;
    let hdrKind = HdrKind.NONE;
    let ffprobeJson: string | null = null;
    let probeError: string | null = null;

    try {
      await this.ffmpeg.resolve();
      const probe = await this.ffmpeg.probe(filePath);
      duration = probe.duration;
      videoCodec = probe.videoCodec;
      audioCodecs = probe.audioCodecs;
      width = probe.width;
      height = probe.height;
      hdrKind = probe.hdrKind;
      ffprobeJson = JSON.stringify(probe.raw);
    } catch (err) {
      probeError = (err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ').trim().slice(0, 500);
      this.logger.warn(`ffprobe failed for ${filePath}: ${probeError}`);
    }

    const payload = {
      path: filePath,
      libraryRootId: root.id,
      size: stat.size,
      mtime: Math.floor(stat.mtimeMs),
      duration,
      videoCodec,
      audioCodecs: JSON.stringify(audioCodecs),
      width,
      height,
      hdrKind,
      ffprobeJson,
      damageKind: probeError ? 'probe' : null,
      damageError: probeError,
      damagedAt: probeError ? new Date() : null,
      updatedAt: new Date(),
    };

    if (existing) {
      Object.assign(existing, payload);
      await this.files.save(existing);
      await this.segments.delete({ fileId: existing.id });
      await this.analyses.delete({ fileId: existing.id });
      const fingerprint = path.join(fingerprintsDirGet(), `${existing.id}.json`);
      if (fs.existsSync(fingerprint)) fs.unlinkSync(fingerprint);
      return;
    }
    const file = this.files.create(payload);
    await this.files.save(file);
  }
}

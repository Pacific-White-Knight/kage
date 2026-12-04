import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import fs from 'fs';
import path from 'path';
import { In, Repository } from 'typeorm';
import { AUDIO_EXTENSIONS, HdrKind, LibraryKind, VIDEO_EXTENSIONS } from '../common/enums';
import { mapPool } from '../common/limit';
import { LibraryRoot, MediaFile, MediaSegment, SegmentAnalysis } from '../entities';
import { FfmpegService } from '../ffmpeg/ffmpeg.service';
import { AudioIndexService } from '../audio/audio-index.service';
import { IScanProgress, isJobCancelled, LibraryJobService } from './library-job.service';
import { MatchKind, MatchService } from './match.service';
import { TitleSweepService } from './title-sweep.service';
import { envGet } from '../config/env';

// More files than this gone from one folder at once looks like a moved / remapped drive, not
// deletions: nothing is removed and the scan says so.
const GONE_GUARD_MIN = 50;
const GONE_GUARD_SHARE = 0.25;

const SCAN_CONCURRENCY = (() => {
  const raw = Number(envGet('SCAN_CONCURRENCY'));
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
    private readonly sweep: TitleSweepService,
    private readonly audioIndex: AudioIndexService,
  ) {}

  progressGet(): IScanProgress {
    return this.jobs.progressGet();
  }

  async scanStart(opts: { rootId?: string; kind?: LibraryKind; matchAfter?: boolean } = {}): Promise<boolean> {
    return this.jobs.run(async () => {
      const list = (opts.rootId
        ? await this.roots.find({ where: { id: opts.rootId } })
        : opts.kind
          ? await this.roots.find({ where: { kind: opts.kind } })
          : await this.roots.find())
        // The recorder keeps its own folder's files (livetv-recorder.ts).
        .filter((root) => root.kind !== LibraryKind.RECORDINGS);
      if (!list.length) {
        this.jobs.emit('done', 0, 0, 'No folders to scan');
        return;
      }
      let index = 0;
      let removed = 0;
      for (const root of list) {
        this.jobs.throwIfCancelled();
        index += 1;
        this.jobs.emit('scanning', index, list.length, `Scanning ${root.path}`, root.id);
        removed += await this.rootScan(root);
        if (root.kind === LibraryKind.AUDIO) {
          // Audio folders aren't matched against anything: collections come from folder and file names.
          await this.audioIndex.rootIndex(root, (done, total, label) => this.jobs.emit('matching', done, total, label, root.id));
        }
      }
      this.jobs.throwIfCancelled();
      const matchable = list.filter((root) => root.kind !== LibraryKind.AUDIO);
      if (opts.matchAfter !== false && matchable.length) {
        const scope = this.matchScope(matchable);
        await this.match.matchUnmatched(scope);
        // Episode files whose name title names another episode than they're linked to (numbering
        // from another source): re-linked by title.
        const moved = scope.kind === 'movie' || scope.kind === 'music' ? 0 : await this.match.episodeTitlesRecheck(scope.rootIds);
        // After matching, so a renamed file is linked to its episode / movie again first and keeps
        // its watch history; titles left with no files at all are then removed.
        if (removed || moved) await this.sweep.run();
        return;
      }
      this.jobs.emit('done', list.length, list.length, 'Scan complete');
    });
  }

  /** Match only what was just scanned: these folders' files (not every folder of the same type). */
  private matchScope(list: LibraryRoot[]): { kind?: MatchKind; rootIds: string[] } {
    const kinds = [...new Set(list.map((root) => root.kind))];
    const rootIds = list.map((root) => root.id);
    if (kinds.length === 1 && kinds[0] !== LibraryKind.MIXED) return { kind: kinds[0] as MatchKind, rootIds };
    return { rootIds };
  }

  /** Scans one folder; returns how many entries were removed for files that are gone. */
  private async rootScan(root: LibraryRoot): Promise<number> {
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
    return this.goneFilesRemove(root, discovered);
  }

  /**
   * Removes entries for files that no longer exist (renamed, moved or deleted on disk), so they
   * don't linger and get matched again from their old name. Only when the folder itself is
   * reachable, and only files confirmed missing: an unplugged drive or an unreadable subfolder
   * never empties the library.
   */
  private async goneFilesRemove(root: LibraryRoot, discovered: string[]): Promise<number> {
    if (!fs.existsSync(root.path)) return 0;
    const seen = new Set(discovered.map((filePath) => filePath.toLowerCase()));
    const rows = await this.files.find({ where: { libraryRootId: root.id }, select: ['id', 'path'] });
    const gone = rows.filter((row) => !seen.has(row.path.toLowerCase()) && !fs.existsSync(row.path));
    if (!gone.length) return 0;
    if (gone.length > GONE_GUARD_MIN && gone.length > rows.length * GONE_GUARD_SHARE) {
      const message = `${gone.length} of ${rows.length} files in ${root.path} are missing; left in the library in case the drive moved`;
      this.logger.warn(message);
      this.jobs.emit('scanning', 0, 0, message, root.id);
      return 0;
    }
    const ids = gone.map((row) => row.id);
    for (let i = 0; i < ids.length; i += 400) {
      const chunk = ids.slice(i, i + 400);
      await this.segments.delete({ fileId: In(chunk) });
      await this.analyses.delete({ fileId: In(chunk) });
      await this.files.delete({ id: In(chunk) });
    }
    this.logger.log(`Removed ${gone.length} file(s) no longer on disk from ${root.path}: ${gone.slice(0, 5).map((row) => path.basename(row.path)).join(', ')}${gone.length > 5 ? ', …' : ''}`);
    return gone.length;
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
        else if (kind === LibraryKind.AUDIO && isAudio) results.push(full);
      }
    };
    visit(rootPath);
    return results;
  }

  private async fileIngest(root: LibraryRoot, filePath: string) {
    const stat = fs.statSync(filePath);
    const existing = await this.files.findOne({ where: { path: filePath } });
    // Unchanged files are skipped, except ones ffprobe couldn't read (probing improves: e.g. MP3s
    // in a WAV wrapper are read since 2026-11).
    if (existing && existing.size === stat.size && existing.mtime === Math.floor(stat.mtimeMs) && existing.damageKind !== 'probe') {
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
      // Segment caches are named by size + mtime, so the changed file simply gets fresh ones.
      await this.analyses.delete({ fileId: existing.id });
      return;
    }
    const file = this.files.create(payload);
    await this.files.save(file);
  }
}

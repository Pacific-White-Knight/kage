import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { Repository } from 'typeorm';
import { HdrKind } from '../common/enums';
import { mapPool } from '../common/limit';
import { dataDirEnsure } from '../config/data-dir';
import { Episode } from '../entities';
import { FfmpegService } from '../ffmpeg/ffmpeg.service';
import { LibraryJobService } from '../scan/library-job.service';

/** Same width TMDB stills are downloaded at (w780). */
const STILL_WIDTH = 780;
/** Frames tried, as a share of the running time, until one isn't dark or flat. */
const POSITIONS = [0.33, 0.5, 0.22, 0.66];
/** Below this mean brightness (0–255) or contrast the frame is a fade, a title card or black. */
const MIN_BRIGHTNESS = 28;
const MIN_CONTRAST = 14;
/** When the running time is unknown. */
const FALLBACK_SECONDS = 120;
/** A file that couldn't give a frame (unreadable, too short) is tried again after this long. */
const RETRY_DAYS = 30;
/** Files read at once (network drives are the bottleneck; driveRead also caps per drive). */
const CONCURRENCY = 2;

export interface IStillsRunResult {
  total: number;
  processed: number;
  failed: number;
  stopped: boolean;
  message: string;
}

interface ICandidate {
  episodeId: string;
  path: string;
  duration: number | null;
  hdrKind: string | null;
  label: string;
}

/**
 * Episode stills grabbed from the video, for episodes TMDB has no image for (or doesn't list at
 * all). Saved beside TMDB's as episodes/<id>/frame.jpg with stillSource 'frame'; the TMDB image
 * backfill keeps checking those episodes and replaces the frame once TMDB has a still.
 */
@Injectable()
export class EpisodeStillsService {
  private readonly logger = new Logger(EpisodeStillsService.name);

  constructor(
    @InjectRepository(Episode) private readonly episodes: Repository<Episode>,
    private readonly ffmpeg: FfmpegService,
    private readonly jobs: LibraryJobService,
  ) {}

  /** Episodes still waiting for an image (shown on the task row). */
  async pendingCount(): Promise<number> {
    return (await this.candidates()).length;
  }

  async run(opts: {
    onProgress?: (counts: { total: number; processed: number; failed: number }) => void;
    shouldPause?: () => Promise<boolean>;
  } = {}): Promise<IStillsRunResult> {
    const list = await this.candidates();
    const counts = { total: list.length, processed: 0, failed: 0 };
    opts.onProgress?.(counts);
    if (!list.length) return { ...counts, stopped: false, message: 'Every episode has an image' };
    let stopped = false;
    let done = 0;
    await mapPool(list, CONCURRENCY, async (row) => {
      if (stopped) return;
      this.jobs.throwIfCancelled();
      if (opts.shouldPause && await opts.shouldPause()) {
        stopped = true;
        return;
      }
      done += 1;
      this.jobs.emit('task', done, list.length, `Episode image · ${row.label}`);
      // Drive unplugged or file moved: not a failure, try again next run.
      if (!fs.existsSync(row.path)) {
        counts.total -= 1;
        opts.onProgress?.(counts);
        return;
      }
      try {
        await this.grab(row);
        counts.processed += 1;
      } catch (err) {
        counts.failed += 1;
        this.logger.warn(`Episode still failed ${row.path}: ${err instanceof Error ? err.message : err}`);
        await this.episodes.update({ id: row.episodeId }, { stillFrameTriedAt: new Date() });
      }
      opts.onProgress?.(counts);
    });
    const made = `${counts.processed} episode image${counts.processed === 1 ? '' : 's'} made from video`;
    const failed = counts.failed ? `, ${counts.failed} file${counts.failed === 1 ? '' : 's'} couldn't be read` : '';
    const left = list.length - counts.processed - counts.failed;
    const message = stopped
      ? `${made}${failed}; ${left} left for the next maintenance window`
      : `${made}${failed}`;
    this.logger.log(message);
    return { ...counts, stopped, message };
  }

  private async grab(row: ICandidate) {
    const duration = row.duration && row.duration > 10 ? row.duration : null;
    const hdr = Boolean(row.hdrKind && row.hdrKind !== HdrKind.NONE);
    let best: { jpeg: Buffer; score: number } | null = null;
    for (const share of duration ? POSITIONS : [null]) {
      const at = share != null && duration ? duration * share : FALLBACK_SECONDS;
      let png: Buffer;
      try {
        png = await this.ffmpeg.frameStill(row.path, at, { hdr, width: STILL_WIDTH });
      } catch (err) {
        // Short files: no frame that far in. Fall back to the start once.
        if (best || at <= 1) throw err;
        png = await this.ffmpeg.frameStill(row.path, 1, { hdr, width: STILL_WIDTH });
      }
      const stats = await sharp(png).stats();
      const [r, g, b] = stats.channels;
      const brightness = 0.299 * r.mean + 0.587 * g.mean + 0.114 * b.mean;
      const contrast = (r.stdev + g.stdev + b.stdev) / 3;
      const jpeg = await sharp(png).jpeg({ quality: 82, mozjpeg: true }).toBuffer();
      const score = Math.min(brightness, 128) + contrast;
      if (!best || score > best.score) best = { jpeg, score };
      if (brightness >= MIN_BRIGHTNESS && contrast >= MIN_CONTRAST) break;
    }
    if (!best) throw new Error('No frame');
    const relative = `episodes/${row.episodeId}/frame.jpg`;
    const dest = path.join(dataDirEnsure(), 'images', relative);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, best.jpeg);
    // Only fill an empty still: TMDB may have delivered one while this ran.
    await this.episodes.createQueryBuilder()
      .update(Episode)
      .set({ stillPath: relative, stillSource: 'frame', stillFrameTriedAt: new Date() })
      .where('id = :id AND stillPath IS NULL', { id: row.episodeId })
      .execute();
  }

  /**
   * Episodes with no image that TMDB has confirmed it has none for (stillCheckedAt), or that
   * TMDB doesn't list (no tmdbId); one readable file each (the largest), skipping recent failures.
   */
  private async candidates(): Promise<ICandidate[]> {
    const rows: Array<{
      episodeId: string; path: string; duration: number | null; hdrKind: string | null;
      seriesTitle: string | null; seasonNumber: number | null; episodeNumber: number;
    }> = await this.episodes.query(
      `SELECT e.id AS episodeId, f.path, f.duration, f.hdrKind, s.title AS seriesTitle,
              se.seasonNumber, e.episodeNumber
         FROM episodes e
         JOIN media_files f ON f.episodeId = e.id
         LEFT JOIN series s ON s.id = e.seriesId
         LEFT JOIN seasons se ON se.id = e.seasonId
        WHERE e.stillPath IS NULL
          AND (e.stillCheckedAt IS NOT NULL OR e.tmdbId IS NULL)
          AND (e.stillFrameTriedAt IS NULL OR e.stillFrameTriedAt < datetime('now', '-${RETRY_DAYS} days'))
          AND f.damageError IS NULL
        ORDER BY s.title, se.seasonNumber, e.episodeNumber, f.size DESC`,
    );
    const seen = new Set<string>();
    const out: ICandidate[] = [];
    for (const row of rows) {
      if (seen.has(row.episodeId)) continue;
      seen.add(row.episodeId);
      out.push({
        episodeId: row.episodeId,
        path: row.path,
        duration: row.duration,
        hdrKind: row.hdrKind,
        label: `${row.seriesTitle || 'Episode'} S${row.seasonNumber ?? '?'}E${row.episodeNumber}`,
      });
    }
    return out;
  }
}

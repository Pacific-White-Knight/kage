import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import fs from 'fs';
import path from 'path';
import { Repository } from 'typeorm';
import { fingerprintsDirGet, segmentAudioDirGet } from '../config/data-dir';
import { Episode, MediaFile, MediaSegment, SchedulerSettings, Season, SegmentAnalysis } from '../entities';
import { SegmentKind, SegmentSource } from '../entities/media-segment.entity';
import { CREDITS_ANALYSIS_VERSION, SEGMENT_ANALYSIS_VERSION, SegmentAnalysisStatus } from '../entities/segment-analysis.entity';
import { creditsLookShort, creditsStartWithDark, creditsUsualSeconds } from './credits-extend';
import { driveKeyOf, driveLimitText, driveWeightOf } from '../common/drive-limit';
import { mapPool } from '../common/limit';
import { FfmpegService } from '../ffmpeg/ffmpeg.service';
import { LibraryJobService } from '../scan/library-job.service';
import { chapterKindFromTitle } from './chapter-titles';
import {
  fingerprintFromBuffer,
  fingerprintFromJson,
  fingerprintToJson,
  FingerprintMatches,
  IShortSpanRule,
  majoritySpan,
  seasonMatches,
} from './fingerprint';
import {
  BODY_FPS,
  frameHashes,
  IFrameHashes,
  IMatchSource,
  IOpeningMatch,
  OPENING_FPS,
  OPENING_MAX_SECONDS,
  OPENING_MIN_SECONDS,
  openingMatch,
} from './frame-match';

// Whole-episode frame hashes for recap / preview matching; bump when frame-match's thumbnail
// settings change (the cache file name carries it).
const FRAMES_VERSION = 1;
// Earlier episodes a recap's clips are looked for in (the season premiere: last season's end).
const RECAP_EARLIER_EPISODES = 3;

// Title cards can be short (Loudermilk's is ~8–10s), so accept 6s spans, but anything under
// 15s needs a 2/3 majority of episodes agreeing on the same position (rules out logo stings).
const INTRO_MIN_SECONDS = 6;
const INTRO_MAX_SECONDS = 120;
const INTRO_SHORT_RULE: IShortSpanRule = { belowSeconds: 15, fraction: 2 / 3, maxStartSpread: 3 };
// Closing themes are often remixed or cut short per episode, so accept shorter shared runs.
const CREDITS_MIN_SECONDS = 10;
const CREDITS_MAX_SECONDS = 300;
// Credits that end this close to EOF are extended to the end of the file.
const CREDITS_EOF_SNAP_SECONDS = 15;
// Video fallback: credits on a dark background show up as one long mostly-dark run that lasts
// until (nearly) the end. A trailing logo card of up to CREDITS_EOF_SNAP_SECONDS is allowed.
const DARK_WINDOW_SECONDS = 180;
const DARK_MIN_SECONDS = 10;
// Gaps this short inside a dark run (a brighter credit card) do not split it.
const DARK_MERGE_GAP_SECONDS = 1.5;
// Bump when the dark-run detection settings change: forces one more read of the video.
const DARK_SCAN_VERSION = 1;

interface ISeasonFile {
  file: MediaFile;
  episode: Episode;
}

// A file that ffmpeg fails to read this many runs in a row (same size and mtime) is left alone
// until it changes, instead of being re-read every night.
const MAX_ANALYSIS_FAILURES = 3;

/** Files one run takes on at most (whole seasons, so a little less); the rest waits for the next run. */
export const DETECT_BATCH_FILES = 1000;

/**
 * What a detect run decides per file: the intro and the credits (audio fingerprints, cheap), or
 * the recap / preview before the intro ("opening": frames of whole episodes, slow). Openings are
 * their own run, after intros are decided, so they never hold up intros and credits.
 */
export type DetectKind = SegmentKind | 'opening';

export interface IDetectCounts {
  /** Files of this run that need the kind. */
  total: number;
  processed: number;
  failed: number;
}

export interface ILibraryCounts {
  processed: number;
  failed: number;
  pending: number;
}

export interface IDetectRunOptions {
  /** Intro and / or credits, or opening alone. */
  kinds: DetectKind[];
  shouldPause?: () => boolean | Promise<boolean>;
  limit?: number;
  /** Only these shows (a show's "Detect intros & credits again"); all shows when left out. */
  seriesIds?: string[];
  /** Decide again even where already decided (a fix to try on a show), instead of only what's missing. */
  force?: boolean;
  /** Once the batch is picked, then after every file. */
  onProgress?: (counts: Map<DetectKind, IDetectCounts>) => void;
}

export interface IDetectRunResult {
  /** The maintenance window ended before the batch was through. */
  stopped: boolean;
  /** Files are left for another run. */
  more: boolean;
  counts: Map<DetectKind, IDetectCounts>;
  message: string;
}

interface IPlannedSeason {
  season: Season;
  files: ISeasonFile[];
  pending: ISeasonFile[];
  label: string;
}

// Bump when fingerprint settings change: fingerprints are recomputed from the local audio copy.
const FINGERPRINT_VERSION = 2;
// Bump when the audio copy format changes: forces one more read of the library files.
const SEGMENT_AUDIO_VERSION = 1;

type WindowPart = 'head' | 'tail';

interface IAudioWindow {
  start: number;
  duration: number;
}

interface IFingerprintCache {
  fileId: string;
  size: number;
  mtime: number;
  version?: number;
  head?: number[];
  tail?: number[];
}

interface ISegmentAudioMeta {
  fileId: string;
  size: number;
  mtime: number;
  version: number;
  head?: IAudioWindow;
  tail?: IAudioWindow;
}

/**
 * Cache files (audio copies, fingerprints, dark scans) are named by the file's content (size +
 * mtime), not its library row id: a folder that is removed and re-added gets new ids but reuses
 * every cache, so nothing is read from the library again.
 */
const cacheKey = (file: { size: number; mtime: number }) => `${file.size}-${file.mtime}`;
const LEGACY_ID_NAME = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(-dark)?\.json$/i;
// Caches for content no longer in the library are kept this long (a re-add within it is free).
const CACHE_ORPHAN_DAYS = 30;

const windowCovers = (saved: IAudioWindow | undefined, wanted: IAudioWindow) => Boolean(
  saved
  && saved.start <= wanted.start + 0.05
  && saved.start + saved.duration >= wanted.start + wanted.duration - 0.05,
);

@Injectable()
export class SegmentDetectService {
  private readonly logger = new Logger(SegmentDetectService.name);
  private cachesMigrated = false;
  /** The run in progress: files still to report (and what each needs), counts so far. */
  private batch: {
    needs: Map<string, DetectKind[]>;
    counts: Map<DetectKind, IDetectCounts>;
    done: number;
    total: number;
    onProgress?: (counts: Map<DetectKind, IDetectCounts>) => void;
  } | null = null;

  constructor(
    @InjectRepository(Season) private readonly seasons: Repository<Season>,
    @InjectRepository(MediaSegment) private readonly segments: Repository<MediaSegment>,
    @InjectRepository(SegmentAnalysis) private readonly analyses: Repository<SegmentAnalysis>,
    @InjectRepository(SchedulerSettings) private readonly settings: Repository<SchedulerSettings>,
    private readonly ffmpeg: FfmpegService,
    private readonly jobs: LibraryJobService,
  ) {}

  async run(opts: IDetectRunOptions): Promise<IDetectRunResult> {
    const kinds = opts.kinds;
    // One show on request: all of it now, not a nightly-sized slice.
    const limit = opts.limit ?? (opts.seriesIds ? Number.POSITIVE_INFINITY : DETECT_BATCH_FILES);
    const counts = new Map<DetectKind, IDetectCounts>(kinds.map((kind) => [kind, { total: 0, processed: 0, failed: 0 }]));
    if (!kinds.length) return { stopped: false, more: false, counts, message: 'Nothing to detect' };
    const openings = kinds.includes('opening');
    if (openings && kinds.length > 1) throw new Error('Openings are detected in a run of their own');
    const what = openings ? 'Recaps and previews' : 'Intros and credits';
    // Only the fields detection uses: a full join repeats each show's TMDB JSON (and each file's
    // ffprobe JSON) on every episode row, which reached ~3 GB on a 9k-file library and ran the
    // server out of memory.
    const rows = await this.seasons.find({
      relations: { series: true, episodes: { files: true } },
      select: {
        id: true,
        seasonNumber: true,
        series: { id: true, title: true },
        episodes: {
          id: true,
          episodeNumber: true,
          files: { id: true, episodeId: true, path: true, size: true, mtime: true, duration: true },
        },
      },
    });
    this.cachesMigrate();
    if (opts.seriesIds) {
      const wanted = new Set(opts.seriesIds);
      rows.splice(0, rows.length, ...rows.filter((season) => season.series && wanted.has(season.series.id)));
    }
    rows.sort((a, b) => {
      const title = (a.series?.title || '').localeCompare(b.series?.title || '');
      if (title) return title;
      return a.seasonNumber - b.seasonNumber;
    });
    const settings = await this.settingsGet();

    // This run's batch: whole seasons (episodes are compared with each other), in title order,
    // up to `limit` files that still need a kind. Seasons that don't fit wait for the next run.
    const analyses = new Map((await this.analyses.find()).map((row) => [row.fileId, row]));
    const needsOf = (file: MediaFile): DetectKind[] => {
      const row = analyses.get(file.id);
      // The opening is looked for once the intro is decided (it ends where the intro starts).
      if (!row || row.size !== file.size || row.mtime !== file.mtime || (row.version || 0) < SEGMENT_ANALYSIS_VERSION) {
        return kinds.filter((kind) => kind !== 'opening');
      }
      if ((row.failures || 0) >= MAX_ANALYSIS_FAILURES && !opts.force) return [];
      if (opts.force) return kinds.filter((kind) => kind !== 'opening' || row.introStatus != null);
      return kinds.filter((kind) => {
        if (kind === 'intro') return row.introStatus == null;
        if (kind === 'credits') return row.creditsStatus == null || (row.creditsVersion || 0) < CREDITS_ANALYSIS_VERSION;
        return row.introStatus != null && row.openingStatus == null;
      });
    };
    const plan: IPlannedSeason[] = [];
    const needs = new Map<string, DetectKind[]>();
    let more = false;
    for (const season of rows) {
      const files = this.seasonFiles(season);
      const pending: Array<{ row: ISeasonFile; needs: DetectKind[] }> = [];
      let offline = 0;
      for (const row of files) {
        const fileNeeds = needsOf(row.file);
        if (!fileNeeds.length) continue;
        // Drive unplugged or file moved: try again next run (never record "no intro" for it).
        if (!fs.existsSync(row.file.path)) offline += 1;
        else pending.push({ row, needs: fileNeeds });
      }
      const label = `${season.series?.title || 'Series'} S${String(season.seasonNumber).padStart(2, '0')}`;
      if (offline) this.logger.warn(`${label}: ${offline} file${offline === 1 ? '' : 's'} not reachable, skipped`);
      if (!pending.length) continue;
      if (needs.size && needs.size + pending.length > limit) {
        more = true;
        continue;
      }
      for (const item of pending) {
        needs.set(item.row.file.id, item.needs);
        for (const kind of item.needs) counts.get(kind)!.total += 1;
      }
      plan.push({ season, files, pending: pending.map((item) => item.row), label });
    }
    this.batch = { needs, counts, done: 0, total: needs.size, onProgress: opts.onProgress };
    opts.onProgress?.(counts);

    // One lane per library drive, run side by side: each drive gets its own read slots
    // (common/drive-limit), so X:, Y: and Z: are all busy instead of one at a time.
    const lanes = new Map<string, IPlannedSeason[]>();
    for (const item of plan) {
      const key = driveKeyOf(item.pending[0].file.path);
      lanes.set(key, [...(lanes.get(key) || []), item]);
    }
    // Each season's previous season (same show, regular seasons): a premiere's recap shows it.
    const previousSeason = new Map<string, ISeasonFile[]>();
    const bySeries = new Map<string, Season[]>();
    for (const season of rows) {
      const id = season.series?.id;
      if (!id || season.seasonNumber <= 0) continue;
      bySeries.set(id, [...(bySeries.get(id) || []), season]);
    }
    for (const list of bySeries.values()) {
      list.sort((a, b) => a.seasonNumber - b.seasonNumber);
      for (let i = 1; i < list.length; i += 1) previousSeason.set(list[i].id, this.seasonFiles(list[i - 1]));
    }
    const laneText = [...lanes.entries()].map(([key, list]) => `${key} ${list.length}`).join(', ');
    this.logger.log(`Detect ${kinds.map((kind) => (kind === 'opening' ? 'recap/preview' : kind)).join('+')}: ${needs.size} file${needs.size === 1 ? '' : 's'} in ${plan.length} season${plan.length === 1 ? '' : 's'}${more ? ', more next run' : ''} (${laneText || 'nothing to do'}; ${driveLimitText()}, ${this.ffmpeg.gpuLimitText()}, ${this.ffmpeg.concurrencyGet()} ffmpeg at a time)`);
    let paused = false;
    try {
      const laneRun = async (list: IPlannedSeason[]) => {
        for (const item of list) {
          this.jobs.throwIfCancelled();
          if (paused) return;
          if (await opts.shouldPause?.()) {
            paused = true;
            this.logger.log(`Paused before ${item.label}`);
            return;
          }
          this.emitTask(`${what} · ${item.label}`);
          this.logger.log(`${item.label}: analyzing ${item.pending.length}/${item.files.length} files${openings ? ' for recaps / previews' : ''}`);
          try {
            if (openings) await this.seasonOpenings(item.files, item.pending, { label: item.label }, previousSeason.get(item.season.id) || []);
            else await this.seasonAnalyze(item.season, item.files, item.pending, kinds as SegmentKind[], { label: item.label });
          } catch (err) {
            if (this.jobs.isCancelled()) throw err;
            this.logger.error(`Failed ${item.label}: ${err instanceof Error ? err.stack || err.message : err}`);
          }
          // Whatever the season left unreported (it failed part-way) counts as failed.
          if (!this.jobs.isCancelled()) for (const row of item.pending) this.fileReport(row.file.id, []);
        }
      };
      await Promise.all([...lanes.values()].map(laneRun));
    } finally {
      this.batch = null;
    }
    const done = [...counts.values()].reduce((max, c) => Math.max(max, c.processed + c.failed), 0);
    if (paused) {
      this.logger.log(`Detect paused: analyzed ${done} episode file${done === 1 ? '' : 's'} this run`);
      return { stopped: true, more: true, counts, message: 'Paused until the next maintenance window' };
    }
    settings.resumeSeasonId = null;
    await this.settings.save(settings);
    if (!more) this.cachesPrune(new Set(rows.flatMap((season) => this.seasonFiles(season).map((row) => cacheKey(row.file)))));
    this.logger.log(`Detect finished: analyzed ${done} episode file${done === 1 ? '' : 's'}${more ? ', more next run' : ''}`);
    const message = done ? `Analyzed ${done} episode file${done === 1 ? '' : 's'}` : 'All seasons are up to date';
    return { stopped: false, more, counts, message };
  }

  /**
   * Episode files per kind: processed (decided for their current content), failed (the last try
   * couldn't read them) and pending (not tried yet, changed since, or on a drive that's offline).
   */
  async libraryCounts(): Promise<Record<DetectKind, ILibraryCounts>> {
    const fresh = `a.fileId IS NOT NULL AND a.size = f.size AND a.mtime = f.mtime AND a.version >= ${SEGMENT_ANALYSIS_VERSION}`;
    const intro = `(${fresh} AND a.introStatus IS NOT NULL)`;
    const credits = `(${fresh} AND a.creditsStatus IS NOT NULL AND a.creditsVersion >= ${CREDITS_ANALYSIS_VERSION})`;
    const opening = `(${fresh} AND a.openingStatus IS NOT NULL)`;
    const rows: Array<Record<string, unknown>> = await this.analyses.query(`
      SELECT
        SUM(CASE WHEN ${intro} THEN 1 ELSE 0 END) AS introDone,
        SUM(CASE WHEN NOT ${intro} AND ${fresh} AND a.failures > 0 THEN 1 ELSE 0 END) AS introFailed,
        SUM(CASE WHEN ${credits} THEN 1 ELSE 0 END) AS creditsDone,
        SUM(CASE WHEN NOT ${credits} AND ${fresh} AND a.failures > 0 THEN 1 ELSE 0 END) AS creditsFailed,
        SUM(CASE WHEN ${opening} THEN 1 ELSE 0 END) AS openingDone,
        SUM(CASE WHEN NOT ${opening} AND ${fresh} AND a.failures > 0 THEN 1 ELSE 0 END) AS openingFailed,
        COUNT(*) AS files
      FROM media_files f
      JOIN episodes e ON e.id = f.episodeId
      JOIN seasons s ON s.id = e.seasonId
      LEFT JOIN segment_analyses a ON a.fileId = f.id`);
    const row = rows[0] || {};
    const files = Number(row.files || 0);
    const kind = (done: unknown, failed: unknown): ILibraryCounts => {
      const processed = Number(done || 0);
      const failedCount = Number(failed || 0);
      return { processed, failed: failedCount, pending: Math.max(0, files - processed - failedCount) };
    };
    return {
      intro: kind(row.introDone, row.introFailed),
      credits: kind(row.creditsDone, row.creditsFailed),
      opening: kind(row.openingDone, row.openingFailed),
    };
  }

  /** Progress for the task bar: files of this run done / in it. */
  private emitTask(message: string) {
    this.jobs.emit('task', this.batch?.done ?? 0, this.batch?.total ?? 0, message);
  }

  /** A file of the batch is through: `ok` are the kinds it now has an answer for. */
  private fileReport(fileId: string, ok: DetectKind[]) {
    const batch = this.batch;
    const fileNeeds = batch?.needs.get(fileId);
    if (!batch || !fileNeeds) return;
    batch.needs.delete(fileId);
    for (const kind of fileNeeds) {
      const count = batch.counts.get(kind);
      if (!count) continue;
      if (ok.includes(kind)) count.processed += 1;
      else count.failed += 1;
    }
    batch.done += 1;
    batch.onProgress?.(batch.counts);
  }

  private seasonFiles(season: Season): ISeasonFile[] {
    const episodes = (season.episodes || []).slice().sort((a, b) => a.episodeNumber - b.episodeNumber);
    const rows: ISeasonFile[] = [];
    for (const episode of episodes) {
      for (const file of episode.files || []) {
        if (file.episodeId) rows.push({ file, episode });
      }
    }
    return rows;
  }

  private async seasonAnalyze(
    _season: Season,
    files: ISeasonFile[],
    pending: ISeasonFile[],
    kinds: SegmentKind[],
    progress: { label: string },
  ) {
    const wantIntro = kinds.includes('intro');
    const wantCredits = kinds.includes('credits');
    const caps = await this.ffmpeg.capabilities();
    const heads: Array<Uint32Array | null> = new Array(files.length).fill(null);
    const tails: Array<Uint32Array | null> = new Array(files.length).fill(null);
    // Per file: the head/tail audio could not be read (ffmpeg error, not "no audio").
    const headFailed: boolean[] = new Array(files.length).fill(false);
    const tailFailed: boolean[] = new Array(files.length).fill(false);
    const needPrint = files.length >= 2 && caps.chromaprint;
    const slots = this.ffmpeg.concurrencyGet();

    if (needPrint) {
      this.logger.log(`${progress.label}: fingerprinting ${files.length} files`);
      let printed = 0;
      await mapPool(files, slots, async (row, i) => {
        if (this.jobs.isCancelled()) return;
        const ep = episodeLabel(row.episode);
        const loaded = await this.fingerprintLoad(row.file, `${progress.label} ${ep}`);
        heads[i] = loaded.head;
        tails[i] = loaded.tail;
        headFailed[i] = loaded.headFailed;
        tailFailed[i] = loaded.tailFailed;
        printed += 1;
        this.emitTask(`${progress.label} ${ep} · fingerprint ${printed}/${files.length}`);
      });
      this.jobs.throwIfCancelled();
      this.logger.log(`${progress.label}: fingerprints ready, comparing episodes`);
    }
    let headMatches: FingerprintMatches = new Map();
    let tailMatches: FingerprintMatches = new Map();
    if (needPrint) {
      const started = Date.now();
      this.emitTask(`${progress.label} · comparing fingerprints`);
      if (wantIntro) headMatches = await seasonMatches(heads);
      if (wantCredits) tailMatches = await seasonMatches(tails);
      this.logger.log(`${progress.label}: compared fingerprints in ${((Date.now() - started) / 1000).toFixed(1)}s`);
    }

    // The season's usual audio-credits length: an episode far below it gets its picture checked.
    const creditsUsual = needPrint && wantCredits
      ? creditsUsualSeconds(files.map((_, i) => {
        const span = majoritySpan(tails, tailMatches, i, CREDITS_MIN_SECONDS, CREDITS_MAX_SECONDS);
        return span ? span.end - span.start : 0;
      }))
      : null;

    let analyzed = 0;
    await mapPool(pending, slots, async (row) => {
      // Stopped from Settings: files not started yet wait for the next run.
      if (this.jobs.isCancelled()) return;
      const ep = episodeLabel(row.episode);
      const fileLabel = `${progress.label} ${ep}`;
      try {
        this.emitTask(`${fileLabel} · analyze`);
        const missing: SegmentKind[] = [];
        if (wantIntro) missing.push('intro');
        if (wantCredits) missing.push('credits');
        const found = new Map<SegmentKind, { start: number; end: number; source: SegmentSource }>();
        // Reads that failed: a kind left without a result because of one isn't "none", it's unknown.
        let chaptersFailed = false;
        let darkFailed = false;

        try {
          const chapters = await this.ffmpeg.chapters(row.file.path);
          for (const chapter of chapters) {
            const kind = chapterKindFromTitle(chapter.title);
            if (!kind || !missing.includes(kind) || found.has(kind)) continue;
            found.set(kind, { start: chapter.start, end: chapter.end, source: 'chapter' });
          }
        } catch (err) {
          chaptersFailed = true;
          this.logger.warn(`chapters failed for ${row.file.path}: ${err instanceof Error ? err.message : err}`);
        }

        const index = files.findIndex((item) => item.file.id === row.file.id);
        if (needPrint) {
          if (index >= 0) {
            if (wantIntro && !found.has('intro')) {
              const span = majoritySpan(heads, headMatches, index, INTRO_MIN_SECONDS, INTRO_MAX_SECONDS, INTRO_SHORT_RULE);
              if (span) {
                this.logger.debug(`${fileLabel}: intro shared with ${span.votes}/${span.compared} episodes`);
                const duration = row.file.duration || span.end;
                found.set('intro', {
                  start: Math.max(0, span.start),
                  end: Math.min(duration, Math.max(span.start + 1, span.end)),
                  source: 'chromaprint',
                });
              }
            }
            if (wantCredits && !found.has('credits')) {
              const duration = row.file.duration || 0;
              const tailWindow = Math.min(300, Math.max(0, duration));
              const tailOffset = Math.max(0, duration - tailWindow);
              const span = majoritySpan(tails, tailMatches, index, CREDITS_MIN_SECONDS, CREDITS_MAX_SECONDS);
              if (span) {
                this.logger.debug(`${fileLabel}: credits shared with ${span.votes}/${span.compared} episodes`);
                let end = Math.min(duration, Math.max(tailOffset + span.start + 1, tailOffset + span.end));
                if (duration - end <= CREDITS_EOF_SNAP_SECONDS) end = duration;
                const credits = { start: Math.max(0, tailOffset + span.start), end, source: 'chromaprint' as SegmentSource };
                // Only the last seconds matched the season (its own, longer edit of the theme):
                // a dark credits roll that contains them shows where the credits really start.
                if (creditsUsual !== null && creditsLookShort(credits, creditsUsual) && caps.blackframe && duration > 0) {
                  this.emitTask(`${fileLabel} · dark credits`);
                  try {
                    const darkStart = creditsStartWithDark(
                      credits, await this.darkCreditsRun(row.file, fileLabel), duration, creditsUsual, DARK_MERGE_GAP_SECONDS,
                    );
                    if (darkStart !== null) {
                      this.logger.debug(`${fileLabel}: short audio credits from ${credits.start.toFixed(1)}s, dark roll from ${darkStart.toFixed(1)}s`);
                      credits.start = darkStart;
                      credits.source = 'blackframe';
                    }
                  } catch (err) {
                    // Keeps the audio credits: they're right, just maybe late.
                    this.logger.warn(`blackdetect failed for ${row.file.path}: ${err instanceof Error ? err.message : err}`);
                  }
                }
                found.set('credits', credits);
              }
            }
          }
        }

        if (wantCredits && !found.has('credits') && caps.blackframe && (row.file.duration || 0) > 0) {
          const duration = row.file.duration as number;
          this.emitTask(`${fileLabel} · dark credits`);
          try {
            const run = await this.darkCreditsRun(row.file, fileLabel);
            if (run) found.set('credits', { start: run.start, end: duration, source: 'blackframe' });
          } catch (err) {
            darkFailed = true;
            this.logger.warn(`blackdetect failed for ${row.file.path}: ${err instanceof Error ? err.message : err}`);
          }
        }

        const unknown = (kind: SegmentKind) => !found.has(kind) && (
          chaptersFailed
          || (needPrint && index >= 0 && (kind === 'intro' ? headFailed[index] : tailFailed[index]))
          || (kind === 'credits' && darkFailed)
        );
        const decided = missing.filter((kind) => !unknown(kind));
        const failed = decided.length < missing.length;
        // Stopped from Settings: reads were cut off, not unreadable. The file waits for next run.
        if (failed && this.jobs.isCancelled()) return;
        if (failed) this.logger.warn(`${fileLabel}: could not read ${missing.filter(unknown).join(' + ')}, will retry next run`);

        for (const kind of decided) {
          const hit = found.get(kind);
          await this.segments.delete({ fileId: row.file.id, kind });
          if (hit) {
            await this.segments.save(this.segments.create({
              fileId: row.file.id,
              episodeId: row.episode.id,
              kind,
              startSeconds: Math.max(0, hit.start),
              endSeconds: Math.max(hit.start + 1, hit.end),
              source: hit.source,
            }));
          }
        }
        await this.analysisWrite(row.file, decided, found, failed);
        this.fileReport(row.file.id, decided);
        analyzed += 1;
        this.emitTask(`${fileLabel} · analyzed ${analyzed}/${pending.length}`);
        this.logger.log(`${fileLabel}: intro=${hitText(found.get('intro'))} credits=${hitText(found.get('credits'))}`);
      } catch (err) {
        if (this.jobs.isCancelled()) return;
        this.logger.error(`${fileLabel} failed: ${err instanceof Error ? err.stack || err.message : err}`);
        this.fileReport(row.file.id, []);
        // Counts towards giving up on the file, like a read that fails.
        await this.analysisWrite(row.file, [], new Map(), true).catch(() => undefined);
      }
    });
  }

  /**
   * Recap / preview before the intro, for files whose intro is already decided (read back from
   * the stored segments). Episodes without an intro, or with under OPENING_MIN_SECONDS before
   * it, are decided as "none" without reading any video.
   */
  private async seasonOpenings(
    files: ISeasonFile[],
    pending: ISeasonFile[],
    progress: { label: string },
    previousSeason: ISeasonFile[],
  ) {
    let analyzed = 0;
    await mapPool(pending, this.ffmpeg.concurrencyGet(), async (row) => {
      // Stopped from Settings: files not started yet wait for the next run.
      if (this.jobs.isCancelled()) return;
      const fileLabel = `${progress.label} ${episodeLabel(row.episode)}`;
      try {
        this.emitTask(`${fileLabel} · recap check`);
        const intro = await this.segments.findOne({ where: { fileId: row.file.id, kind: 'intro' } });
        let opening: IOpeningMatch | null;
        try {
          opening = await this.openingDetect(row, intro ? { start: intro.startSeconds, end: intro.endSeconds } : undefined, files, previousSeason, fileLabel);
        } catch (err) {
          // Stopped from Settings: reads were cut off, not unreadable.
          if (this.jobs.isCancelled()) return;
          this.logger.warn(`${fileLabel}: could not read recap / preview, will retry next run: ${err instanceof Error ? err.message : err}`);
          await this.openingWrite(row.file, null);
          this.fileReport(row.file.id, []);
          return;
        }
        await this.segments.delete({ fileId: row.file.id, kind: 'recap' });
        await this.segments.delete({ fileId: row.file.id, kind: 'preview' });
        if (opening) {
          await this.segments.save(this.segments.create({
            fileId: row.file.id,
            episodeId: row.episode.id,
            kind: opening.kind,
            startSeconds: opening.start,
            endSeconds: opening.end,
            source: 'frames',
          }));
        }
        await this.openingWrite(row.file, opening ? 'found' : 'none');
        this.fileReport(row.file.id, ['opening']);
        analyzed += 1;
        this.emitTask(`${fileLabel} · analyzed ${analyzed}/${pending.length}`);
        const text = opening
          ? `${opening.kind} ${spanText(opening.start, opening.end)} (${Math.round(opening.coverage * 100)}% of ${opening.scored} frames)`
          : 'none';
        this.logger.log(`${fileLabel}: opening=${text}`);
      } catch (err) {
        if (this.jobs.isCancelled()) return;
        this.logger.error(`${fileLabel} failed: ${err instanceof Error ? err.stack || err.message : err}`);
        this.fileReport(row.file.id, []);
        await this.openingWrite(row.file, null).catch(() => undefined);
      }
    });
  }

  /**
   * Records the opening decision (null: it could not be read, which counts towards giving up on
   * the file). Leaves the intro / credits results alone. A row for another version of the file
   * is left alone too: the intro pass resets it first.
   */
  private async openingWrite(file: MediaFile, status: SegmentAnalysisStatus | null) {
    const row = await this.analyses.findOne({ where: { fileId: file.id } });
    if (!row || row.size !== file.size || row.mtime !== file.mtime || (row.version || 0) < SEGMENT_ANALYSIS_VERSION) return;
    if (status) row.openingStatus = status;
    else row.failures = (row.failures || 0) + 1;
    row.analyzedAt = new Date();
    await this.analyses.save(row);
  }

  /**
   * Records the kinds decided this run (`kinds`); `failed` means some kind could not be read and
   * stays unknown, which counts towards giving up on the file.
   */
  private async analysisWrite(
    file: MediaFile,
    kinds: SegmentKind[],
    found: Map<SegmentKind, { start: number; end: number; source: SegmentSource }>,
    failed: boolean,
  ) {
    let row = await this.analyses.findOne({ where: { fileId: file.id } });
    if (!row) {
      row = this.analyses.create({
        fileId: file.id,
        introStatus: null,
        creditsStatus: null,
        openingStatus: null,
        failures: 0,
      });
    }
    if (row.size !== file.size || row.mtime !== file.mtime || (row.version || 0) < SEGMENT_ANALYSIS_VERSION) {
      // Results for another version of the file (or older logic) don't carry over.
      row.introStatus = null;
      row.creditsStatus = null;
      row.creditsVersion = 0;
      row.openingStatus = null;
      row.failures = 0;
    }
    row.size = file.size;
    row.mtime = file.mtime;
    row.version = SEGMENT_ANALYSIS_VERSION;
    row.analyzedAt = new Date();
    row.failures = failed ? (row.failures || 0) + 1 : 0;
    if (kinds.includes('intro')) row.introStatus = (found.has('intro') ? 'found' : 'none') as SegmentAnalysisStatus;
    if (kinds.includes('credits')) {
      row.creditsStatus = (found.has('credits') ? 'found' : 'none') as SegmentAnalysisStatus;
      row.creditsVersion = CREDITS_ANALYSIS_VERSION;
    }
    await this.analyses.save(row);
  }

  /**
   * The recap or preview before this episode's intro (tasks/frame-match), or null. Only openings
   * of OPENING_MIN_SECONDS+ are checked: the opening's frames against the episode itself after
   * its intro (a preview) and against the RECAP_EARLIER_EPISODES episodes before it (a recap),
   * leaving out their own openings and intros (recurring title cards aren't clips).
   */
  private async openingDetect(
    row: ISeasonFile,
    intro: { start: number; end: number } | undefined,
    files: ISeasonFile[],
    previousSeason: ISeasonFile[],
    label: string,
  ): Promise<IOpeningMatch | null> {
    if (!intro || intro.start < OPENING_MIN_SECONDS) return null;
    this.emitTask(`${label} · recap check`);
    const openingRaw = await this.ffmpeg.frameThumbs(row.file.path, 0, Math.min(intro.start, OPENING_MAX_SECONDS), OPENING_FPS, driveWeightOf(row.file));
    const opening = frameHashes(openingRaw, 0, OPENING_FPS);
    const sources: IMatchSource[] = [{ hashes: await this.bodyFrames(row.file, label), from: intro.end, to: Infinity, kind: 'self' }];
    // The nearest earlier episodes (one file each, never another copy of this one).
    const index = files.findIndex((item) => item.file.id === row.file.id);
    const before = [...previousSeason, ...files.slice(0, Math.max(0, index))];
    const earlier: ISeasonFile[] = [];
    for (let i = before.length - 1; i >= 0 && earlier.length < RECAP_EARLIER_EPISODES; i -= 1) {
      const item = before[i];
      if (item.episode.id === row.episode.id || earlier.some((e) => e.episode.id === item.episode.id)) continue;
      if (!fs.existsSync(item.file.path)) continue;
      earlier.push(item);
    }
    for (const item of earlier) {
      const itsIntro = await this.segments.findOne({ where: { fileId: item.file.id, kind: 'intro' } });
      sources.push({
        hashes: await this.bodyFrames(item.file, label),
        from: itsIntro ? itsIntro.endSeconds : OPENING_MAX_SECONDS,
        to: Infinity,
        kind: 'earlier',
      });
    }
    return openingMatch(opening, sources, intro.start);
  }

  /** In-flight whole-episode frame decodes, so two episodes needing the same one share it. */
  private readonly framesInFlight = new Map<string, Promise<IFrameHashes>>();

  private bodyFrames(file: MediaFile, label: string): Promise<IFrameHashes> {
    const key = cacheKey(file);
    let pending = this.framesInFlight.get(key);
    if (!pending) {
      pending = this.bodyFramesLoad(file, label).finally(() => this.framesInFlight.delete(key));
      this.framesInFlight.set(key, pending);
    }
    return pending;
  }

  /** Frame hashes through the whole episode, cached next to the audio copies (~50 KB each). */
  private async bodyFramesLoad(file: MediaFile, label: string): Promise<IFrameHashes> {
    const dest = this.audioPaths(file).frames;
    try {
      if (fs.existsSync(dest)) {
        const buf = fs.readFileSync(dest);
        const count = Math.floor(buf.length / 8);
        const hi = new Uint32Array(count);
        const lo = new Uint32Array(count);
        for (let i = 0; i < count; i += 1) {
          hi[i] = buf.readUInt32LE(i * 8);
          lo[i] = buf.readUInt32LE(i * 8 + 4);
        }
        if (count) return { start: 0, fps: BODY_FPS, hi, lo };
      }
    } catch (err) {
      this.logger.warn(`${label}: could not read frame cache: ${err instanceof Error ? err.message : err}`);
    }
    if (!fs.existsSync(file.path)) throw new Error(`not reachable: ${file.path}`);
    const started = Date.now();
    const hashes = frameHashes(await this.ffmpeg.frameThumbs(file.path, 0, null, BODY_FPS, driveWeightOf(file)), 0, BODY_FPS);
    if (!hashes.hi.length) throw new Error(`no frames decoded from ${file.path}`);
    this.logger.log(`${label}: frames of ${path.basename(file.path)} in ${((Date.now() - started) / 1000).toFixed(0)}s`);
    const buf = Buffer.alloc(hashes.hi.length * 8);
    for (let i = 0; i < hashes.hi.length; i += 1) {
      buf.writeUInt32LE(hashes.hi[i], i * 8);
      buf.writeUInt32LE(hashes.lo[i], i * 8 + 4);
    }
    try {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, buf);
    } catch (err) {
      this.logger.warn(`Could not cache frames for ${file.id}: ${err instanceof Error ? err.message : err}`);
    }
    return hashes;
  }

  private async fingerprintLoad(file: MediaFile, label: string): Promise<{
    head: Uint32Array | null;
    tail: Uint32Array | null;
    headFailed: boolean;
    tailFailed: boolean;
  }> {
    const dest = path.join(fingerprintsDirGet(), `${cacheKey(file)}.json`);
    let cache: IFingerprintCache | null = null;
    try {
      if (fs.existsSync(dest)) {
        cache = JSON.parse(fs.readFileSync(dest, 'utf8')) as IFingerprintCache;
        if (cache.size !== file.size || cache.mtime !== file.mtime) cache = null;
      }
    } catch (err) {
      this.logger.warn(`${label}: could not read fingerprint cache: ${err instanceof Error ? err.message : err}`);
      cache = null;
    }
    if (cache && cache.version !== FINGERPRINT_VERSION) cache = null;
    const windows = this.analysisWindows(file);
    let head: Uint32Array | null = cache?.head ? fingerprintFromJson(cache.head) : null;
    let tail: Uint32Array | null = cache?.tail ? fingerprintFromJson(cache.tail) : null;
    let headFailed = false;
    let tailFailed = false;
    if (!head || !tail) {
      const meta = this.audioMetaLoad(file);
      if (!head) ({ print: head, failed: headFailed } = await this.fingerprintFromAudio(file, 'head', windows.head, meta, label));
      if (!tail) ({ print: tail, failed: tailFailed } = await this.fingerprintFromAudio(file, 'tail', windows.tail, meta, label));
    }
    const next: IFingerprintCache = {
      fileId: file.id,
      size: file.size,
      mtime: file.mtime,
      version: FINGERPRINT_VERSION,
      head: head ? fingerprintToJson(head) : undefined,
      tail: tail ? fingerprintToJson(tail) : undefined,
    };
    try {
      fs.mkdirSync(fingerprintsDirGet(), { recursive: true });
      fs.writeFileSync(dest, JSON.stringify(next));
    } catch (err) {
      this.logger.warn(`Could not cache fingerprint for ${file.id}: ${err instanceof Error ? err.message : err}`);
    }
    return { head, tail, headFailed, tailFailed };
  }

  /** The parts of each episode the analysis looks at: first 25% (30s–10min) and last 5 min. */
  private analysisWindows(file: MediaFile): Record<WindowPart, IAudioWindow> {
    const duration = file.duration || 0;
    const headDur = duration > 0 ? Math.min(600, Math.max(30, duration * 0.25)) : 600;
    const tailDur = duration > 0 ? Math.min(300, duration) : 300;
    const tailStart = duration > 0 ? Math.max(0, duration - tailDur) : 0;
    return { head: { start: 0, duration: headDur }, tail: { start: tailStart, duration: tailDur } };
  }

  private audioPaths(file: MediaFile) {
    const dir = segmentAudioDirGet();
    const key = cacheKey(file);
    return {
      dir,
      meta: path.join(dir, `${key}.json`),
      head: path.join(dir, `${key}-head.opus`),
      tail: path.join(dir, `${key}-tail.opus`),
      dark: path.join(dir, `${key}-dark.json`),
      frames: path.join(dir, `${key}-frames-v${FRAMES_VERSION}.bin`),
    };
  }

  /**
   * One-time rename of caches named by file id (older builds) to content keys, using the size and
   * mtime stored inside each one. Recovers caches of files whose library rows were re-created.
   */
  private cachesMigrate() {
    if (this.cachesMigrated) return;
    this.cachesMigrated = true;
    let moved = 0;
    const move = (from: string, to: string) => {
      try {
        if (!fs.existsSync(from)) return;
        if (fs.existsSync(to)) fs.unlinkSync(from);
        else fs.renameSync(from, to);
        moved += 1;
      } catch { /* leave it; it just won't be reused */ }
    };
    const keyOf = (jsonPath: string): string | null => {
      try {
        const raw = JSON.parse(fs.readFileSync(jsonPath, 'utf8')) as { size?: number; mtime?: number };
        return typeof raw.size === 'number' && typeof raw.mtime === 'number' ? cacheKey({ size: raw.size, mtime: raw.mtime }) : null;
      } catch {
        return null;
      }
    };
    const listOf = (dir: string) => { try { return fs.readdirSync(dir); } catch { return []; } };
    const prints = fingerprintsDirGet();
    for (const name of listOf(prints)) {
      const m = LEGACY_ID_NAME.exec(name);
      if (!m || m[2]) continue;
      const key = keyOf(path.join(prints, name));
      if (key) move(path.join(prints, name), path.join(prints, `${key}.json`));
    }
    const audio = segmentAudioDirGet();
    for (const name of listOf(audio)) {
      const m = LEGACY_ID_NAME.exec(name);
      if (!m) continue;
      const key = keyOf(path.join(audio, name));
      if (!key) continue;
      if (m[2]) {
        move(path.join(audio, name), path.join(audio, `${key}-dark.json`));
        continue;
      }
      move(path.join(audio, `${m[1]}-head.opus`), path.join(audio, `${key}-head.opus`));
      move(path.join(audio, `${m[1]}-tail.opus`), path.join(audio, `${key}-tail.opus`));
      move(path.join(audio, name), path.join(audio, `${key}.json`));
    }
    if (moved) this.logger.log(`Renamed ${moved} segment cache file(s) to content keys`);
  }

  /** Deletes caches of content that has not been in the library for CACHE_ORPHAN_DAYS. */
  private cachesPrune(live: Set<string>) {
    const cutoff = Date.now() - CACHE_ORPHAN_DAYS * 864e5;
    let removed = 0;
    for (const dir of [fingerprintsDirGet(), segmentAudioDirGet()]) {
      let names: string[] = [];
      try { names = fs.readdirSync(dir); } catch { continue; }
      for (const name of names) {
        const key = /^(\d+-\d+)(?:-(?:head|tail|dark|frames-v\d+))?\.(?:json|opus|bin)$/.exec(name)?.[1];
        if (!key || live.has(key)) continue;
        const full = path.join(dir, name);
        try {
          if (fs.statSync(full).mtimeMs < cutoff) {
            fs.unlinkSync(full);
            removed += 1;
          }
        } catch { /* in use or gone */ }
      }
    }
    if (removed) this.logger.log(`Removed ${removed} segment cache file(s) for files no longer in the library`);
  }

  /**
   * A credits roll on a dark background: the last long mostly-dark run that lasts until (nearly)
   * the end of the file. Returns null when credits roll over picture.
   */
  private async darkCreditsRun(file: MediaFile, label: string): Promise<{ start: number; end: number } | null> {
    const duration = file.duration || 0;
    if (duration <= 0) return null;
    const intervals = await this.darkIntervalsCached(file);
    const merged: Array<{ start: number; end: number }> = [];
    for (const item of intervals.slice().sort((a, b) => a.start - b.start)) {
      const last = merged[merged.length - 1];
      if (last && item.start - last.end <= DARK_MERGE_GAP_SECONDS) last.end = Math.max(last.end, item.end);
      else merged.push({ ...item });
    }
    const run = merged.reverse().find((item) => (
      item.end >= duration - CREDITS_EOF_SNAP_SECONDS && item.end - item.start >= DARK_MIN_SECONDS
    ));
    if (!run) return null;
    this.logger.debug(`${label}: dark credits run ${run.start.toFixed(1)}–${run.end.toFixed(1)}s of ${duration.toFixed(1)}s`);
    return run;
  }

  /** Dark intervals (absolute seconds) in the final window, cached per file: decoding video is the slow part. */
  private async darkIntervalsCached(file: MediaFile): Promise<Array<{ start: number; end: number }>> {
    const duration = file.duration || 0;
    const window = Math.min(DARK_WINDOW_SECONDS, duration);
    const windowStart = Math.max(0, duration - window);
    const paths = this.audioPaths(file);
    type DarkCache = { size: number; mtime: number; version: number; start: number; duration: number; intervals: Array<{ start: number; end: number }> };
    try {
      if (fs.existsSync(paths.dark)) {
        const cache = JSON.parse(fs.readFileSync(paths.dark, 'utf8')) as DarkCache;
        if (cache.size === file.size && cache.mtime === file.mtime && cache.version === DARK_SCAN_VERSION
          && Math.abs(cache.start - windowStart) < 0.05 && Math.abs(cache.duration - window) < 0.05) {
          return cache.intervals;
        }
      }
    } catch {
      /* rebuild below */
    }
    const local = await this.ffmpeg.blackIntervals(file.path, windowStart, window, { driveWeight: driveWeightOf(file) });
    const intervals = local.map((item) => ({ start: windowStart + item.start, end: windowStart + item.end }));
    const cache: DarkCache = { size: file.size, mtime: file.mtime, version: DARK_SCAN_VERSION, start: windowStart, duration: window, intervals };
    try {
      fs.mkdirSync(paths.dir, { recursive: true });
      fs.writeFileSync(paths.dark, JSON.stringify(cache));
    } catch (err) {
      this.logger.warn(`Could not cache dark intervals for ${file.id}: ${err instanceof Error ? err.message : err}`);
    }
    return intervals;
  }

  private audioMetaLoad(file: MediaFile): ISegmentAudioMeta {
    const fresh: ISegmentAudioMeta = { fileId: file.id, size: file.size, mtime: file.mtime, version: SEGMENT_AUDIO_VERSION };
    try {
      const paths = this.audioPaths(file);
      if (!fs.existsSync(paths.meta)) return fresh;
      const meta = JSON.parse(fs.readFileSync(paths.meta, 'utf8')) as ISegmentAudioMeta;
      if (meta.size !== file.size || meta.mtime !== file.mtime || meta.version !== SEGMENT_AUDIO_VERSION) return fresh;
      return meta;
    } catch {
      return fresh;
    }
  }

  /**
   * Fingerprints one window from the local audio copy, extracting it from the library first
   * if it is not cached (the only step that reads the original file).
   */
  private async fingerprintFromAudio(
    file: MediaFile,
    part: WindowPart,
    wanted: IAudioWindow,
    meta: ISegmentAudioMeta,
    label: string,
  ): Promise<{ print: Uint32Array | null; failed: boolean }> {
    const paths = this.audioPaths(file);
    try {
      if (!windowCovers(meta[part], wanted) || !fs.existsSync(paths[part])) {
        fs.mkdirSync(paths.dir, { recursive: true });
        await this.ffmpeg.audioExtract(file.path, wanted.start, wanted.duration, paths[part], driveWeightOf(file));
        meta[part] = { ...wanted };
        fs.writeFileSync(paths.meta, JSON.stringify(meta));
      }
      const saved = meta[part] as IAudioWindow;
      const raw = await this.ffmpeg.chromaprintRaw(paths[part], wanted.start - saved.start, wanted.duration);
      return { print: raw ? fingerprintFromBuffer(raw) : null, failed: false };
    } catch (err) {
      this.logger.warn(`${label}: ${part} audio failed: ${err instanceof Error ? err.message : err}`);
      return { print: null, failed: true };
    }
  }

  private async settingsGet() {
    let row = await this.settings.findOne({ where: { id: 'default' } });
    if (!row) {
      row = this.settings.create({ id: 'default', windowStart: 2, windowEnd: 5, pauseOnStream: true });
      await this.settings.save(row);
    }
    return row;
  }
}

const episodeLabel = (episode: Episode) => `E${String(episode.episodeNumber).padStart(2, '0')}`;

const spanText = (start: number, end: number) => `${start.toFixed(1)}–${end.toFixed(1)}s`;

const hitText = (hit?: { start: number; end: number; source: SegmentSource }) => (
  hit ? `${hit.source} ${spanText(hit.start, hit.end)}` : 'none'
);

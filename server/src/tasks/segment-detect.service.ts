import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import fs from 'fs';
import path from 'path';
import { Repository } from 'typeorm';
import { fingerprintsDirGet, segmentAudioDirGet } from '../config/data-dir';
import { Episode, MediaFile, MediaSegment, SchedulerSettings, Season, SegmentAnalysis } from '../entities';
import { SegmentKind, SegmentSource } from '../entities/media-segment.entity';
import { SEGMENT_ANALYSIS_VERSION, SegmentAnalysisStatus } from '../entities/segment-analysis.entity';
import { mapPool } from '../common/limit';
import { FfmpegService } from '../ffmpeg/ffmpeg.service';
import { LibraryJobService } from '../scan/library-job.service';
import { chapterKindFromTitle } from './chapter-titles';
import {
  fingerprintFromBuffer,
  fingerprintFromJson,
  fingerprintToJson,
  FingerprintMatches,
  majoritySpan,
  seasonMatches,
} from './fingerprint';

const INTRO_MIN_SECONDS = 15;
const INTRO_MAX_SECONDS = 120;
// Closing themes are often remixed or cut short per episode, so accept shorter shared runs.
const CREDITS_MIN_SECONDS = 10;
const CREDITS_MAX_SECONDS = 300;
// Credits that end this close to EOF are extended to the end of the file.
const CREDITS_EOF_SNAP_SECONDS = 15;
// Blackdetect fallback: only look for the cut-to-credits this close to the end.
const BLACK_WINDOW_SECONDS = 120;

interface ISeasonFile {
  file: MediaFile;
  episode: Episode;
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

const windowCovers = (saved: IAudioWindow | undefined, wanted: IAudioWindow) => Boolean(
  saved
  && saved.start <= wanted.start + 0.05
  && saved.start + saved.duration >= wanted.start + wanted.duration - 0.05,
);

@Injectable()
export class SegmentDetectService {
  private readonly logger = new Logger(SegmentDetectService.name);

  constructor(
    @InjectRepository(Season) private readonly seasons: Repository<Season>,
    @InjectRepository(MediaSegment) private readonly segments: Repository<MediaSegment>,
    @InjectRepository(SegmentAnalysis) private readonly analyses: Repository<SegmentAnalysis>,
    @InjectRepository(SchedulerSettings) private readonly settings: Repository<SchedulerSettings>,
    private readonly ffmpeg: FfmpegService,
    private readonly jobs: LibraryJobService,
  ) {}

  async run(opts: { kinds: SegmentKind[]; shouldPause?: () => boolean | Promise<boolean> }): Promise<string> {
    const kinds = opts.kinds;
    if (!kinds.length) return 'Nothing to detect';
    const rows = await this.seasons.find({ relations: { series: true, episodes: { files: true } } });
    rows.sort((a, b) => {
      const title = (a.series?.title || '').localeCompare(b.series?.title || '');
      if (title) return title;
      return a.seasonNumber - b.seasonNumber;
    });
    const settings = await this.settingsGet();
    let start = 0;
    if (settings.resumeSeasonId) {
      const idx = rows.findIndex((row) => row.id === settings.resumeSeasonId);
      if (idx >= 0) start = idx;
    }
    this.logger.log(`Detect ${kinds.join('+')} across ${rows.length} season${rows.length === 1 ? '' : 's'}${start ? `, resuming at ${start + 1}` : ''} (${this.ffmpeg.concurrencyGet()} ffmpeg at a time)`);
    let analyzed = 0;
    for (let i = start; i < rows.length; i += 1) {
      const season = rows[i];
      const files = this.seasonFiles(season);
      const pending: ISeasonFile[] = [];
      for (const row of files) {
        if (!(await this.fileIsCurrent(row.file, kinds))) pending.push(row);
      }
      const label = `${season.series?.title || 'Series'} S${String(season.seasonNumber).padStart(2, '0')}`;
      this.jobs.emit('task', i + 1, rows.length, pending.length ? `Intros and credits · ${label}` : `Up to date · ${label}`);
      if (!pending.length) {
        this.logger.log(`Skip ${label} (${files.length} file${files.length === 1 ? '' : 's'} already analyzed)`);
        continue;
      }
      if (await opts.shouldPause?.()) {
        settings.resumeSeasonId = season.id;
        await this.settings.save(settings);
        this.logger.log(`Paused before ${label}`);
        return 'Paused until the next maintenance window';
      }
      this.logger.log(`${label}: analyzing ${pending.length}/${files.length} files`);
      try {
        await this.seasonAnalyze(season, files, pending, kinds, { label, seasonIndex: i + 1, seasonTotal: rows.length });
        analyzed += pending.length;
      } catch (err) {
        this.logger.error(`Failed ${label}: ${err instanceof Error ? err.stack || err.message : err}`);
      }
    }
    settings.resumeSeasonId = null;
    await this.settings.save(settings);
    this.logger.log(`Detect finished: analyzed ${analyzed} episode file${analyzed === 1 ? '' : 's'}`);
    return analyzed ? `Analyzed ${analyzed} episode file${analyzed === 1 ? '' : 's'}` : 'All seasons are up to date';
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

  private async fileIsCurrent(file: MediaFile, kinds: SegmentKind[]) {
    const row = await this.analyses.findOne({ where: { fileId: file.id } });
    if (!row || row.size !== file.size || row.mtime !== file.mtime) return false;
    if ((row.version || 0) < SEGMENT_ANALYSIS_VERSION) return false;
    return kinds.every((kind) => (kind === 'intro' ? row.introStatus : row.creditsStatus) != null);
  }

  private async seasonAnalyze(
    _season: Season,
    files: ISeasonFile[],
    pending: ISeasonFile[],
    kinds: SegmentKind[],
    progress: { label: string; seasonIndex: number; seasonTotal: number },
  ) {
    const wantIntro = kinds.includes('intro');
    const wantCredits = kinds.includes('credits');
    const caps = await this.ffmpeg.capabilities();
    const heads: Array<Uint32Array | null> = new Array(files.length).fill(null);
    const tails: Array<Uint32Array | null> = new Array(files.length).fill(null);
    const needPrint = files.length >= 2 && caps.chromaprint;
    const slots = this.ffmpeg.concurrencyGet();

    if (needPrint) {
      this.logger.log(`${progress.label}: fingerprinting ${files.length} files`);
      let printed = 0;
      await mapPool(files, slots, async (row, i) => {
        const ep = episodeLabel(row.episode);
        const loaded = await this.fingerprintLoad(row.file, `${progress.label} ${ep}`);
        heads[i] = loaded.head;
        tails[i] = loaded.tail;
        printed += 1;
        this.jobs.emit('task', progress.seasonIndex, progress.seasonTotal, `${progress.label} ${ep} · fingerprint ${printed}/${files.length}`);
      });
      this.logger.log(`${progress.label}: fingerprints ready, comparing episodes`);
    }
    let headMatches: FingerprintMatches = new Map();
    let tailMatches: FingerprintMatches = new Map();
    if (needPrint) {
      const started = Date.now();
      this.jobs.emit('task', progress.seasonIndex, progress.seasonTotal, `${progress.label} · comparing fingerprints`);
      if (wantIntro) headMatches = await seasonMatches(heads);
      if (wantCredits) tailMatches = await seasonMatches(tails);
      this.logger.log(`${progress.label}: compared fingerprints in ${((Date.now() - started) / 1000).toFixed(1)}s`);
    }

    let analyzed = 0;
    await mapPool(pending, slots, async (row) => {
      const ep = episodeLabel(row.episode);
      const fileLabel = `${progress.label} ${ep}`;
      try {
        this.jobs.emit('task', progress.seasonIndex, progress.seasonTotal, `${fileLabel} · analyze`);
        const missing: SegmentKind[] = [];
        if (wantIntro) missing.push('intro');
        if (wantCredits) missing.push('credits');
        const found = new Map<SegmentKind, { start: number; end: number; source: SegmentSource }>();

        try {
          const chapters = await this.ffmpeg.chapters(row.file.path);
          for (const chapter of chapters) {
            const kind = chapterKindFromTitle(chapter.title);
            if (!kind || !missing.includes(kind) || found.has(kind)) continue;
            found.set(kind, { start: chapter.start, end: chapter.end, source: 'chapter' });
          }
        } catch (err) {
          this.logger.warn(`chapters failed for ${row.file.path}: ${err instanceof Error ? err.message : err}`);
        }

        if (needPrint) {
          const index = files.findIndex((item) => item.file.id === row.file.id);
          if (index >= 0) {
            if (wantIntro && !found.has('intro')) {
              const span = majoritySpan(heads, headMatches, index, INTRO_MIN_SECONDS, INTRO_MAX_SECONDS);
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
                found.set('credits', {
                  start: Math.max(0, tailOffset + span.start),
                  end,
                  source: 'chromaprint',
                });
              }
            }
          }
        }

        if (wantCredits && !found.has('credits') && caps.blackframe && (row.file.duration || 0) > 0) {
          const duration = row.file.duration as number;
          const window = Math.min(BLACK_WINDOW_SECONDS, duration);
          const windowStart = Math.max(0, duration - window);
          this.jobs.emit('task', progress.seasonIndex, progress.seasonTotal, `${fileLabel} · blackdetect`);
          try {
            // Credits usually follow a cut to black. Take the earliest such cut in the final
            // window, ignoring black padding at the very end of the file.
            const intervals = await this.ffmpeg.blackIntervals(row.file.path, windowStart, window);
            const cut = intervals.find((item) => windowStart + item.end < duration - CREDITS_EOF_SNAP_SECONDS);
            if (cut) {
              found.set('credits', { start: windowStart + cut.end, end: duration, source: 'blackframe' });
            }
          } catch (err) {
            this.logger.warn(`blackdetect failed for ${row.file.path}: ${err instanceof Error ? err.message : err}`);
          }
        }

        for (const kind of missing) {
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
        await this.analysisWrite(row.file, kinds, found);
        analyzed += 1;
        this.jobs.emit('task', progress.seasonIndex, progress.seasonTotal, `${fileLabel} · analyzed ${analyzed}/${pending.length}`);
        this.logger.log(`${fileLabel}: intro=${hitText(found.get('intro'))} credits=${hitText(found.get('credits'))}`);
      } catch (err) {
        this.logger.error(`${fileLabel} failed: ${err instanceof Error ? err.stack || err.message : err}`);
      }
    });
  }

  private async analysisWrite(file: MediaFile, kinds: SegmentKind[], found: Map<SegmentKind, { start: number; end: number; source: SegmentSource }>) {
    let row = await this.analyses.findOne({ where: { fileId: file.id } });
    if (!row) {
      row = this.analyses.create({
        fileId: file.id,
        introStatus: null,
        creditsStatus: null,
      });
    }
    row.size = file.size;
    row.mtime = file.mtime;
    row.version = SEGMENT_ANALYSIS_VERSION;
    row.analyzedAt = new Date();
    if (kinds.includes('intro')) row.introStatus = (found.has('intro') ? 'found' : 'none') as SegmentAnalysisStatus;
    if (kinds.includes('credits')) row.creditsStatus = (found.has('credits') ? 'found' : 'none') as SegmentAnalysisStatus;
    await this.analyses.save(row);
  }

  private async fingerprintLoad(file: MediaFile, label: string): Promise<{ head: Uint32Array | null; tail: Uint32Array | null }> {
    const dest = path.join(fingerprintsDirGet(), `${file.id}.json`);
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
    if (!head || !tail) {
      const meta = this.audioMetaLoad(file);
      if (!head) head = await this.fingerprintFromAudio(file, 'head', windows.head, meta, label);
      if (!tail) tail = await this.fingerprintFromAudio(file, 'tail', windows.tail, meta, label);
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
    return { head, tail };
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
    return {
      dir,
      meta: path.join(dir, `${file.id}.json`),
      head: path.join(dir, `${file.id}-head.opus`),
      tail: path.join(dir, `${file.id}-tail.opus`),
    };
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
  ): Promise<Uint32Array | null> {
    const paths = this.audioPaths(file);
    try {
      if (!windowCovers(meta[part], wanted) || !fs.existsSync(paths[part])) {
        fs.mkdirSync(paths.dir, { recursive: true });
        await this.ffmpeg.audioExtract(file.path, wanted.start, wanted.duration, paths[part]);
        meta[part] = { ...wanted };
        fs.writeFileSync(paths.meta, JSON.stringify(meta));
      }
      const saved = meta[part] as IAudioWindow;
      const raw = await this.ffmpeg.chromaprintRaw(paths[part], wanted.start - saved.start, wanted.duration);
      return raw ? fingerprintFromBuffer(raw) : null;
    } catch (err) {
      this.logger.warn(`${label}: ${part} audio failed: ${err instanceof Error ? err.message : err}`);
      return null;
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

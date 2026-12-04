import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import fs from 'fs';
import path from 'path';
import { Repository } from 'typeorm';
import { LibraryKind } from '../common/enums';
import { LibraryRoot, LiveTvRecording, MediaFile } from '../entities';
import { titleScore } from '../metadata/filename-parser';
import { ITmdbSearchHit, TmdbService } from '../metadata/tmdb.service';
import { LibraryJobService } from '../scan/library-job.service';
import { MovieMatcher } from '../scan/matchers/movie.matcher';
import { TvMatcher } from '../scan/matchers/tv.matcher';
import { ScanService } from '../scan/scan.service';
import { LiveRecorderService } from './livetv-recorder';

/** The guide's title must name the TMDB title this closely before a file is moved (matching alone accepts 50). */
const TITLE_MIN = 80;
/** An episode found by its name in TMDB's season lists. */
const EPISODE_NAME_MIN = 85;
/** Seasons searched for an episode name (newest last: long-running shows air old seasons too). */
const SEASONS_MAX = 40;

interface IRunHooks {
  onProgress: (counts: { total: number; processed: number; failed: number }) => void;
  shouldPause?: () => Promise<boolean>;
}

/** Names the scanner reads back: "Show (2004)", "Title (1993)". */
const nameSafe = (text: string) => text
  .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, ' ')
  .replace(/\s+/g, ' ')
  .replace(/[. ]+$/, '')
  .trim();
const withYear = (title: string, year: number | null) => nameSafe(year ? `${title} (${year})` : title);
const two = (n: number) => String(n).padStart(2, '0');

/**
 * Settings → Tasks → "Organize recordings" (off unless turned on): finished recordings the TMDB
 * matcher recognises as a movie, or as a show's episode whose season and number it can tell, are
 * moved into a movie / TV library under names the scanner reads, then that library is scanned.
 * Everything else stays in the Recordings folder.
 */
@Injectable()
export class LiveOrganizeService {
  private readonly logger = new Logger(LiveOrganizeService.name);
  private scanQueue = new Set<string>();
  private scanTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    @InjectRepository(LibraryRoot) private readonly roots: Repository<LibraryRoot>,
    @InjectRepository(MediaFile) private readonly files: Repository<MediaFile>,
    private readonly recorder: LiveRecorderService,
    private readonly tv: TvMatcher,
    private readonly movies: MovieMatcher,
    private readonly tmdb: TmdbService,
    private readonly scan: ScanService,
    private readonly jobs: LibraryJobService,
  ) {}

  async run(hooks: IRunHooks): Promise<{ stopped?: boolean; message: string }> {
    if (!this.tmdb.enabled()) return { message: 'Needs a TMDB key (Settings → Server) to identify recordings' };
    const rows = (await this.recorder.organizable()).filter((row) => row.kind !== 'other' || Boolean(row.episode));
    const counts = { total: rows.length, processed: 0, failed: 0 };
    hooks.onProgress(counts);
    let moved = 0;
    for (const row of rows) {
      if (hooks.shouldPause && await hooks.shouldPause()) {
        this.scanSoon();
        return { stopped: true, message: `Moved ${moved} of ${rows.length}; the rest continue next time` };
      }
      try {
        const target = row.kind === 'movie' ? await this.movieTarget(row) : await this.episodeTarget(row);
        if (target) {
          await this.move(row, target.root, target.file, row.kind === 'movie' ? 'movie' : 'tv');
          moved += 1;
        }
      } catch (err) {
        counts.failed += 1;
        this.logger.warn(`Organizing a recording failed: ${err instanceof Error ? err.message : err}`);
      }
      counts.processed += 1;
      hooks.onProgress(counts);
    }
    this.scanSoon();
    if (!rows.length) return { message: 'No recordings to organize' };
    const left = rows.length - moved - counts.failed;
    return { message: `Moved ${moved} recording${moved === 1 ? '' : 's'} into your libraries${left ? `; ${left} not recognised` : ''}` };
  }

  private libraryRoots(kind: LibraryKind) {
    return this.roots.find({ where: { kind }, order: { createdAt: 'ASC' } })
      .then((rows) => rows.filter((root) => fs.existsSync(root.path)));
  }

  private recognised(hit: ITmdbSearchHit | null, title: string) {
    return hit && titleScore(hit.title, title, null, null) >= TITLE_MIN ? hit : null;
  }

  private async movieTarget(row: LiveTvRecording) {
    const hit = this.recognised(await this.movies.bestHit(row.title, null), row.title);
    if (!hit) return null;
    const root = (await this.libraryRoots(LibraryKind.MOVIE))[0] ?? (await this.libraryRoots(LibraryKind.MIXED))[0];
    if (!root) return null;
    const name = withYear(hit.title, hit.year);
    return { root, file: path.join(root.path, name, `${name}${path.extname(row.filePath as string)}`) };
  }

  private async episodeTarget(row: LiveTvRecording) {
    const hit = this.recognised(await this.tv.bestHit(row.title, null), row.title);
    if (!hit) return null;
    const numbers = await this.episodeNumbers(hit.id, row);
    if (!numbers) return null;
    const { season, episode, name } = numbers;
    const code = `S${two(season)}E${two(episode)}`;
    const ext = path.extname(row.filePath as string);
    const fileName = nameSafe(`${hit.title} - ${code}${name ? ` - ${name}` : ''}`) + ext;
    // The show's folder in the library, when it's already there (by its TMDB id).
    const existing: Array<{ path: string; libraryRootId: string }> = await this.files.query(
      `SELECT f.path, f.libraryRootId FROM media_files f
         JOIN episodes e ON e.id = f.episodeId JOIN series s ON s.id = e.seriesId
        WHERE s.tmdbId = ? LIMIT 1`,
      [hit.id],
    );
    if (existing[0]) {
      const root = await this.roots.findOneBy({ id: existing[0].libraryRootId });
      if (root && root.kind !== LibraryKind.RECORDINGS && fs.existsSync(root.path)) {
        let showDir = path.dirname(existing[0].path);
        if (/^(season|series|s)\s*\d+$|^specials$/i.test(path.basename(showDir))) showDir = path.dirname(showDir);
        if (path.resolve(showDir) !== path.resolve(root.path)) {
          return { root, file: path.join(showDir, `Season ${two(season)}`, fileName) };
        }
      }
    }
    const root = (await this.libraryRoots(LibraryKind.TV))[0] ?? (await this.libraryRoots(LibraryKind.MIXED))[0];
    if (!root) return null;
    return { root, file: path.join(root.path, withYear(hit.title, hit.year), `Season ${two(season)}`, fileName) };
  }

  /** From the guide's "S3E4", else by finding the episode's name in TMDB's seasons. */
  private async episodeNumbers(tmdbId: number, row: LiveTvRecording) {
    const code = /S\s*(\d+)\s*E\s*(\d+)/i.exec(row.episode || '');
    if (code) {
      const season = Number(code[1]);
      const episode = Number(code[2]);
      const found = (await this.tv.seasonEpisodes(tmdbId, season)).find((ep) => ep.episodeNumber === episode);
      return { season, episode, name: found?.title || row.subtitle || '' };
    }
    if (!row.subtitle) return null;
    const seasons = (await this.tmdb.tvSeasonsList(tmdbId)).map((s) => s.seasonNumber).filter((n) => n > 0).slice(0, SEASONS_MAX);
    for (const season of seasons) {
      const match = (await this.tv.seasonEpisodes(tmdbId, season))
        .find((ep) => titleScore(ep.title, row.subtitle as string, null, null) >= EPISODE_NAME_MIN);
      if (match) return { season, episode: match.episodeNumber, name: match.title };
    }
    return null;
  }

  private async move(row: LiveTvRecording, root: LibraryRoot, dest: string, kind: 'tv' | 'movie') {
    const from = row.filePath as string;
    let to = dest;
    if (fs.existsSync(to)) {
      // The library already has it: kept alongside, named as a recording, for the user to pick.
      const ext = path.extname(dest);
      to = `${dest.slice(0, -ext.length)} - Recorded ${new Date(row.start).toISOString().slice(0, 10)}${ext}`;
      if (fs.existsSync(to)) return;
    }
    await fs.promises.mkdir(path.dirname(to), { recursive: true });
    try {
      await fs.promises.rename(from, to);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err;
      // Another drive: copied, then the recording removed.
      await fs.promises.copyFile(from, to);
      await fs.promises.rm(from, { force: true });
    }
    await this.recorder.moved(row, to, kind);
    this.scanQueue.add(root.id);
    this.logger.log(`Moved a recording into the ${kind === 'tv' ? 'TV' : 'movie'} library`);
  }

  /** Scans the libraries that got files once no other library job is running (this task is one). */
  private scanSoon() {
    if (!this.scanQueue.size || this.scanTimer) return;
    this.scanTimer = setTimeout(() => {
      this.scanTimer = null;
      if (this.jobs.isRunning()) {
        this.scanSoon();
        return;
      }
      const [rootId] = this.scanQueue;
      this.scanQueue.delete(rootId);
      void this.scan.scanStart({ rootId, matchAfter: true }).then((started) => {
        if (!started) this.scanQueue.add(rootId);
        this.scanSoon();
      });
    }, 5_000);
  }
}

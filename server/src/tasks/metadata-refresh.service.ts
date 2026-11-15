import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Movie, Series } from '../entities';
import { LibraryJobService } from '../scan/library-job.service';
import { MatchService } from '../scan/match.service';

/**
 * How stale a title may get. A scan only asks TMDB about titles it hasn't seen, so after the first
 * match this task (or the Refresh button) is what updates them. Shows still airing change weekly
 * (new episode names, stills, next air date); finished shows and movies hardly at all.
 */
const AIRING_DAYS = 7;
const SETTLED_DAYS = 180;
/** Titles per run: the airing shows, then the most out-of-date. The rest wait for next week. */
const PER_RUN = 100;
/** Pause between titles: TMDB allows far more, but nothing here is urgent. */
const STEP_MS = 300;

/** TMDB's flags for a show that still gets new episodes. */
const AIRING_SQL = `json_valid(providerJson) AND (
  json_extract(providerJson, '$.in_production') = 1
  OR json_extract(providerJson, '$.status') IN ('Returning Series', 'In Production', 'Planned', 'Pilot'))`;

export interface IMetadataRunResult {
  total: number;
  processed: number;
  failed: number;
  stopped: boolean;
  message: string;
}

interface ICandidate {
  kind: 'movie' | 'series';
  id: string;
  title: string;
  airing: number;
}

@Injectable()
export class MetadataRefreshService {
  private readonly logger = new Logger(MetadataRefreshService.name);

  constructor(
    @InjectRepository(Movie) private readonly movies: Repository<Movie>,
    @InjectRepository(Series) private readonly series: Repository<Series>,
    private readonly match: MatchService,
    private readonly jobs: LibraryJobService,
  ) {}

  async run(opts: {
    onProgress?: (counts: { total: number; processed: number; failed: number }) => void;
    shouldPause?: () => Promise<boolean>;
  } = {}): Promise<IMetadataRunResult> {
    const list = await this.candidates();
    const counts = { total: list.length, processed: 0, failed: 0 };
    opts.onProgress?.(counts);
    if (!list.length) return { ...counts, stopped: false, message: 'Everything is up to date' };
    let stopped = false;
    let episodes = 0;
    for (const [index, row] of list.entries()) {
      this.jobs.throwIfCancelled();
      if (opts.shouldPause && await opts.shouldPause()) {
        stopped = true;
        break;
      }
      this.jobs.emit('task', index + 1, list.length, `Refreshing ${row.title}`);
      try {
        if (row.kind === 'movie') {
          const movie = await this.movies.findOne({ where: { id: row.id } });
          if (movie) await this.match.movieRefreshQuiet(movie);
        } else {
          const show = await this.series.findOne({ where: { id: row.id } });
          if (show) episodes += await this.match.seriesRefreshQuiet(show);
        }
        counts.processed += 1;
      } catch (err) {
        // TMDB down or the title gone from TMDB: tried again next run (its date didn't move).
        counts.failed += 1;
        this.logger.warn(`Refresh failed for ${row.title}: ${err instanceof Error ? err.message : err}`);
      }
      opts.onProgress?.(counts);
      await new Promise((resolve) => setTimeout(resolve, STEP_MS));
    }
    const airing = list.filter((row) => row.airing).length;
    const parts = [`${counts.processed} title${counts.processed === 1 ? '' : 's'} refreshed`];
    if (airing) parts.push(`${airing} airing show${airing === 1 ? '' : 's'}`);
    if (episodes) parts.push(`${episodes} episode${episodes === 1 ? '' : 's'} filled in`);
    if (counts.failed) parts.push(`${counts.failed} failed`);
    const left = list.length - counts.processed - counts.failed;
    const message = stopped ? `${parts.join(' · ')}; ${left} left for the next run` : parts.join(' · ');
    this.logger.log(message);
    return { ...counts, stopped, message };
  }

  /** Due titles: airing shows not refreshed for AIRING_DAYS, anything else for SETTLED_DAYS; airing first, then oldest. */
  private async candidates(): Promise<ICandidate[]> {
    return this.movies.query(
      `SELECT * FROM (
         SELECT 'series' AS kind, id, title, COALESCE((${AIRING_SQL}), 0) AS airing, COALESCE(metadataRefreshedAt, createdAt) AS refreshedAt
           FROM series WHERE tmdbId IS NOT NULL
         UNION ALL
         SELECT 'movie' AS kind, id, title, 0 AS airing, COALESCE(metadataRefreshedAt, createdAt) AS refreshedAt
           FROM movies WHERE tmdbId IS NOT NULL
       )
       WHERE datetime(refreshedAt) < datetime('now', CASE WHEN airing THEN '-${AIRING_DAYS} days' ELSE '-${SETTLED_DAYS} days' END)
       ORDER BY airing DESC, datetime(refreshedAt)
       LIMIT ${PER_RUN}`,
    );
  }
}

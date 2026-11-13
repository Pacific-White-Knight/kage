import { Injectable } from '@nestjs/common';
import { searchTitleFromQuery, searchVariants, titleNormalize, titleScore } from '../../metadata/filename-parser';
import { ITmdbEpisode, ITmdbSearchHit, TmdbService } from '../../metadata/tmdb.service';

/** Alternative titles are fetched one show at a time: only for the first few results. */
const ALT_TITLE_CANDIDATES = 3;
/** Stricter than the main title's 50: the same name with different punctuation or spacing (70+). */
const ALT_TITLE_MIN_SCORE = 70;

@Injectable()
export class TvMatcher {
  private cache = new Map<string, ITmdbSearchHit | null>();
  private inflight = new Map<string, Promise<ITmdbSearchHit | null>>();

  constructor(private readonly tmdb: TmdbService) {}

  cacheClear() {
    this.cache.clear();
    this.inflight.clear();
  }

  async seasonEpisodes(tmdbId: number, season: number): Promise<ITmdbEpisode[]> {
    if (!this.tmdb.enabled() || !tmdbId) return [];
    const detail = await this.tmdb.seasonGet(tmdbId, season);
    return detail?.episodes || [];
  }

  async bestHit(title: string, year?: number | null): Promise<ITmdbSearchHit | null> {
    if (!this.tmdb.enabled() || !title) return null;
    const query = searchTitleFromQuery(title);
    if (!query) return null;
    const key = `${titleNormalize(query)}|${year || ''}`;
    if (this.cache.has(key)) return this.cache.get(key) || null;
    const pending = this.inflight.get(key);
    if (pending) return pending;
    const lookup = this.lookup(query, year || null, key);
    this.inflight.set(key, lookup);
    return lookup;
  }

  private async lookup(query: string, year: number | null, key: string): Promise<ITmdbSearchHit | null> {
    try {
      let best: ITmdbSearchHit | null = null;
      const unscored: ITmdbSearchHit[] = [];
      // "McMillan and Wife" finds nothing on TMDB, "McMillan & Wife" does: try both spellings.
      for (const variant of searchVariants(query)) {
        const hits = await this.tmdb.searchTv(variant);
        const ranked = hits
          .map((hit) => ({ hit, score: titleScore(hit.title, variant, hit.year, year) }))
          .filter((row) => row.score >= 50)
          .sort((a, b) => b.score - a.score);
        best = ranked[0]?.hit || null;
        if (best) break;
        unscored.push(...hits.filter((hit) => !unscored.some((row) => row.id === hit.id)));
      }
      if (!best && unscored.length) best = await this.byAlternativeTitle(unscored, query, year);
      this.cache.set(key, best);
      return best;
    } finally {
      this.inflight.delete(key);
    }
  }

  /**
   * TMDB found shows but none is named like the file: it matched on another name ("The Arabian
   * Nights Adventures of Sinbad" is listed as "Sindbad the Sailor"). Accept the top few results
   * only when one of their alternative titles scores as well as a main title would.
   */
  private async byAlternativeTitle(hits: ITmdbSearchHit[], query: string, year: number | null): Promise<ITmdbSearchHit | null> {
    let best: { hit: ITmdbSearchHit; score: number } | null = null;
    for (const hit of hits.slice(0, ALT_TITLE_CANDIDATES)) {
      const titles = await this.tmdb.tvAlternativeTitles(hit.id).catch(() => [] as string[]);
      for (const title of titles) {
        // The name alone must match (a year bonus can't lift a partial name over the bar).
        if (titleScore(title, query, null, null) < ALT_TITLE_MIN_SCORE) continue;
        const score = titleScore(title, query, hit.year, year);
        if (!best || score > best.score) best = { hit, score };
      }
    }
    return best?.hit || null;
  }
}

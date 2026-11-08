import { Injectable } from '@nestjs/common';
import { searchTitleFromQuery, searchVariants, titleNormalize, titleScore } from '../../metadata/filename-parser';
import { ITmdbEpisode, ITmdbSearchHit, TmdbService } from '../../metadata/tmdb.service';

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
      // "McMillan and Wife" finds nothing on TMDB, "McMillan & Wife" does: try both spellings.
      for (const variant of searchVariants(query)) {
        const hits = await this.tmdb.searchTv(variant);
        const ranked = hits
          .map((hit) => ({ hit, score: titleScore(hit.title, variant, hit.year, year) }))
          .filter((row) => row.score >= 50)
          .sort((a, b) => b.score - a.score);
        best = ranked[0]?.hit || null;
        if (best) break;
      }
      this.cache.set(key, best);
      return best;
    } finally {
      this.inflight.delete(key);
    }
  }
}

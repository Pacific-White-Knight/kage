import { Injectable } from '@nestjs/common';
import { titleNormalize, titleScore } from '../../metadata/filename-parser';
import { ITmdbSearchHit, TmdbService } from '../../metadata/tmdb.service';

@Injectable()
export class MovieMatcher {
  private cache = new Map<string, ITmdbSearchHit | null>();
  private inflight = new Map<string, Promise<ITmdbSearchHit | null>>();

  constructor(private readonly tmdb: TmdbService) {}

  cacheClear() {
    this.cache.clear();
    this.inflight.clear();
  }

  async bestHit(title: string, year: number | null): Promise<ITmdbSearchHit | null> {
    if (!this.tmdb.enabled() || !title) return null;
    const key = `${titleNormalize(title)}|${year || ''}`;
    if (this.cache.has(key)) return this.cache.get(key) || null;
    const pending = this.inflight.get(key);
    if (pending) return pending;
    const lookup = this.lookup(title, year, key);
    this.inflight.set(key, lookup);
    return lookup;
  }

  private async lookup(title: string, year: number | null, key: string): Promise<ITmdbSearchHit | null> {
    try {
      const hits = await this.tmdb.searchMovie(title, year);
      const ranked = hits
        .map((hit) => ({ hit, score: titleScore(hit.title, title, hit.year, year) }))
        .filter((row) => row.score >= 50)
        .sort((a, b) => b.score - a.score);
      const best = ranked[0]?.hit || null;
      this.cache.set(key, best);
      return best;
    } finally {
      this.inflight.delete(key);
    }
  }
}

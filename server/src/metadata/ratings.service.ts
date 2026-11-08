import { Injectable, Logger } from '@nestjs/common';
import { appConfigResolved } from '../config/app-config';

export interface ITitleScore {
  src: string;
  value: string;
  tip: string;
}

/** A rating site couldn't be reached (network, timeout, 429/5xx): nothing should be stored. */
export class RatingsUnavailableError extends Error {}

const chip = (src: string, value: string, tip: string): ITitleScore => ({ src, value, tip });

const tmdbChip = (score?: number | null) => {
  if (!score) return null;
  return chip('TMDB', `${Math.round(score * 10)}%`, 'TMDB user score');
};

@Injectable()
export class RatingsService {
  private readonly logger = new Logger(RatingsService.name);

  parseCached(json: string | null | undefined): ITitleScore[] {
    if (!json) return [];
    try {
      const raw = JSON.parse(json) as { mnScores?: ITitleScore[] };
      return Array.isArray(raw.mnScores) ? raw.mnScores.filter((row) => row?.src && row?.value) : [];
    } catch {
      return [];
    }
  }

  needsRefresh(cached: ITitleScore[], tmdbScore?: number | null) {
    const has = (src: string) => cached.some((row) => row.src === src);
    if (!has('TMDB') && tmdbScore) return true;
    if (!has('IMDb')) return true;
    if (appConfigResolved().omdbApiKey && !has('RT') && !has('Audience') && !has('Metacritic')) return true;
    return false;
  }

  async scoresGet(opts: {
    imdbId?: string | null;
    kind?: 'movie' | 'tv';
    tmdbScore?: number | null;
    cached?: ITitleScore[];
  }): Promise<ITitleScore[]> {
    const cached = opts.cached || [];
    if (cached.length && !this.needsRefresh(cached, opts.tmdbScore)) return cached;

    let imdb: string | null = this.valueOf(cached, 'IMDb');
    let rt: string | null = this.valueOf(cached, 'RT');
    let audience: string | null = this.valueOf(cached, 'Audience');
    let metacritic: string | null = this.valueOf(cached, 'Metacritic');
    const imdbId = opts.imdbId?.trim() || '';

    if (imdbId && appConfigResolved().omdbApiKey) {
      const omdb = await this.omdbGet(imdbId);
      if (omdb) {
        imdb = omdb.imdb || imdb;
        rt = omdb.rt || rt;
        audience = omdb.audience || audience;
        metacritic = omdb.metacritic || metacritic;
      }
    }
    if (imdbId && !imdb) {
      imdb = await this.cinemetaGet(imdbId, opts.kind || 'movie');
    }

    const scores = [
      imdb ? chip('IMDb', imdb, 'IMDb rating') : null,
      rt ? chip('RT', rt, 'Rotten Tomatoes critics') : null,
      audience ? chip('Audience', audience, 'Rotten Tomatoes audience') : null,
      metacritic ? chip('Metacritic', metacritic, 'Metacritic score') : null,
      tmdbChip(opts.tmdbScore),
    ].filter(Boolean) as ITitleScore[];
    return scores;
  }

  /** Stores the scores in the provider JSON; `checkedAt` (epoch ms) records when they were looked up. */
  mergeInto(json: string | null | undefined, scores: ITitleScore[], checkedAt?: number) {
    let raw: Record<string, unknown> = {};
    if (json) {
      try { raw = JSON.parse(json) as Record<string, unknown>; } catch { raw = {}; }
    }
    raw.mnScores = scores;
    if (checkedAt) raw.mnScoresCheckedAt = checkedAt;
    return JSON.stringify(raw);
  }

  imdbIdFrom(json: string | null | undefined) {
    if (!json) return null;
    try {
      const raw = JSON.parse(json) as { imdb_id?: string; external_ids?: { imdb_id?: string } };
      return raw.imdb_id || raw.external_ids?.imdb_id || null;
    } catch {
      return null;
    }
  }

  private valueOf(cached: ITitleScore[], src: string) {
    return cached.find((row) => row.src === src)?.value || null;
  }

  private async omdbGet(imdbId: string) {
    const key = appConfigResolved().omdbApiKey;
    const data = await this.fetchJson(`https://www.omdbapi.com/?i=${encodeURIComponent(imdbId)}&tomatoes=true&apikey=${encodeURIComponent(key)}`);
    if (!data || data.Response === 'False') return null;
    const ratings = Array.isArray(data.Ratings) ? data.Ratings as Array<{ Source?: string; Value?: string }> : [];
    const bySource = (name: string) => ratings.find((row) => row.Source === name)?.Value || '';
    const imdb = this.imdbValue(data.imdbRating || bySource('Internet Movie Database'));
    const rtRaw = data.tomatoMeter || bySource('Rotten Tomatoes');
    const audienceRaw = data.tomatoUserMeter || '';
    const metaRaw = bySource('Metacritic') || data.Metascore;
    return {
      imdb,
      rt: this.percentValue(rtRaw),
      audience: this.percentValue(audienceRaw),
      metacritic: this.metaValue(metaRaw),
    };
  }

  private async cinemetaGet(imdbId: string, kind: 'movie' | 'tv') {
    const type = kind === 'tv' ? 'series' : 'movie';
    const data = await this.fetchJson(`https://v3-cinemeta.strem.io/meta/${type}/${encodeURIComponent(imdbId)}.json`);
    const rating = data?.meta?.imdbRating || data?.meta?.imdb_rating;
    return this.imdbValue(rating);
  }

  private imdbValue(value?: string | number | null) {
    if (value == null || value === 'N/A' || value === '') return null;
    const num = Number(String(value).replace(/\/10$/, ''));
    if (!Number.isFinite(num) || num <= 0) return null;
    return num.toFixed(1).replace(/\.0$/, '.0');
  }

  private percentValue(value?: string | number | null) {
    if (value == null || value === 'N/A' || value === '') return null;
    const text = String(value).trim();
    const num = Number(text.replace('%', ''));
    if (!Number.isFinite(num) || num <= 0) return null;
    return `${Math.round(num)}%`;
  }

  private metaValue(value?: string | number | null) {
    if (value == null || value === 'N/A' || value === '') return null;
    const num = Number(String(value).replace(/\/100$/, ''));
    if (!Number.isFinite(num) || num <= 0) return null;
    return String(Math.round(num));
  }

  private async fetchJson(url: string) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4000);
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      if (res.status === 429 || res.status >= 500) throw new RatingsUnavailableError(`HTTP ${res.status}`);
      if (!res.ok) return null; // 404 etc.: the site has nothing for this title
      return await res.json() as any;
    } catch (err) {
      this.logger.debug(`Ratings fetch failed: ${err instanceof Error ? err.message : err}`);
      if (err instanceof RatingsUnavailableError) throw err;
      if (err instanceof SyntaxError) return null; // not JSON: treat as no data
      throw new RatingsUnavailableError(err instanceof Error ? err.message : String(err));
    } finally {
      clearTimeout(timer);
    }
  }
}

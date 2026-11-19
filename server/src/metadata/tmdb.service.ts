import { Injectable, Logger } from '@nestjs/common';
import fs from 'fs';
import path from 'path';
import { Limit, sleep } from '../common/limit';
import { appConfigResolved } from '../config/app-config';
import { dataDirEnsure } from '../config/data-dir';
import { ICollectionPart, IRelatedFields, recommendationsCompact, relatedFieldsFromRaw } from '../library/related';

const TMDB = 'https://api.themoviedb.org/3';
const IMAGE = 'https://image.tmdb.org/t/p';
const CAST_LIMIT = 12;
const API_CONCURRENCY = 36;
const IMAGE_CONCURRENCY = 16;
const RETRY_MAX = 6;
/** TMDB size for backdrops (see backdropDownload); every other image is w780 or smaller. */
export const BACKDROP_SIZE = 'original';

export interface ITmdbSearchHit {
  id: number;
  title: string;
  year: number | null;
  overview: string;
  posterPath: string | null;
  mediaType: 'movie' | 'tv';
}

export interface ITmdbMovie {
  id: number;
  title: string;
  year: number | null;
  overview: string;
  posterPath: string | null;
  backdropPath: string | null;
  raw: unknown;
}

export interface ITmdbSeries {
  id: number;
  title: string;
  year: number | null;
  overview: string;
  posterPath: string | null;
  backdropPath: string | null;
  raw: unknown;
}

/** A title in one of TMDB's lists (recommendations, similar). */
export interface ITmdbTitleCard {
  tmdbId: number;
  title: string;
  year: number | null;
  posterPath: string | null;
}

export interface ITmdbEpisode {
  id: number;
  seasonNumber: number;
  episodeNumber: number;
  title: string;
  overview: string;
  stillPath: string | null;
  airDate: string | null;
}

export interface ITmdbSeason {
  id: number;
  name: string;
  posterPath: string | null;
  episodes: ITmdbEpisode[];
}

/** One entry of /person/{id}/combined_credits (cast or crew). */
export interface ITmdbPersonCredit {
  id: number;
  media_type: 'movie' | 'tv';
  title?: string;
  name?: string;
  release_date?: string;
  first_air_date?: string;
  poster_path?: string | null;
  character?: string;
  job?: string;
  episode_count?: number;
  genre_ids?: number[];
  vote_count?: number;
}

export interface ITmdbPerson {
  id: number;
  name: string;
  biography: string;
  birthday: string | null;
  deathday: string | null;
  placeOfBirth: string | null;
  knownFor: string | null;
  alsoKnownAs: string[];
  imdbId: string | null;
  profilePath: string | null;
  cast: ITmdbPersonCredit[];
  crew: ITmdbPersonCredit[];
}

export interface ITmdbEpisodeCredits {
  overview: string;
  runtime: number | null;
  /** TMDB vote average (0-10), only once a few people have voted. */
  score: number | null;
  directors: string[];
  writers: string[];
  guestStars: Array<{ id: number | null; name: string; character: string; profilePath: string | null }>;
}

export interface ITmdbArtwork {
  path: string;
  url: string;
  width: number;
  height: number;
  language: string | null;
}

@Injectable()
export class TmdbService {
  private readonly logger = new Logger(TmdbService.name);
  private readonly api = new Limit(API_CONCURRENCY);
  private readonly images = new Limit(IMAGE_CONCURRENCY);

  keyGet(): string {
    return appConfigResolved().tmdbApiKey;
  }

  enabled(): boolean {
    return Boolean(this.keyGet());
  }

  async keyTest(candidate?: string): Promise<{ ok: boolean; message: string }> {
    const key = (candidate ?? this.keyGet()).trim();
    if (!key) return { ok: false, message: 'No TMDB key to test. Paste one, or save it in Settings first.' };
    const res = await fetch(`${TMDB}/configuration?api_key=${encodeURIComponent(key)}`);
    if (res.status === 401 || res.status === 403) return { ok: false, message: 'TMDB rejected that key.' };
    if (!res.ok) {
      const text = await res.text();
      return { ok: false, message: `TMDB ${res.status}: ${text.slice(0, 160)}` };
    }
    return { ok: true, message: 'TMDB key works.' };
  }

  async searchMovie(query: string, year?: number | null): Promise<ITmdbSearchHit[]> {
    const params = new URLSearchParams({ query, include_adult: 'false' });
    if (year) params.set('year', String(year));
    const data = await this.get<{ results?: Array<any> }>(`/search/movie?${params}`);
    return (data.results || []).slice(0, 12).map((row) => this.movieHit(row));
  }

  async searchTv(query: string, year?: number | null): Promise<ITmdbSearchHit[]> {
    const params = new URLSearchParams({ query, include_adult: 'false' });
    if (year) params.set('first_air_date_year', String(year));
    const data = await this.get<{ results?: Array<any> }>(`/search/tv?${params}`);
    return (data.results || []).slice(0, 12).map((row) => this.tvHit(row));
  }

  /** A show's seasons as TMDB numbers them, with their names and first air dates. */
  async tvSeasonsList(id: number): Promise<Array<{ seasonNumber: number; name: string; airDate: string | null }>> {
    const row = await this.get<{ seasons?: Array<{ season_number: number; name?: string; air_date?: string | null }> }>(`/tv/${id}`);
    return (row.seasons || []).map((season) => ({
      seasonNumber: season.season_number,
      name: season.name || '',
      airDate: season.air_date || null,
    }));
  }

  /** A show's other names (regional / romanized), e.g. "The Arabian Nights: Adventures of Sinbad". */
  async tvAlternativeTitles(id: number): Promise<string[]> {
    const data = await this.get<{ results?: Array<{ title?: string }> }>(`/tv/${id}/alternative_titles`);
    return (data.results || []).map((row) => row.title || '').filter(Boolean);
  }

  async movieGet(id: number): Promise<ITmdbMovie> {
    const row = await this.get<any>(`/movie/${id}?append_to_response=credits,release_dates,videos,keywords,recommendations`);
    if (row.recommendations) row.recommendations = recommendationsCompact(row.recommendations);
    return {
      id: row.id,
      title: row.title,
      year: this.yearFrom(row.release_date),
      overview: row.overview || '',
      posterPath: row.poster_path || null,
      backdropPath: row.backdrop_path || null,
      raw: row,
    };
  }

  async seriesGet(id: number): Promise<ITmdbSeries> {
    const row = await this.get<any>(`/tv/${id}?append_to_response=credits,aggregate_credits,content_ratings,videos,external_ids,keywords,recommendations`);
    if (row.recommendations) row.recommendations = recommendationsCompact(row.recommendations);
    return {
      id: row.id,
      title: row.name,
      year: this.yearFrom(row.first_air_date),
      overview: row.overview || '',
      posterPath: row.poster_path || null,
      backdropPath: row.backdrop_path || null,
      raw: row,
    };
  }

  /**
   * Just a title's recommendations and keywords (for titles matched before they were fetched with
   * the details): the rest of the detail payload comes along but isn't kept.
   */
  async relatedGet(media: 'movie' | 'tv', id: number): Promise<IRelatedFields> {
    const row = await this.get<any>(`/${media}/${id}?append_to_response=keywords,recommendations`);
    return relatedFieldsFromRaw({
      belongs_to_collection: row.belongs_to_collection,
      keywords: row.keywords || { keywords: [] },
      recommendations: row.recommendations || { results: [] },
    });
  }

  /**
   * TMDB's own "more like this" for a title: its recommendations, or its similar titles (keyword
   * based) when it has no recommendations. Best first, with posters.
   */
  async moreLikeGet(media: 'movie' | 'tv', id: number): Promise<ITmdbTitleCard[]> {
    const list = async (kind: 'recommendations' | 'similar') => {
      const row = await this.get<{ results?: any[] }>(`/${media}/${id}/${kind}`);
      return (row.results || [])
        .filter((item) => Number.isInteger(item?.id))
        .map((item): ITmdbTitleCard => ({
          tmdbId: item.id,
          title: String(item.title || item.name || ''),
          year: this.yearFrom(item.release_date || item.first_air_date),
          posterPath: item.poster_path || null,
        }));
    };
    const recs = await list('recommendations');
    return recs.length ? recs : list('similar');
  }

  /** A collection's films (all of them, not only the library's), with release dates. */
  async collectionGet(id: number): Promise<{ id: number; name: string; parts: ICollectionPart[] }> {
    const row = await this.get<any>(`/collection/${id}`);
    const parts: ICollectionPart[] = (Array.isArray(row.parts) ? row.parts : [])
      .filter((part: any) => Number.isInteger(part?.id))
      .map((part: any) => ({
        tmdbId: part.id,
        title: String(part.title || part.original_title || ''),
        releaseDate: String(part.release_date || ''),
        posterPath: part.poster_path || null,
      }));
    return { id: row.id, name: String(row.name || ''), parts };
  }

  async episodeGet(seriesId: number, season: number, episode: number): Promise<ITmdbEpisode | null> {
    try {
      const row = await this.get<any>(`/tv/${seriesId}/season/${season}/episode/${episode}`);
      return this.episodeFrom(row, season, episode);
    } catch {
      return null;
    }
  }

  /** Episode page extras: guest stars, director / writers, runtime and score. Throws on failure. */
  async episodeCreditsGet(seriesId: number, season: number, episode: number): Promise<ITmdbEpisodeCredits> {
    const row = await this.get<any>(`/tv/${seriesId}/season/${season}/episode/${episode}`);
    const crew: Array<{ job?: string; name?: string }> = row.crew || [];
    const names = (jobs: string[]) => [...new Set(crew.filter((c) => c.job && jobs.includes(c.job)).map((c) => c.name || '').filter(Boolean))];
    return {
      overview: row.overview || '',
      runtime: Number(row.runtime) || null,
      score: Number(row.vote_count) >= 5 ? Number(row.vote_average) || null : null,
      directors: names(['Director']),
      writers: names(['Writer', 'Teleplay', 'Screenplay', 'Story']),
      guestStars: (row.guest_stars || [])
        .filter((g: any) => g?.name)
        .map((g: any) => ({ id: Number(g.id) || null, name: g.name, character: g.character || '', profilePath: g.profile_path || null })),
    };
  }

  async seasonGet(seriesId: number, season: number): Promise<ITmdbSeason | null> {
    try {
      const row = await this.get<any>(`/tv/${seriesId}/season/${season}`);
      return {
        id: row.id,
        name: row.name,
        posterPath: row.poster_path || null,
        episodes: (row.episodes || []).map((ep: any) => this.episodeFrom(ep, season, ep.episode_number)),
      };
    } catch {
      return null;
    }
  }

  async externalIds(media: 'movie' | 'tv', tmdbId: number) {
    return this.get<{ imdb_id?: string }>(`/${media}/${tmdbId}/external_ids`);
  }

  async imagesGet(media: 'movie' | 'tv', tmdbId: number): Promise<{ posters: ITmdbArtwork[]; backdrops: ITmdbArtwork[] }> {
    const data = await this.get<{ posters?: Array<any>; backdrops?: Array<any> }>(`/${media}/${tmdbId}/images`);
    const map = (rows: Array<any> | undefined, size: string): ITmdbArtwork[] => [...(rows || [])]
      .sort((a, b) => (b.vote_average || 0) - (a.vote_average || 0))
      .slice(0, 30)
      .map((row) => ({
        path: row.file_path,
        url: `https://image.tmdb.org/t/p/${size}${row.file_path}`,
        width: row.width || 0,
        height: row.height || 0,
        language: row.iso_639_1 || null,
      }));
    return {
      posters: map(data.posters, 'w185'),
      backdrops: map(data.backdrops, 'w300'),
    };
  }

  async imageDownload(tmdbPath: string | null, destRelative: string, size = 'w780'): Promise<string | null> {
    if (!tmdbPath) return null;
    return this.images.run(() => this.imageAttempt(tmdbPath, destRelative, size, 0));
  }

  /**
   * Backdrops at TMDB's full size (usually 1920 or 3840 wide) rather than w780: they fill tablet
   * and TV screens, and /api/images resizes them down for everything smaller.
   */
  async backdropDownload(tmdbPath: string | null, destRelative: string): Promise<string | null> {
    return this.imageDownload(tmdbPath, destRelative, BACKDROP_SIZE);
  }

  /** Profile and full movie + TV filmography (every cast and crew credit) of one person. */
  async personGet(id: number): Promise<ITmdbPerson> {
    const row = await this.get<any>(`/person/${id}?append_to_response=combined_credits`);
    return {
      id: row.id,
      name: row.name || '',
      biography: row.biography || '',
      birthday: row.birthday || null,
      deathday: row.deathday || null,
      placeOfBirth: row.place_of_birth || null,
      knownFor: row.known_for_department || null,
      alsoKnownAs: Array.isArray(row.also_known_as) ? row.also_known_as.filter((n: unknown) => typeof n === 'string') : [],
      imdbId: row.imdb_id || null,
      profilePath: row.profile_path || null,
      cast: row.combined_credits?.cast || [],
      crew: row.combined_credits?.crew || [],
    };
  }

  /** Person page photo: bigger than the w185 cast thumbnail. */
  personImagePath(personId: number): string {
    return `people/${personId}/profile.jpg`;
  }

  castImagePath(personId: number): string {
    return `cast/${personId}/profile.jpg`;
  }

  async castImagesDownload(raw: unknown): Promise<void> {
    const data = (raw || {}) as Record<string, any>;
    const src: Array<{ id?: number; profile_path?: string | null }> = data.credits?.cast || data.aggregate_credits?.cast || [];
    const seen = new Set<number>();
    const jobs: Array<Promise<string | null>> = [];
    for (const row of src.slice(0, CAST_LIMIT)) {
      const id = Number(row?.id);
      if (!id || !row.profile_path || seen.has(id)) continue;
      seen.add(id);
      const destRelative = this.castImagePath(id);
      const dest = path.join(dataDirEnsure(), 'images', destRelative);
      if (fs.existsSync(dest)) continue;
      jobs.push(this.imageDownload(row.profile_path, destRelative, 'w185'));
    }
    await Promise.all(jobs);
  }

  private movieHit(row: any): ITmdbSearchHit {
    return {
      id: row.id,
      title: row.title,
      year: this.yearFrom(row.release_date),
      overview: row.overview || '',
      posterPath: row.poster_path || null,
      mediaType: 'movie',
    };
  }

  private tvHit(row: any): ITmdbSearchHit {
    return {
      id: row.id,
      title: row.name,
      year: this.yearFrom(row.first_air_date),
      overview: row.overview || '',
      posterPath: row.poster_path || null,
      mediaType: 'tv',
    };
  }

  private yearFrom(date: string | null | undefined): number | null {
    if (!date) return null;
    const year = Number(String(date).slice(0, 4));
    return Number.isFinite(year) ? year : null;
  }

  private episodeFrom(row: any, seasonNumber: number, episodeNumber: number): ITmdbEpisode {
    return {
      id: row.id,
      seasonNumber,
      episodeNumber,
      title: row.name || `Episode ${episodeNumber}`,
      overview: row.overview || '',
      stillPath: row.still_path || null,
      airDate: row.air_date || null,
    };
  }

  private async imageAttempt(tmdbPath: string, destRelative: string, size: string, attempt: number): Promise<string | null> {
    const dest = path.join(dataDirEnsure(), 'images', destRelative);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const url = `${IMAGE}/${size}${tmdbPath}`;
    try {
      const res = await fetch(url);
      if ((res.status === 429 || res.status >= 500) && attempt < RETRY_MAX) {
        const retryAfter = Number(res.headers.get('retry-after'));
        const waitMs = (Number.isFinite(retryAfter) ? retryAfter : Math.min(8, 0.4 * 2 ** attempt)) * 1000;
        this.logger.warn(`TMDB image ${res.status} ${destRelative}, retry ${attempt + 1}/${RETRY_MAX} in ${Math.round(waitMs)}ms`);
        await sleep(waitMs);
        return this.imageAttempt(tmdbPath, destRelative, size, attempt + 1);
      }
      if (!res.ok) {
        this.logger.error(`TMDB image failed ${res.status} ${destRelative} ${url}`);
        return null;
      }
      const buffer = Buffer.from(await res.arrayBuffer());
      fs.writeFileSync(dest, buffer);
      return destRelative;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (attempt < RETRY_MAX) {
        const waitMs = Math.min(8, 0.4 * 2 ** attempt) * 1000;
        this.logger.warn(`TMDB image error ${destRelative}: ${message}, retry ${attempt + 1}/${RETRY_MAX} in ${Math.round(waitMs)}ms`);
        await sleep(waitMs);
        return this.imageAttempt(tmdbPath, destRelative, size, attempt + 1);
      }
      this.logger.error(`TMDB image failed ${destRelative}: ${message}`);
      return null;
    }
  }

  private async get<T>(pathname: string): Promise<T> {
    return this.api.run(() => this.getAttempt<T>(pathname, 0));
  }

  private async getAttempt<T>(pathname: string, attempt: number): Promise<T> {
    const key = this.keyGet();
    if (!key) throw new Error('TMDB API key is not set. Add it in Settings or TMDB_API_KEY.');
    const sep = pathname.includes('?') ? '&' : '?';
    const res = await fetch(`${TMDB}${pathname}${sep}api_key=${encodeURIComponent(key)}`);
    if ((res.status === 429 || res.status >= 500) && attempt < RETRY_MAX) {
      const retryAfter = Number(res.headers.get('retry-after'));
      const waitMs = (Number.isFinite(retryAfter) ? retryAfter : Math.min(8, 0.4 * 2 ** attempt)) * 1000;
      this.logger.warn(`TMDB ${res.status}, retry in ${Math.round(waitMs)}ms`);
      await sleep(waitMs);
      return this.getAttempt(pathname, attempt + 1);
    }
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`TMDB ${res.status}: ${text.slice(0, 200)}`);
    }
    return res.json() as Promise<T>;
  }
}

import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import fs from 'fs';
import path from 'path';
import { In, IsNull, Repository } from 'typeorm';
import { parseFile } from 'music-metadata';
import { AUDIO_EXTENSIONS, LibraryKind } from '../common/enums';
import { mapPool } from '../common/limit';
import {
  Album, Artist, Episode, LibraryRoot, MediaFile, Movie, Season, Series, Track,
} from '../entities';
import { dataDirEnsure } from '../config/data-dir';
import { mediaPathParse } from '../metadata/filename-parser';
import { MusicBrainzService } from '../metadata/musicbrainz.service';
import { TmdbService } from '../metadata/tmdb.service';
import { isJobCancelled, LibraryJobService } from './library-job.service';
import { MovieMatcher } from './matchers/movie.matcher';
import { TvMatcher } from './matchers/tv.matcher';

export type MatchKind = 'movie' | 'tv' | 'music';

const MATCH_CONCURRENCY = 36;
// Linking a new movie fetches TMDB details plus poster, backdrop and cast images. TmdbService
// caps API and image requests globally (and retries 429s), so this only bounds DB work.
const LINK_CONCURRENCY = 8;
const MUSIC_CONCURRENCY = 2;
const IMAGE_BACKFILL_CONCURRENCY = 16;

const isUniqueError = (err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  return /UNIQUE constraint failed/i.test(message) || /SQLITE_CONSTRAINT/i.test(message);
};

@Injectable()
export class MatchService {
  private readonly logger = new Logger(MatchService.name);
  private readonly inflight = new Map<string, Promise<unknown>>();

  constructor(
    @InjectRepository(MediaFile) private readonly files: Repository<MediaFile>,
    @InjectRepository(Movie) private readonly movies: Repository<Movie>,
    @InjectRepository(Series) private readonly series: Repository<Series>,
    @InjectRepository(Season) private readonly seasons: Repository<Season>,
    @InjectRepository(Episode) private readonly episodes: Repository<Episode>,
    @InjectRepository(Artist) private readonly artists: Repository<Artist>,
    @InjectRepository(Album) private readonly albums: Repository<Album>,
    @InjectRepository(Track) private readonly tracks: Repository<Track>,
    private readonly jobs: LibraryJobService,
    private readonly tmdb: TmdbService,
    private readonly musicbrainz: MusicBrainzService,
    private readonly movieMatcher: MovieMatcher,
    private readonly tvMatcher: TvMatcher,
  ) {}

  async matchStart(opts: { kind?: MatchKind; fileIds?: string[] } = {}): Promise<boolean> {
    return this.jobs.run(() => this.matchUnmatched(opts));
  }

  async matchUnmatched(opts: { kind?: MatchKind; fileIds?: string[] } = {}): Promise<void> {
    this.movieMatcher.cacheClear();
    this.tvMatcher.cacheClear();
    const files = await this.unmatchedFiles(opts);
    if (!files.length) {
      await this.episodeStillsBackfill();
      this.jobs.emit('done', 0, 0, 'No unmatched files');
      return;
    }
    let matched = 0;
    let current = 0;
    const tmdbFiles: MediaFile[] = [];
    const musicFiles: MediaFile[] = [];
    for (const file of files) {
      if (this.fileKind(file) === 'music') musicFiles.push(file);
      else tmdbFiles.push(file);
    }

    const found = await mapPool(tmdbFiles, MATCH_CONCURRENCY, async (file) => {
      this.jobs.throwIfCancelled();
      current += 1;
      this.jobs.emit('matching', current, files.length, path.basename(file.path), file.libraryRootId);
      try {
        return await this.fileIdentify(file);
      } catch (err) {
        if (isJobCancelled(err)) throw err;
        this.logger.warn(`Match skip ${file.path}: ${err instanceof Error ? err.message : err}`);
        return { file, action: 'none' as const };
      }
    });
    this.jobs.throwIfCancelled();
    // Link in parallel: once() dedupes concurrent creation of the same movie/series/season/
    // episode, and the *Ensure helpers recover from unique-constraint races.
    const toLink = found.filter((row) => row.action !== 'none');
    let linked = 0;
    await mapPool(toLink, LINK_CONCURRENCY, async (row) => {
      this.jobs.throwIfCancelled();
      try {
        if (row.action === 'episode') {
          await this.episodeLink(row.file, row.tmdbId, row.season, row.episode);
          matched += 1;
        } else if (row.action === 'movie') {
          await this.movieLink(row.file, row.tmdbId);
          matched += 1;
        }
      } catch (err) {
        if (isJobCancelled(err)) throw err;
        this.logger.warn(`Match skip ${row.file.path}: ${err instanceof Error ? err.message : err}`);
      } finally {
        linked += 1;
        this.jobs.emit('matching', linked, toLink.length, `Adding ${path.basename(row.file.path)}`, row.file.libraryRootId);
      }
    });

    await mapPool(musicFiles, MUSIC_CONCURRENCY, async (file) => {
      this.jobs.throwIfCancelled();
      current += 1;
      this.jobs.emit('matching', current, files.length, path.basename(file.path), file.libraryRootId);
      try {
        if (await this.fileAutoMatch(file)) matched += 1;
      } catch (err) {
        if (isJobCancelled(err)) throw err;
        this.logger.warn(`Match skip ${file.path}: ${err instanceof Error ? err.message : err}`);
      }
    });
    this.jobs.throwIfCancelled();
    await this.episodeStillsBackfill();
    const leftover = files.length - matched;
    this.jobs.emit('done', files.length, files.length, `Matched ${matched} file(s), ${leftover} still unmatched`);
  }

  async fileAutoMatch(file: MediaFile): Promise<boolean> {
    const identified = await this.fileIdentify(file);
    if (identified.action === 'music') {
      await this.musicIdentify(file);
      return Boolean(file.trackId);
    }
    if (identified.action === 'episode') {
      await this.episodeLink(file, identified.tmdbId, identified.season, identified.episode);
      return true;
    }
    if (identified.action === 'movie') {
      await this.movieLink(file, identified.tmdbId);
      return true;
    }
    return false;
  }

  private async fileIdentify(file: MediaFile): Promise<
    | { file: MediaFile; action: 'none' }
    | { file: MediaFile; action: 'music' }
    | { file: MediaFile; action: 'episode'; tmdbId: number; season: number; episode: number }
    | { file: MediaFile; action: 'movie'; tmdbId: number }
  > {
    if (file.movieId || file.episodeId || file.trackId) return { file, action: 'none' };
    const root = file.libraryRoot;
    if (!root) return { file, action: 'none' };
    const ext = path.extname(file.path).toLowerCase();
    const isAudio = AUDIO_EXTENSIONS.has(ext);
    if (root.kind === LibraryKind.MUSIC || isAudio) return { file, action: 'music' };
    const parsed = mediaPathParse(file.path);
    if (parsed?.kind === 'episode') {
      const hit = await this.tvMatcher.bestHit(parsed.title, parsed.year);
      if (!hit) return { file, action: 'none' };
      return { file, action: 'episode', tmdbId: hit.id, season: parsed.season, episode: parsed.episode };
    }
    if (parsed?.kind === 'movie') {
      const hit = await this.movieMatcher.bestHit(parsed.title, parsed.year);
      if (!hit) return { file, action: 'none' };
      return { file, action: 'movie', tmdbId: hit.id };
    }
    return { file, action: 'none' };
  }

  async movieLink(file: MediaFile, tmdbId: number): Promise<Movie> {
    const movie = await this.once(`movie:${tmdbId}`, () => this.movieEnsure(tmdbId));
    file.movieId = movie.id;
    file.episodeId = null;
    file.trackId = null;
    await this.files.save(file);
    return movie;
  }

  async episodeLink(file: MediaFile, tmdbSeriesId: number, seasonNumber: number, episodeNumber: number): Promise<Episode> {
    const series = await this.once(`series:${tmdbSeriesId}`, () => this.seriesEnsure(tmdbSeriesId));
    const season = await this.once(`season:${series.id}:${seasonNumber}`, () => this.seasonEnsure(series, tmdbSeriesId, seasonNumber));
    const episode = await this.once(
      `episode:${season.id}:${episodeNumber}`,
      () => this.episodeEnsure(series, season, tmdbSeriesId, seasonNumber, episodeNumber),
    );
    file.episodeId = episode.id;
    file.movieId = null;
    file.trackId = null;
    await this.files.save(file);
    return episode;
  }

  async movieRefresh(movie: Movie): Promise<Movie> {
    if (!movie.tmdbId) return movie;
    const detail = await this.tmdb.movieGet(movie.tmdbId);
    movie.title = detail.title;
    movie.year = detail.year;
    movie.overview = detail.overview;
    movie.providerJson = JSON.stringify(detail.raw);
    movie.posterPath = await this.tmdb.imageDownload(detail.posterPath, `movies/${movie.id}/poster.jpg`) || movie.posterPath;
    movie.backdropPath = await this.tmdb.imageDownload(detail.backdropPath, `movies/${movie.id}/backdrop.jpg`) || movie.backdropPath;
    await this.tmdb.castImagesDownload(detail.raw);
    return this.movies.save(movie);
  }

  async seriesRefresh(series: Series): Promise<Series> {
    if (!series.tmdbId) return series;
    const detail = await this.tmdb.seriesGet(series.tmdbId);
    series.title = detail.title;
    series.year = detail.year;
    series.overview = detail.overview;
    series.providerJson = JSON.stringify(detail.raw);
    series.posterPath = await this.tmdb.imageDownload(detail.posterPath, `series/${series.id}/poster.jpg`) || series.posterPath;
    series.backdropPath = await this.tmdb.imageDownload(detail.backdropPath, `series/${series.id}/backdrop.jpg`) || series.backdropPath;
    await this.tmdb.castImagesDownload(detail.raw);
    await this.series.save(series);
    await this.seriesImagesBackfill(series);
    return series;
  }

  async musicIdentify(file: MediaFile) {
    let title = path.parse(file.path).name;
    let artistName = 'Unknown Artist';
    let albumTitle = 'Unknown Album';
    let year: number | null = null;
    let trackNumber: number | null = null;
    let discNumber: number | null = null;
    let duration = file.duration;
    let picture: Buffer | null = null;
    try {
      const meta = await parseFile(file.path, { duration: false });
      title = meta.common.title || title;
      artistName = meta.common.albumartist || meta.common.artist || artistName;
      albumTitle = meta.common.album || albumTitle;
      year = meta.common.year || null;
      trackNumber = meta.common.track?.no || null;
      discNumber = meta.common.disk?.no || null;
      if (meta.format.duration) duration = meta.format.duration;
      const pic = meta.common.picture?.[0];
      if (pic?.data) picture = Buffer.from(pic.data);
    } catch (err) {
      this.logger.warn(`tags failed ${file.path}: ${err instanceof Error ? err.message : err}`);
    }

    let artist = await this.artists.findOne({ where: { name: artistName } });
    if (!artist) {
      artist = this.artists.create({ name: artistName });
      await this.artists.save(artist);
    }
    let album = await this.albums.findOne({ where: { artistId: artist.id, title: albumTitle } });
    if (!album) {
      album = this.albums.create({ artistId: artist.id, title: albumTitle, year });
      await this.albums.save(album);
      if (picture) {
        const destRelative = `albums/${album.id}/cover.jpg`;
        const dest = path.join(dataDirEnsure(), 'images', destRelative);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, picture);
        album.coverPath = destRelative;
        await this.albums.save(album);
      } else {
        try {
          const hits = await this.musicbrainz.searchRelease(artistName, albumTitle);
          if (hits[0]) {
            album.musicbrainzId = hits[0].id;
            album.coverPath = await this.musicbrainz.coverDownload(hits[0].id, `albums/${album.id}/cover.jpg`);
            await this.albums.save(album);
          }
        } catch (err) {
          this.logger.warn(`MusicBrainz ${albumTitle}: ${err instanceof Error ? err.message : err}`);
        }
      }
    }
    let track = await this.tracks.findOne({ where: { albumId: album.id, title } });
    if (!track) {
      track = this.tracks.create({
        artistId: artist.id,
        albumId: album.id,
        title,
        trackNumber,
        discNumber,
        duration,
      });
      await this.tracks.save(track);
    }
    file.trackId = track.id;
    file.movieId = null;
    file.episodeId = null;
    if (duration) file.duration = duration;
    await this.files.save(file);
  }

  async trackLink(file: MediaFile, releaseId: string, titleHint?: string): Promise<Track> {
    const hit = await this.musicbrainz.releaseGet(releaseId);
    if (!hit) throw new Error('Release not found');
    let artist = await this.artists.findOne({ where: { name: hit.artist } });
    if (!artist) {
      artist = this.artists.create({ name: hit.artist });
      await this.artists.save(artist);
    }
    let album = await this.albums.findOne({ where: { musicbrainzId: hit.id } });
    if (!album) {
      album = this.albums.create({
        artistId: artist.id,
        title: hit.title,
        year: hit.year,
        musicbrainzId: hit.id,
      });
      await this.albums.save(album);
      album.coverPath = await this.musicbrainz.coverDownload(hit.id, `albums/${album.id}/cover.jpg`);
      await this.albums.save(album);
    }
    const title = titleHint || path.parse(file.path).name;
    let track = await this.tracks.findOne({ where: { albumId: album.id, title } });
    if (!track) {
      track = this.tracks.create({ artistId: artist.id, albumId: album.id, title });
      await this.tracks.save(track);
    }
    file.trackId = track.id;
    file.movieId = null;
    file.episodeId = null;
    await this.files.save(file);
    return track;
  }

  private once<T>(key: string, work: () => Promise<T>): Promise<T> {
    const existing = this.inflight.get(key) as Promise<T> | undefined;
    if (existing) return existing;
    const pending = work().finally(() => this.inflight.delete(key));
    this.inflight.set(key, pending);
    return pending;
  }

  private async movieEnsure(tmdbId: number): Promise<Movie> {
    const existing = await this.movies.findOne({ where: { tmdbId } });
    if (existing) return existing;
    const detail = await this.tmdb.movieGet(tmdbId);
    const movie = this.movies.create({
      tmdbId: detail.id,
      title: detail.title,
      year: detail.year,
      overview: detail.overview,
      providerJson: JSON.stringify(detail.raw),
    });
    try {
      await this.movies.save(movie);
    } catch (err) {
      const again = isUniqueError(err) ? await this.movies.findOne({ where: { tmdbId } }) : null;
      if (again) return again;
      throw err;
    }
    const [posterPath, backdropPath] = await Promise.all([
      this.tmdb.imageDownload(detail.posterPath, `movies/${movie.id}/poster.jpg`),
      this.tmdb.imageDownload(detail.backdropPath, `movies/${movie.id}/backdrop.jpg`),
      this.tmdb.castImagesDownload(detail.raw),
    ]);
    movie.posterPath = posterPath;
    movie.backdropPath = backdropPath;
    return this.movies.save(movie);
  }

  private async seriesEnsure(tmdbSeriesId: number): Promise<Series> {
    const existing = await this.series.findOne({ where: { tmdbId: tmdbSeriesId } });
    if (existing) return existing;
    const detail = await this.tmdb.seriesGet(tmdbSeriesId);
    const series = this.series.create({
      tmdbId: detail.id,
      title: detail.title,
      year: detail.year,
      overview: detail.overview,
      providerJson: JSON.stringify(detail.raw),
    });
    try {
      await this.series.save(series);
    } catch (err) {
      const again = isUniqueError(err) ? await this.series.findOne({ where: { tmdbId: tmdbSeriesId } }) : null;
      if (again) return again;
      throw err;
    }
    const [posterPath, backdropPath] = await Promise.all([
      this.tmdb.imageDownload(detail.posterPath, `series/${series.id}/poster.jpg`),
      this.tmdb.imageDownload(detail.backdropPath, `series/${series.id}/backdrop.jpg`),
      this.tmdb.castImagesDownload(detail.raw),
    ]);
    series.posterPath = posterPath;
    series.backdropPath = backdropPath;
    return this.series.save(series);
  }

  private async seasonEnsure(series: Series, tmdbSeriesId: number, seasonNumber: number): Promise<Season> {
    const existing = await this.seasons.findOne({ where: { seriesId: series.id, seasonNumber } });
    if (existing) return existing;
    const seasonDetail = await this.tmdb.seasonGet(tmdbSeriesId, seasonNumber);
    const season = this.seasons.create({
      seriesId: series.id,
      seasonNumber,
      tmdbId: seasonDetail?.id || null,
      title: seasonDetail?.name || `Season ${seasonNumber}`,
    });
    try {
      await this.seasons.save(season);
    } catch (err) {
      const again = isUniqueError(err)
        ? await this.seasons.findOne({ where: { seriesId: series.id, seasonNumber } })
        : null;
      if (again) return again;
      throw err;
    }
    if (seasonDetail?.posterPath) {
      season.posterPath = await this.tmdb.imageDownload(seasonDetail.posterPath, `seasons/${season.id}/poster.jpg`);
      await this.seasons.save(season);
    }
    return season;
  }

  private async episodeEnsure(
    series: Series,
    season: Season,
    tmdbSeriesId: number,
    seasonNumber: number,
    episodeNumber: number,
  ): Promise<Episode> {
    const existing = await this.episodes.findOne({ where: { seasonId: season.id, episodeNumber } });
    if (existing?.stillPath) return existing;
    const epDetail = await this.tmdb.episodeGet(tmdbSeriesId, seasonNumber, episodeNumber);
    const episode = existing || this.episodes.create({
      seriesId: series.id,
      seasonId: season.id,
      episodeNumber,
      tmdbId: epDetail?.id || null,
      title: epDetail?.title || `Episode ${episodeNumber}`,
      overview: epDetail?.overview || null,
      airDate: epDetail?.airDate || null,
    });
    if (!existing) {
      try {
        await this.episodes.save(episode);
      } catch (err) {
        const again = isUniqueError(err)
          ? await this.episodes.findOne({ where: { seasonId: season.id, episodeNumber } })
          : null;
        if (again) return again;
        throw err;
      }
    }
    if (epDetail?.stillPath) {
      const saved = await this.tmdb.imageDownload(epDetail.stillPath, `episodes/${episode.id}/still.jpg`);
      if (!saved) {
        this.logger.error(`Episode still download failed ${series.title} S${seasonNumber}E${episodeNumber} ${epDetail.stillPath}`);
      } else {
        episode.stillPath = saved;
        await this.episodes.save(episode);
      }
    }
    return episode;
  }

  private async episodeStillsBackfill(seriesId?: string): Promise<void> {
    if (seriesId) {
      const series = await this.series.findOne({ where: { id: seriesId } });
      if (series) await this.seriesImagesBackfill(series);
      return;
    }
    const missingEpisodes = await this.episodes.find({ where: { stillPath: IsNull() }, select: ['id', 'seriesId'] });
    const missingSeasons = await this.seasons.find({ where: { posterPath: IsNull() }, select: ['id', 'seriesId'] });
    const ids = [...new Set([...missingEpisodes, ...missingSeasons].map((row) => row.seriesId))];
    if (!ids.length) return;
    const rows = await this.series.find({ where: { id: In(ids) } });
    await mapPool(rows, 4, (row) => this.seriesImagesBackfill(row));
  }

  private async seriesImagesBackfill(series: Series): Promise<void> {
    if (!series.tmdbId) return;
    const seasons = await this.seasons.find({ where: { seriesId: series.id }, relations: ['episodes'] });
    for (const season of seasons) {
      const missingEps = (season.episodes || []).filter((episode) => !episode.stillPath);
      if (season.posterPath && !missingEps.length) continue;
      const seasonDetail = await this.tmdb.seasonGet(series.tmdbId, season.seasonNumber);
      if (!seasonDetail) continue;
      if (!season.posterPath && seasonDetail.posterPath) {
        const saved = await this.tmdb.imageDownload(seasonDetail.posterPath, `seasons/${season.id}/poster.jpg`);
        if (!saved) {
          this.logger.error(`Season poster download failed ${series.title} S${season.seasonNumber} ${seasonDetail.posterPath}`);
        } else {
          season.posterPath = saved;
          await this.seasons.save(season);
        }
      }
      const byNumber = new Map(seasonDetail.episodes.map((row) => [row.episodeNumber, row]));
      await mapPool(missingEps, IMAGE_BACKFILL_CONCURRENCY, async (episode) => {
        const epDetail = byNumber.get(episode.episodeNumber);
        if (!epDetail?.stillPath) {
          this.logger.warn(`TMDB has no still for ${series.title} S${season.seasonNumber}E${episode.episodeNumber}`);
          return;
        }
        const saved = await this.tmdb.imageDownload(epDetail.stillPath, `episodes/${episode.id}/still.jpg`);
        if (!saved) {
          this.logger.error(`Episode still download failed ${series.title} S${season.seasonNumber}E${episode.episodeNumber} ${epDetail.stillPath}`);
          return;
        }
        episode.stillPath = saved;
        await this.episodes.save(episode);
      });
    }
  }

  private async unmatchedFiles(opts: { kind?: MatchKind; fileIds?: string[] }): Promise<MediaFile[]> {
    const where: Record<string, unknown> = {
      movieId: IsNull(),
      episodeId: IsNull(),
      trackId: IsNull(),
    };
    if (opts.fileIds?.length) {
      const chunks: MediaFile[] = [];
      for (let i = 0; i < opts.fileIds.length; i += 400) {
        const ids = opts.fileIds.slice(i, i + 400);
        const rows = await this.files.find({
          where: { ...where, id: In(ids) },
          relations: ['libraryRoot'],
        });
        chunks.push(...rows);
      }
      chunks.sort((a, b) => a.path.localeCompare(b.path));
      if (!opts.kind) return chunks;
      return chunks.filter((file) => this.fileKind(file) === opts.kind);
    }
    const files = await this.files.find({
      where,
      relations: ['libraryRoot'],
      order: { path: 'ASC' },
    });
    if (!opts.kind) return files;
    return files.filter((file) => this.fileKind(file) === opts.kind);
  }

  private fileKind(file: MediaFile): MatchKind {
    const ext = path.extname(file.path).toLowerCase();
    if (file.libraryRoot?.kind === LibraryKind.MUSIC || AUDIO_EXTENSIONS.has(ext)) return 'music';
    const parsed = mediaPathParse(file.path);
    if (parsed?.kind === 'episode' || file.libraryRoot?.kind === LibraryKind.TV) return 'tv';
    return 'movie';
  }
}

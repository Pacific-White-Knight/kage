import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { In, IsNull, Repository } from 'typeorm';
import { appConfigResolved, appConfigWrite, secretMask, tmdbKeySourceGet } from '../config/app-config';
import { dataDirEnsure, fingerprintsDirGet } from '../config/data-dir';
import { AUDIO_EXTENSIONS, ItemKind, LibraryKind } from '../common/enums';
import {
  Album, Artist, Episode, LibraryRoot, MediaFile, MediaSegment, Movie, PlaybackState, Season, SegmentAnalysis, Series, Track,
} from '../entities';
import { FfmpegService } from '../ffmpeg/ffmpeg.service';
import { TmdbService } from '../metadata/tmdb.service';
import { MusicBrainzService } from '../metadata/musicbrainz.service';
import { RatingsService } from '../metadata/ratings.service';
import { imageCacheWriteBuffer, imageCacheWriteUrl } from '../metadata/image-cache';
import { mediaPathParse, searchTitleFromQuery, titleScore, yearFrom } from '../metadata/filename-parser';
import { MatchKind, MatchService } from '../scan/match.service';
import { autostartStatus, productionMode } from './autostart-status';
import { IMovieIndexRow, MovieBrowseQuery, moviesBrowseRun, moviesSimilarRun, qualityFromSize } from './movie-browse';
import { providerListFields, providerListFieldsFromRaw } from './provider-fields';
import { MOVIE_LIST_FIELDS_VERSION } from '../entities/movie.entity';
import { folderPickNative } from './folder-picker';

@Injectable()
export class LibraryService implements OnModuleInit {
  private readonly logger = new Logger(LibraryService.name);
  private listBackfill: Promise<void> | null = null;

  constructor(
    @InjectRepository(LibraryRoot) private readonly roots: Repository<LibraryRoot>,
    @InjectRepository(MediaFile) private readonly files: Repository<MediaFile>,
    @InjectRepository(Movie) private readonly movies: Repository<Movie>,
    @InjectRepository(Series) private readonly series: Repository<Series>,
    @InjectRepository(Season) private readonly seasons: Repository<Season>,
    @InjectRepository(Episode) private readonly episodes: Repository<Episode>,
    @InjectRepository(Artist) private readonly artists: Repository<Artist>,
    @InjectRepository(Album) private readonly albums: Repository<Album>,
    @InjectRepository(Track) private readonly tracks: Repository<Track>,
    @InjectRepository(PlaybackState) private readonly states: Repository<PlaybackState>,
    private readonly match: MatchService,
    private readonly tmdb: TmdbService,
    private readonly musicbrainz: MusicBrainzService,
    private readonly ratings: RatingsService,
    private readonly ffmpeg: FfmpegService,
  ) {}

  async serverInfo() {
    const config = appConfigResolved();
    const ffmpeg = await this.ffmpeg.statusGet();
    const dataDir = dataDirEnsure();
    const libraries = (await this.roots.find({ order: { createdAt: 'ASC' } })).map((root) => ({
      path: root.path,
      kind: root.kind,
      reachable: fs.existsSync(root.path),
    }));
    let dataDirWritable = false;
    try {
      fs.accessSync(dataDir, fs.constants.W_OK);
      dataDirWritable = true;
    } catch {
      dataDirWritable = false;
    }
    return {
      port: config.port,
      mode: productionMode() ? 'production' : 'development',
      tmdbConfigured: Boolean(config.tmdbApiKey),
      tmdbApiKeyMasked: secretMask(config.tmdbApiKey),
      tmdbKeySource: tmdbKeySourceGet(),
      omdbConfigured: Boolean(config.omdbApiKey),
      omdbApiKeyMasked: secretMask(config.omdbApiKey),
      ffmpeg: ffmpeg.ffmpeg,
      ffprobe: ffmpeg.ffprobe,
      ffmpegPath: ffmpeg.ffmpegPath,
      ffprobePath: ffmpeg.ffprobePath,
      ffmpegVersion: ffmpeg.version,
      chromaprint: ffmpeg.chromaprint,
      blackframe: ffmpeg.blackframe,
      dataDir,
      dataDirWritable,
      autostart: await autostartStatus(),
      libraries,
      addresses: this.lanAddresses(),
    };
  }

  tmdbKeyTest(candidate?: string) {
    return this.tmdb.keyTest(candidate);
  }

  async settingsSave(body: { tmdbApiKey?: string; omdbApiKey?: string; ffmpegPath?: string; ffprobePath?: string }) {
    const patch: { tmdbApiKey?: string; omdbApiKey?: string; ffmpegPath?: string; ffprobePath?: string } = {};
    if (body.tmdbApiKey?.trim()) patch.tmdbApiKey = body.tmdbApiKey.trim();
    if (body.omdbApiKey?.trim()) patch.omdbApiKey = body.omdbApiKey.trim();
    if (body.ffmpegPath !== undefined) patch.ffmpegPath = body.ffmpegPath;
    if (body.ffprobePath !== undefined) patch.ffprobePath = body.ffprobePath;
    const next = appConfigWrite(patch);
    const resolved = appConfigResolved();
    return {
      tmdbConfigured: Boolean(resolved.tmdbApiKey),
      tmdbApiKeyMasked: secretMask(resolved.tmdbApiKey),
      tmdbKeySource: tmdbKeySourceGet(),
      ffmpegPath: next.ffmpegPath,
      ffprobePath: next.ffprobePath,
    };
  }

  async rootsList() {
    await this.emptyTitlesSweep();
    const rows = await this.roots.find({ order: { createdAt: 'ASC' } });
    const files = await this.files.find({
      select: ['id', 'libraryRootId', 'movieId', 'episodeId', 'trackId', 'updatedAt'],
    });
    return rows.map((root) => {
      const mine = files.filter((file) => file.libraryRootId === root.id);
      const unmatchedCount = mine.filter((file) => !file.movieId && !file.episodeId && !file.trackId).length;
      const matched = new Set(mine.map((file) => file.movieId || file.episodeId || file.trackId).filter(Boolean));
      const last = mine.reduce((acc, file) => {
        const stamp = new Date(file.updatedAt).getTime();
        return Number.isFinite(stamp) ? Math.max(acc, stamp) : acc;
      }, 0);
      return {
        id: root.id,
        path: root.path,
        kind: root.kind,
        itemCount: matched.size || mine.length,
        fileCount: mine.length,
        unmatchedCount,
        lastScanAt: last ? new Date(last).toISOString() : null,
      };
    });
  }

  private folderPickBusy = false;

  async folderPick() {
    if (this.folderPickBusy) throw new ConflictException('A folder picker is already open');
    this.folderPickBusy = true;
    try {
      const picked = await folderPickNative();
      return { path: picked };
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : 'Could not open a folder picker');
    } finally {
      this.folderPickBusy = false;
    }
  }

  async rootAdd(folderPath: string, kind: LibraryKind) {
    if (!folderPath) throw new BadRequestException('Path is required');
    if (!fs.existsSync(folderPath) || !fs.statSync(folderPath).isDirectory()) {
      throw new BadRequestException('That folder does not exist on the server');
    }
    const root = this.roots.create({ path: folderPath, kind });
    return this.roots.save(root);
  }

  async rootRemove(id: string) {
    const files = await this.files.find({ where: { libraryRootId: id } });
    await this.fileExtrasClear(files.map((file) => file.id));
    await this.files.delete({ libraryRootId: id });
    await this.roots.delete({ id });
    await this.emptyTitlesSweep();
    return { ok: true };
  }

  async home(userId: string) {
    const continueWatching = await this.continueWatching(userId);
    const movies = await this.movies.find({ relations: ['files'], order: { createdAt: 'DESC' }, take: 40 });
    const series = await this.series.find({ order: { createdAt: 'DESC' }, take: 40 });
    const albums = await this.albums.find({ relations: ['artist'], order: { createdAt: 'DESC' }, take: 40 });
    const states = await this.states.find({ where: { userId } });
    const stateMap = new Map(states.map((row) => [`${row.itemKind}:${row.itemId}`, row]));
    const seriesById = new Map((await this.seriesList(userId)).map((row) => [row.id, row]));
    return {
      continueWatching,
      recentlyAdded: {
        movies: movies.map((movie) => this.movieCard(movie, stateMap.get(`${ItemKind.MOVIE}:${movie.id}`))),
        series: series.map((row) => seriesById.get(row.id) || this.seriesCard(row)),
        albums: albums.map((album) => this.albumCard(album)),
      },
    };
  }

  onModuleInit() {
    this.listBackfill = this.movieListFieldsBackfill().catch((err) => {
      this.logger.warn(`Movie list-field backfill failed: ${err instanceof Error ? err.message : err}`);
    });
  }

  /** Fills the denormalized list columns for movies saved before they existed (one-time per version). */
  private async movieListFieldsBackfill() {
    const started = Date.now();
    let done = 0;
    for (;;) {
      const rows: Array<{ id: string; providerJson: string | null }> = await this.movies.query(
        'SELECT id, providerJson FROM movies WHERE listVersion IS NULL OR listVersion < ? LIMIT 200',
        [MOVIE_LIST_FIELDS_VERSION],
      );
      if (!rows.length) break;
      for (const row of rows) {
        const fields = providerListFields(row.providerJson);
        await this.movies.update({ id: row.id }, {
          listGenres: JSON.stringify(fields.genres),
          listRuntime: fields.runtime,
          listRating: fields.rating,
          listScore: fields.score,
          listVersion: MOVIE_LIST_FIELDS_VERSION,
        });
      }
      done += rows.length;
    }
    if (done) this.logger.log(`Backfilled list fields for ${done} movie(s) in ${Date.now() - started}ms`);
  }

  /** One small row per movie for browsing: no TMDB payload, no file probe JSON. */
  private async movieIndex(userId: string): Promise<IMovieIndexRow[]> {
    await this.listBackfill;
    const rows: Array<Record<string, any>> = await this.movies.query(
      `SELECT m.id, m.title, m.year, m.createdAt, m.posterPath, m.listGenres, m.listRuntime, m.listRating, m.listScore,
              size.maxWidth, size.maxHeight,
              ps.watched, ps.positionSeconds, ps.durationSeconds, ps.updatedAt AS stateUpdatedAt
         FROM movies m
         LEFT JOIN (SELECT movieId, MAX(width) AS maxWidth, MAX(height) AS maxHeight
                      FROM media_files WHERE movieId IS NOT NULL GROUP BY movieId) size ON size.movieId = m.id
         LEFT JOIN playback_states ps ON ps.itemId = m.id AND ps.userId = ? AND ps.itemKind = ?`,
      [userId, ItemKind.MOVIE],
    );
    return rows.map((row) => {
      let genres: string[] = [];
      try { genres = row.listGenres ? JSON.parse(row.listGenres) : []; } catch { genres = []; }
      return {
        id: row.id,
        title: row.title || '',
        year: row.year ?? null,
        createdAt: row.createdAt,
        posterPath: row.posterPath ?? null,
        genres,
        runtime: row.listRuntime ?? null,
        rating: row.listRating ?? null,
        score: row.listScore ?? null,
        quality: qualityFromSize(row.maxWidth, row.maxHeight),
        watched: Boolean(row.watched),
        positionSeconds: Number(row.positionSeconds) || 0,
        durationSeconds: Number(row.durationSeconds) || 0,
        stateUpdatedAt: row.stateUpdatedAt ?? null,
      };
    });
  }

  private movieIndexCard(row: IMovieIndexRow) {
    return {
      id: row.id,
      title: row.title,
      year: row.year,
      posterUrl: this.imageUrl(row.posterPath),
      watched: row.watched,
      playback: {
        positionSeconds: row.positionSeconds,
        durationSeconds: row.durationSeconds,
        watched: row.watched,
        updatedAt: row.stateUpdatedAt,
      },
      createdAt: row.createdAt,
      quality: row.quality,
      runtime: row.runtime,
      score: row.score,
      rating: row.rating,
      genres: row.genres,
    };
  }

  /** Paged, filtered, sorted movie list for the Movies page (infinite scroll). */
  async moviesBrowse(userId: string, query: MovieBrowseQuery) {
    const result = moviesBrowseRun(await this.movieIndex(userId), query);
    return {
      items: result.page.map((row) => this.movieIndexCard(row)),
      total: result.total,
      libraryTotal: result.libraryTotal,
      offset: result.offset,
      limit: result.limit,
      sort: result.sort,
      dir: result.dir,
      facets: result.facets,
    };
  }

  async moviesSimilar(id: string, userId: string, limit = 7) {
    return moviesSimilarRun(await this.movieIndex(userId), id, limit).map((row) => this.movieIndexCard(row));
  }

  async moviesList(userId: string, unwatched?: boolean) {
    const movies = await this.movies.find({ relations: ['files'], order: { title: 'ASC' } });
    const states = await this.states.find({ where: { userId, itemKind: ItemKind.MOVIE } });
    const map = new Map(states.map((row) => [row.itemId, row]));
    let cards = movies.map((movie) => this.movieCard(movie, map.get(movie.id)));
    if (unwatched) cards = cards.filter((card) => !card.watched);
    return cards;
  }

  async movieGet(id: string, userId: string) {
    const movie = await this.movies.findOne({ where: { id }, relations: ['files'] });
    if (!movie) throw new NotFoundException('Movie not found');
    await this.tmdbDetailsEnsure(movie, 'movie');
    await this.ratingsEnsure(movie, 'movie');
    const state = await this.states.findOne({ where: { userId, itemKind: ItemKind.MOVIE, itemId: id } });
    return {
      ...this.movieCard(movie, state || undefined),
      overview: movie.overview,
      backdropUrl: this.imageUrl(movie.backdropPath),
      files: (movie.files || []).map((file) => this.filePublic(file, true)),
      ...this.providerPublic(movie.providerJson),
    };
  }

  async seriesList(userId: string) {
    const rows = await this.series.find({ order: { title: 'ASC' } });
    const episodes = await this.episodes.find();
    const seasons = await this.seasons.find();
    const states = await this.states.find({ where: { userId, itemKind: ItemKind.EPISODE } });
    const watched = new Set(states.filter((row) => row.watched).map((row) => row.itemId));
    const bySeries = new Map<string, Episode[]>();
    for (const episode of episodes) {
      const list = bySeries.get(episode.seriesId) || [];
      list.push(episode);
      bySeries.set(episode.seriesId, list);
    }
    const seasonCount = new Map<string, number>();
    for (const season of seasons) {
      seasonCount.set(season.seriesId, (seasonCount.get(season.seriesId) || 0) + 1);
    }
    return rows.map((row) => {
      const eps = bySeries.get(row.id) || [];
      const unwatchedCount = eps.filter((episode) => !watched.has(episode.id)).length;
      return this.seriesCard(row, {
        episodeCount: eps.length,
        unwatchedCount,
        seasonCount: seasonCount.get(row.id) || 0,
      });
    });
  }

  async seriesGet(id: string, userId: string) {
    const row = await this.series.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Series not found');
    await this.tmdbDetailsEnsure(row, 'tv');
    await this.ratingsEnsure(row, 'tv');
    const seasons = await this.seasons.find({ where: { seriesId: id }, order: { seasonNumber: 'ASC' } });
    const episodes = await this.episodes.find({ where: { seriesId: id }, relations: ['files'], order: { episodeNumber: 'ASC' } });
    const states = await this.states.find({ where: { userId, itemKind: ItemKind.EPISODE } });
    const map = new Map(states.map((s) => [s.itemId, s]));
    return {
      ...this.seriesCard(row, {
        episodeCount: episodes.length,
        unwatchedCount: episodes.filter((episode) => !map.get(episode.id)?.watched).length,
        seasonCount: seasons.length,
      }),
      overview: row.overview,
      backdropUrl: this.imageUrl(row.backdropPath),
      ...this.providerPublic(row.providerJson),
      seasons: seasons.map((season) => ({
        id: season.id,
        seasonNumber: season.seasonNumber,
        title: season.title,
        posterUrl: this.imageUrl(season.posterPath),
        episodes: episodes
          .filter((episode) => episode.seasonId === season.id)
          .map((episode) => ({
            id: episode.id,
            episodeNumber: episode.episodeNumber,
            title: episode.title,
            overview: episode.overview,
            airDate: episode.airDate,
            stillUrl: this.imageUrl(episode.stillPath),
            files: (episode.files || []).map((file) => this.filePublic(file)),
            playback: this.playbackPublic(map.get(episode.id)),
          })),
      })),
    };
  }

  async albumsList() {
    const rows = await this.albums.find({ relations: ['artist'], order: { title: 'ASC' } });
    return rows.map((album) => this.albumCard(album));
  }

  async albumGet(id: string, userId: string) {
    const album = await this.albums.findOne({ where: { id }, relations: ['artist', 'tracks', 'tracks.files'] });
    if (!album) throw new NotFoundException('Album not found');
    const states = await this.states.find({ where: { userId, itemKind: ItemKind.TRACK } });
    const map = new Map(states.map((s) => [s.itemId, s]));
    const tracks = [...(album.tracks || [])].sort((a, b) => (a.discNumber || 0) - (b.discNumber || 0) || (a.trackNumber || 0) - (b.trackNumber || 0));
    return {
      ...this.albumCard(album),
      tracks: tracks.map((track) => ({
        id: track.id,
        title: track.title,
        trackNumber: track.trackNumber,
        discNumber: track.discNumber,
        duration: track.duration,
        files: (track.files || []).map((file) => this.filePublic(file)),
        playback: this.playbackPublic(map.get(track.id)),
      })),
    };
  }

  async history(userId: string) {
    const rows = await this.states.find({ where: { userId }, order: { updatedAt: 'DESC' }, take: 200 });
    const items: Array<Record<string, unknown>> = [];
    for (const row of rows) {
      const hydrated = await this.historyItemHydrate(row);
      if (hydrated) items.push(hydrated);
    }
    return items;
  }

  async historyClear(userId: string, id: string) {
    await this.states.delete({ id, userId });
    return { ok: true };
  }

  async progressSave(userId: string, body: {
    itemKind: ItemKind;
    itemId: string;
    positionSeconds: number;
    durationSeconds: number;
    watched?: boolean;
  }) {
    let row = await this.states.findOne({ where: { userId, itemKind: body.itemKind, itemId: body.itemId } });
    const duration = body.durationSeconds || 0;
    const position = body.positionSeconds || 0;
    const watched = body.watched ?? (duration > 0 && (position / duration >= 0.9 || duration - position < 12));
    if (!row) {
      row = this.states.create({
        userId,
        itemKind: body.itemKind,
        itemId: body.itemId,
        positionSeconds: position,
        durationSeconds: duration,
        watched,
        updatedAt: new Date(),
      });
    } else {
      row.positionSeconds = position;
      row.durationSeconds = duration;
      row.watched = watched;
      row.updatedAt = new Date();
    }
    return this.states.save(row);
  }

  async watchedSet(userId: string, itemKind: ItemKind, itemId: string, watched: boolean) {
    return this.progressSave(userId, {
      itemKind,
      itemId,
      positionSeconds: watched ? 0 : 0,
      durationSeconds: 0,
      watched,
    });
  }

  async unmatched(kind?: MatchKind) {
    const files = await this.files.find({
      where: { movieId: IsNull(), episodeId: IsNull(), trackId: IsNull() },
      relations: ['libraryRoot'],
      order: { path: 'ASC' },
    });
    return files
      .filter((file) => !kind || this.fileMatchKind(file) === kind)
      .map((file) => ({
        ...this.filePublic(file, true),
        libraryKind: file.libraryRoot?.kind || null,
        matchHint: this.matchHint(file),
      }));
  }

  async fileGet(id: string) {
    const file = await this.files.findOne({
      where: { id },
      relations: ['movie', 'episode', 'episode.series', 'track', 'track.album', 'track.artist', 'libraryRoot'],
    });
    if (!file) throw new NotFoundException('File not found');
    return {
      ...this.filePublic(file, true),
      movie: file.movie ? { id: file.movie.id, title: file.movie.title } : null,
      episode: file.episode ? {
        id: file.episode.id,
        title: file.episode.title,
        seriesTitle: file.episode.series?.title,
      } : null,
      track: file.track ? {
        id: file.track.id,
        title: file.track.title,
        albumTitle: file.track.album?.title,
        artistName: file.track.artist?.name,
      } : null,
    };
  }

  async metadataSearch(query: string, type: 'movie' | 'tv' | 'music', year?: number | null) {
    if (type === 'music') {
      const [artist, album] = query.includes(' - ') ? query.split(' - ') : ['', query];
      return this.musicbrainz.searchRelease(artist.trim() || query, (album || query).trim());
    }
    const q = searchTitleFromQuery(query);
    const yearHint = year || yearFrom(query);
    if (type === 'tv') {
      const hits = await this.tmdb.searchTv(q);
      if (!yearHint) return hits;
      return [...hits].sort((a, b) => titleScore(b.title, q, b.year, yearHint) - titleScore(a.title, q, a.year, yearHint));
    }
    return this.tmdb.searchMovie(q, yearHint);
  }

  async fileMatch(id: string, body: {
    type: 'movie' | 'episode' | 'track';
    tmdbId?: number;
    season?: number;
    episode?: number;
    releaseId?: string;
    title?: string;
  }) {
    const file = await this.files.findOne({ where: { id } });
    if (!file) throw new NotFoundException('File not found');
    if (body.type === 'movie' && body.tmdbId) return this.match.movieLink(file, body.tmdbId);
    if (body.type === 'episode' && body.tmdbId && body.season != null && body.episode != null) {
      return this.match.episodeLink(file, body.tmdbId, body.season, body.episode);
    }
    if (body.type === 'track' && body.releaseId) return this.match.trackLink(file, body.releaseId, body.title);
    throw new BadRequestException('Incomplete match payload');
  }

  async fileUnmatch(id: string) {
    const file = await this.files.findOne({ where: { id } });
    if (!file) throw new NotFoundException('File not found');
    file.movieId = null;
    file.episodeId = null;
    file.trackId = null;
    await this.files.save(file);
    return { ok: true };
  }

  async itemRefresh(kind: 'movie' | 'series' | 'album', id: string) {
    if (kind === 'movie') {
      const movie = await this.movies.findOne({ where: { id } });
      if (!movie) throw new NotFoundException('Movie not found');
      return this.match.movieRefresh(movie);
    }
    if (kind === 'series') {
      const series = await this.series.findOne({ where: { id } });
      if (!series) throw new NotFoundException('Series not found');
      return this.match.seriesRefresh(series);
    }
    const album = await this.albums.findOne({ where: { id } });
    if (!album) throw new NotFoundException('Album not found');
    if (!album.musicbrainzId) throw new BadRequestException('This album has no MusicBrainz id to refresh from');
    album.coverPath = await this.musicbrainz.coverDownload(album.musicbrainzId, `albums/${album.id}/cover.jpg`) || album.coverPath;
    return this.albums.save(album);
  }

  async itemUpdate(kind: 'movie' | 'series' | 'album', id: string, body: {
    title?: string;
    year?: number | null;
    overview?: string;
    artistName?: string;
  }) {
    if (kind === 'movie') {
      const movie = await this.movies.findOne({ where: { id } });
      if (!movie) throw new NotFoundException('Movie not found');
      if (body.title?.trim()) movie.title = body.title.trim();
      if (body.year !== undefined) movie.year = body.year ? Number(body.year) : null;
      if (body.overview !== undefined) movie.overview = body.overview;
      return this.movies.save(movie);
    }
    if (kind === 'series') {
      const series = await this.series.findOne({ where: { id } });
      if (!series) throw new NotFoundException('Series not found');
      if (body.title?.trim()) series.title = body.title.trim();
      if (body.year !== undefined) series.year = body.year ? Number(body.year) : null;
      if (body.overview !== undefined) series.overview = body.overview;
      return this.series.save(series);
    }
    const album = await this.albums.findOne({ where: { id }, relations: ['artist'] });
    if (!album) throw new NotFoundException('Album not found');
    if (body.title?.trim()) album.title = body.title.trim();
    if (body.year !== undefined) album.year = body.year ? Number(body.year) : null;
    if (body.artistName?.trim()) {
      const name = body.artistName.trim();
      let artist = await this.artists.findOne({ where: { name } });
      if (!artist) {
        artist = this.artists.create({ name });
        await this.artists.save(artist);
      }
      album.artistId = artist.id;
    }
    return this.albums.save(album);
  }

  async artworkList(kind: 'movie' | 'series' | 'album', id: string) {
    if (kind === 'album') {
      const album = await this.albums.findOne({ where: { id } });
      if (!album) throw new NotFoundException('Album not found');
      const covers = album.musicbrainzId ? await this.musicbrainz.coverList(album.musicbrainzId) : [];
      return { provider: album.musicbrainzId ? 'musicbrainz' : null, posters: covers, backdrops: [] };
    }
    if (kind === 'movie') {
      const movie = await this.movies.findOne({ where: { id } });
      if (!movie) throw new NotFoundException('Movie not found');
      if (!movie.tmdbId) return { provider: null, posters: [], backdrops: [] };
      const images = await this.tmdb.imagesGet('movie', movie.tmdbId);
      return { provider: 'tmdb', ...images };
    }
    const series = await this.series.findOne({ where: { id } });
    if (!series) throw new NotFoundException('Series not found');
    if (!series.tmdbId) return { provider: null, posters: [], backdrops: [] };
    const images = await this.tmdb.imagesGet('tv', series.tmdbId);
    return { provider: 'tmdb', ...images };
  }

  async artworkPick(kind: 'movie' | 'series' | 'album', id: string, body: {
    slot: 'poster' | 'backdrop' | 'cover';
    tmdbPath?: string;
    url?: string;
  }) {
    const dest = this.artworkDest(kind, id, body.slot);
    let saved: string | null = null;
    if (body.tmdbPath) saved = await this.tmdb.imageDownload(body.tmdbPath, dest);
    else if (body.url) saved = await imageCacheWriteUrl(body.url, dest);
    if (!saved) throw new BadRequestException('Could not download that image');
    await this.artworkPathSet(kind, id, body.slot, saved);
    return { ok: true, path: saved };
  }

  async artworkUpload(kind: 'movie' | 'series' | 'album', id: string, slot: 'poster' | 'backdrop' | 'cover', file?: { buffer: Buffer; mimetype?: string }) {
    if (!file?.buffer?.length) throw new BadRequestException('Image file is required');
    if (file.mimetype && !file.mimetype.startsWith('image/')) throw new BadRequestException('File must be an image');
    const dest = this.artworkDest(kind, id, slot);
    const saved = imageCacheWriteBuffer(dest, file.buffer);
    await this.artworkPathSet(kind, id, slot, saved);
    return { ok: true, path: saved };
  }

  private artworkDest(kind: 'movie' | 'series' | 'album', id: string, slot: 'poster' | 'backdrop' | 'cover') {
    if (kind === 'album' || slot === 'cover') return `albums/${id}/cover.jpg`;
    const folder = kind === 'series' ? 'series' : 'movies';
    return slot === 'backdrop' ? `${folder}/${id}/backdrop.jpg` : `${folder}/${id}/poster.jpg`;
  }

  private async artworkPathSet(kind: 'movie' | 'series' | 'album', id: string, slot: 'poster' | 'backdrop' | 'cover', destRelative: string) {
    if (kind === 'album' || slot === 'cover') {
      const album = await this.albums.findOne({ where: { id } });
      if (!album) throw new NotFoundException('Album not found');
      album.coverPath = destRelative;
      await this.albums.save(album);
      return;
    }
    if (kind === 'movie') {
      const movie = await this.movies.findOne({ where: { id } });
      if (!movie) throw new NotFoundException('Movie not found');
      if (slot === 'backdrop') movie.backdropPath = destRelative;
      else movie.posterPath = destRelative;
      await this.movies.save(movie);
      return;
    }
    const series = await this.series.findOne({ where: { id } });
    if (!series) throw new NotFoundException('Series not found');
    if (slot === 'backdrop') series.backdropPath = destRelative;
    else series.posterPath = destRelative;
    await this.series.save(series);
  }

  async search(query: string, userId: string) {
    const q = `%${query.trim().toLowerCase()}%`;
    if (!query.trim()) return { movies: [], series: [], albums: [] };
    const movies = await this.movies.createQueryBuilder('m')
      .where('lower(m.title) like :q', { q })
      .orderBy('m.title', 'ASC')
      .take(24)
      .getMany();
    const series = await this.series.createQueryBuilder('s')
      .where('lower(s.title) like :q', { q })
      .orderBy('s.title', 'ASC')
      .take(24)
      .getMany();
    const albums = await this.albums.createQueryBuilder('a')
      .leftJoinAndSelect('a.artist', 'artist')
      .where('lower(a.title) like :q OR lower(artist.name) like :q', { q })
      .orderBy('a.title', 'ASC')
      .take(24)
      .getMany();
    const states = await this.states.find({ where: { userId, itemKind: ItemKind.MOVIE } });
    const map = new Map(states.map((row) => [row.itemId, row]));
    return {
      movies: movies.map((movie) => this.movieCard(movie, map.get(movie.id))),
      series: series.map((row) => this.seriesCard(row)),
      albums: albums.map((album) => this.albumCard(album)),
    };
  }

  imagePath(relative: string): string {
    const dest = path.join(dataDirEnsure(), 'images', relative);
    if (!fs.existsSync(dest)) throw new NotFoundException('Image not found');
    return dest;
  }

  private async continueWatching(userId: string) {
    const rows = await this.states.find({
      where: { userId, watched: false },
      order: { updatedAt: 'DESC' },
      take: 24,
    });
    const items: Array<Record<string, unknown>> = [];
    for (const row of rows) {
      if (row.positionSeconds < 8) continue;
      const hydrated = await this.historyItemHydrate(row);
      if (hydrated) items.push(hydrated);
    }
    return items;
  }

  private async historyItemHydrate(row: PlaybackState) {
    if (row.itemKind === ItemKind.MOVIE) {
      const movie = await this.movies.findOne({ where: { id: row.itemId }, relations: ['files'] });
      if (!movie) return null;
      const meta = this.providerPublic(movie.providerJson);
      return {
        id: row.id,
        itemKind: row.itemKind,
        itemId: row.itemId,
        title: movie.title,
        subtitle: movie.year ? String(movie.year) : '',
        posterUrl: this.imageUrl(movie.posterPath),
        backdropUrl: this.imageUrl(movie.backdropPath),
        stillUrl: this.imageUrl(movie.backdropPath) || this.imageUrl(movie.posterPath),
        fileId: movie.files?.[0]?.id || null,
        playback: this.playbackPublic(row),
        quality: this.qualityFromFiles(movie.files),
        hdr: this.hdrFromFiles(movie.files),
        year: movie.year,
        rating: meta.rating,
        runtime: meta.runtime,
        overview: movie.overview,
      };
    }
    if (row.itemKind === ItemKind.EPISODE) {
      const episode = await this.episodes.findOne({
        where: { id: row.itemId },
        relations: ['series', 'season', 'files'],
      });
      if (!episode) return null;
      const meta = this.providerPublic(episode.series?.providerJson);
      const runtime = episode.files?.[0]?.duration ? Math.round(episode.files[0].duration / 60) : meta.runtime;
      return {
        id: row.id,
        itemKind: row.itemKind,
        itemId: row.itemId,
        title: episode.series?.title || episode.title,
        subtitle: `S${episode.season?.seasonNumber || 0} · E${episode.episodeNumber} · ${episode.title}`,
        posterUrl: this.imageUrl(episode.stillPath) || this.imageUrl(episode.series?.posterPath),
        backdropUrl: this.imageUrl(episode.series?.backdropPath),
        stillUrl: this.imageUrl(episode.stillPath) || this.imageUrl(episode.series?.backdropPath),
        fileId: episode.files?.[0]?.id || null,
        seriesId: episode.seriesId,
        playback: this.playbackPublic(row),
        quality: this.qualityFromFiles(episode.files),
        hdr: this.hdrFromFiles(episode.files),
        year: episode.series?.year || null,
        rating: meta.rating,
        runtime,
        overview: episode.overview,
        seasonNumber: episode.season?.seasonNumber || 0,
        episodeNumber: episode.episodeNumber,
        episodeTitle: episode.title,
      };
    }
    const track = await this.tracks.findOne({ where: { id: row.itemId }, relations: ['album', 'artist', 'files'] });
    if (!track) return null;
    return {
      id: row.id,
      itemKind: row.itemKind,
      itemId: row.itemId,
      title: track.title,
      subtitle: `${track.artist?.name || ''} · ${track.album?.title || ''}`,
      posterUrl: this.imageUrl(track.album?.coverPath),
      fileId: track.files?.[0]?.id || null,
      playback: this.playbackPublic(row),
    };
  }

  private movieCard(movie: Movie, state?: PlaybackState) {
    const meta = this.providerPublic(movie.providerJson);
    return {
      id: movie.id,
      title: movie.title,
      year: movie.year,
      posterUrl: this.imageUrl(movie.posterPath),
      backdropUrl: this.imageUrl(movie.backdropPath),
      playback: this.playbackPublic(state),
      watched: Boolean(state?.watched),
      createdAt: movie.createdAt,
      quality: this.qualityFromFiles(movie.files),
      hdr: this.hdrFromFiles(movie.files),
      ...meta,
    };
  }

  private seriesCard(series: Series, counts?: { episodeCount: number; unwatchedCount: number; seasonCount: number }) {
    const meta = this.providerPublic(series.providerJson);
    return {
      id: series.id,
      title: series.title,
      year: series.year,
      posterUrl: this.imageUrl(series.posterPath),
      backdropUrl: this.imageUrl(series.backdropPath),
      episodeCount: counts?.episodeCount || 0,
      unwatchedCount: counts?.unwatchedCount || 0,
      seasonCount: counts?.seasonCount || 0,
      ...meta,
    };
  }

  private async tmdbDetailsEnsure(row: Movie | Series, kind: 'movie' | 'tv') {
    if (!row.tmdbId) return;
    let raw: Record<string, any> = {};
    try { raw = row.providerJson ? JSON.parse(row.providerJson) : {}; } catch { raw = {}; }
    const hasCredits = Boolean(raw.credits?.crew?.length || raw.credits?.cast?.length || raw.created_by?.length);
    if (hasCredits) return;
    try {
      const detail = kind === 'movie' ? await this.tmdb.movieGet(row.tmdbId) : await this.tmdb.seriesGet(row.tmdbId);
      const next = (detail.raw || {}) as Record<string, any>;
      if (raw.mnScores) next.mnScores = raw.mnScores;
      row.providerJson = JSON.stringify(next);
      if (detail.overview && !row.overview) row.overview = detail.overview;
      if (kind === 'movie') await this.movies.save(row as Movie);
      else await this.series.save(row as Series);
    } catch {
      /* keep the stored JSON if TMDB is unavailable */
    }
  }

  private async ratingsEnsure(row: Movie | Series, kind: 'movie' | 'tv') {
    let raw: Record<string, any> = {};
    try { raw = row.providerJson ? JSON.parse(row.providerJson) : {}; } catch { raw = {}; }
    const tmdbScore = Number(raw.vote_average) || null;
    const cached = this.ratings.parseCached(row.providerJson);
    if (!this.ratings.needsRefresh(cached, tmdbScore)) return;
    let imdbId = this.ratings.imdbIdFrom(row.providerJson);
    if (!imdbId && row.tmdbId) {
      try {
        const ids = await this.tmdb.externalIds(kind, row.tmdbId);
        imdbId = ids?.imdb_id || null;
      } catch {
        imdbId = null;
      }
    }
    const scores = await this.ratings.scoresGet({ imdbId, kind, tmdbScore, cached });
    if (!scores.length) return;
    row.providerJson = this.ratings.mergeInto(row.providerJson, scores);
    if (kind === 'movie') await this.movies.save(row as Movie);
    else await this.series.save(row as Series);
  }

  private qualityFromFiles(files?: MediaFile[]) {
    const width = Math.max(0, ...(files || []).map((file) => file.width || 0));
    const height = Math.max(0, ...(files || []).map((file) => file.height || 0));
    return qualityFromSize(width, height);
  }

  private hdrFromFiles(files?: MediaFile[]) {
    const row = (files || []).find((file) => file.hdrKind && file.hdrKind !== 'none');
    if (!row) return null;
    if (row.hdrKind === 'dolby_vision') return 'Dolby Vision';
    if (row.hdrKind === 'hdr10') return 'HDR';
    if (row.hdrKind === 'hlg') return 'HLG';
    return row.hdrKind;
  }

  private providerPublic(json: string | null | undefined) {
    const empty = {
      genres: [] as string[],
      runtime: null as number | null,
      rating: null as string | null,
      score: null as number | null,
      scores: [] as Array<{ src: string; value: string; tip: string }>,
      studios: [] as string[],
      releaseDate: null as string | null,
      directors: [] as string[],
      creators: [] as string[],
      writers: [] as string[],
      cast: [] as Array<{ name: string; role: string; photoUrl: string | null }>,
      trailerKey: null as string | null,
      status: null as string | null,
      endYear: null as number | null,
    };
    if (!json) return empty;
    try {
      const raw = JSON.parse(json) as Record<string, any>;
      const { genres, runtime, rating, score } = providerListFieldsFromRaw(raw);
      const studios = Array.isArray(raw.production_companies)
        ? raw.production_companies.map((row: { name?: string }) => row.name).filter(Boolean)
        : [];
      const releaseDate = raw.release_date || raw.first_air_date || null;
      const lastAir = raw.last_air_date ? Number(String(raw.last_air_date).slice(0, 4)) : null;
      const crew = raw.credits?.crew || [];
      const castSrc = raw.credits?.cast || raw.aggregate_credits?.cast || [];
      const cast = castSrc.slice(0, 12).map((row: { id?: number; name?: string; character?: string; profile_path?: string | null; roles?: Array<{ character?: string }> }) => {
        const personId = Number(row.id) || 0;
        return {
          name: row.name || '',
          role: row.character || row.roles?.[0]?.character || '',
          photoUrl: personId ? this.imageUrlIfExists(this.tmdb.castImagePath(personId)) : null,
        };
      }).filter((row: { name: string }) => row.name);
      const unique = (rows: string[]) => [...new Set(rows.filter(Boolean))];
      const directors = unique(crew.filter((row: { job?: string }) => row.job === 'Director').map((row: { name?: string }) => row.name || ''));
      const creators = unique([
        ...(Array.isArray(raw.created_by) ? raw.created_by.map((row: { name?: string }) => row.name || '') : []),
        ...crew.filter((row: { job?: string }) => row.job === 'Creator').map((row: { name?: string }) => row.name || ''),
      ]);
      const writers = unique(crew.filter((row: { job?: string }) => row.job === 'Writer' || row.job === 'Screenplay').map((row: { name?: string }) => row.name || ''));
      const trailer = (raw.videos?.results as Array<{ site?: string; type?: string; key?: string }> | undefined)
        ?.find((row) => row.site === 'YouTube' && (row.type === 'Trailer' || row.type === 'Teaser') && row.key);
      const cachedScores = Array.isArray(raw.mnScores) ? raw.mnScores : [];
      const scores = cachedScores.length
        ? cachedScores
        : (score ? [{ src: 'TMDB', value: `${Math.round(score * 10)}%`, tip: 'TMDB user score' }] : []);
      return {
        genres, runtime, rating, score, scores, studios, releaseDate, directors, creators, writers, cast,
        trailerKey: trailer?.key || null,
        status: raw.status || null,
        endYear: Number.isFinite(lastAir) ? lastAir : null,
      };
    } catch {
      return empty;
    }
  }

  private albumCard(album: Album) {
    return {
      id: album.id,
      title: album.title,
      year: album.year,
      artistName: album.artist?.name || '',
      coverUrl: this.imageUrl(album.coverPath),
    };
  }

  private imageUrl(relative: string | null | undefined): string | null {
    if (!relative) return null;
    const dest = path.join(dataDirEnsure(), 'images', relative);
    let stamp = 0;
    try {
      stamp = Math.floor(fs.statSync(dest).mtimeMs);
    } catch {
      stamp = 0;
    }
    return `/api/images/${relative}${stamp ? `?v=${stamp}` : ''}`;
  }

  private imageUrlIfExists(relative: string | null | undefined): string | null {
    if (!relative) return null;
    const dest = path.join(dataDirEnsure(), 'images', relative);
    if (!fs.existsSync(dest)) return null;
    return this.imageUrl(relative);
  }

  filePublic(file: MediaFile, includePath = false) {
    let audioCodecs: string[] = [];
    try { audioCodecs = file.audioCodecs ? JSON.parse(file.audioCodecs) : []; } catch { audioCodecs = []; }
    return {
      id: file.id,
      basename: path.basename(file.path),
      folder: path.dirname(file.path),
      path: includePath ? file.path : undefined,
      size: file.size,
      duration: file.duration,
      videoCodec: file.videoCodec,
      audioCodecs,
      audioTracks: this.ffmpeg.audioTracksFromFile(file),
      width: file.width,
      height: file.height,
      hdrKind: file.hdrKind,
      movieId: file.movieId,
      episodeId: file.episodeId,
      trackId: file.trackId,
    };
  }

  private playbackPublic(state?: PlaybackState) {
    if (!state) return { positionSeconds: 0, durationSeconds: 0, watched: false, updatedAt: null };
    return {
      positionSeconds: state.positionSeconds,
      durationSeconds: state.durationSeconds,
      watched: state.watched,
      updatedAt: state.updatedAt,
    };
  }

  private fileMatchKind(file: MediaFile): MatchKind {
    const ext = path.extname(file.path).toLowerCase();
    if (file.libraryRoot?.kind === LibraryKind.MUSIC || AUDIO_EXTENSIONS.has(ext)) return 'music';
    const parsed = mediaPathParse(file.path);
    if (parsed?.kind === 'episode' || file.libraryRoot?.kind === LibraryKind.TV) return 'tv';
    return 'movie';
  }

  private matchHint(file: MediaFile) {
    const kind = this.fileMatchKind(file);
    const parsed = mediaPathParse(file.path);
    if (kind === 'tv' && parsed?.kind === 'episode') {
      return {
        type: 'tv' as const,
        title: parsed.title,
        year: parsed.year,
        season: parsed.season,
        episode: parsed.episode,
      };
    }
    if (kind === 'movie' && parsed?.kind === 'movie') {
      return {
        type: 'movie' as const,
        title: parsed.title,
        year: parsed.year,
        season: null as number | null,
        episode: null as number | null,
      };
    }
    return {
      type: kind,
      title: path.parse(file.path).name,
      year: null as number | null,
      season: null as number | null,
      episode: null as number | null,
    };
  }

  private async fileExtrasClear(fileIds: string[]) {
    if (!fileIds.length) return;
    const em = this.files.manager;
    const segments = em.getRepository(MediaSegment);
    const analyses = em.getRepository(SegmentAnalysis);
    for (let i = 0; i < fileIds.length; i += 400) {
      const chunk = fileIds.slice(i, i + 400);
      await segments.delete({ fileId: In(chunk) });
      await analyses.delete({ fileId: In(chunk) });
    }
    const fingerprints = fingerprintsDirGet();
    for (const fileId of fileIds) {
      const dest = path.join(fingerprints, `${fileId}.json`);
      try { if (fs.existsSync(dest)) fs.unlinkSync(dest); } catch { /* ignore */ }
    }
  }

  private async emptyTitlesSweep() {
    const files = await this.files.find({ select: ['movieId', 'episodeId', 'trackId'] });
    const usedMovies = new Set(files.map((file) => file.movieId).filter(Boolean));
    const usedEpisodes = new Set(files.map((file) => file.episodeId).filter(Boolean));
    const usedTracks = new Set(files.map((file) => file.trackId).filter(Boolean));

    const movies = await this.movies.find({ select: ['id'] });
    for (const movie of movies) {
      if (usedMovies.has(movie.id)) continue;
      await this.states.delete({ itemKind: ItemKind.MOVIE, itemId: movie.id });
      await this.movies.delete({ id: movie.id });
      this.imageDirRemove('movies', movie.id);
    }

    const seasonIds = new Set<string>();
    const seriesIds = new Set<string>();
    const episodes = await this.episodes.find({ select: ['id', 'seasonId', 'seriesId'] });
    for (const episode of episodes) {
      if (usedEpisodes.has(episode.id)) continue;
      await this.states.delete({ itemKind: ItemKind.EPISODE, itemId: episode.id });
      seasonIds.add(episode.seasonId);
      seriesIds.add(episode.seriesId);
      await this.episodes.delete({ id: episode.id });
      this.imageDirRemove('episodes', episode.id);
    }
    for (const seasonId of seasonIds) {
      if (await this.episodes.count({ where: { seasonId } })) continue;
      await this.seasons.delete({ id: seasonId });
      this.imageDirRemove('seasons', seasonId);
    }
    for (const seriesId of seriesIds) {
      if (await this.episodes.count({ where: { seriesId } })) continue;
      await this.seasons.delete({ seriesId });
      await this.series.delete({ id: seriesId });
      this.imageDirRemove('series', seriesId);
    }

    const albumIds = new Set<string>();
    const artistIds = new Set<string>();
    const tracks = await this.tracks.find({ select: ['id', 'albumId', 'artistId'] });
    for (const track of tracks) {
      if (usedTracks.has(track.id)) continue;
      await this.states.delete({ itemKind: ItemKind.TRACK, itemId: track.id });
      albumIds.add(track.albumId);
      artistIds.add(track.artistId);
      await this.tracks.delete({ id: track.id });
    }
    for (const albumId of albumIds) {
      if (await this.tracks.count({ where: { albumId } })) continue;
      await this.albums.delete({ id: albumId });
      this.imageDirRemove('albums', albumId);
    }
    for (const artistId of artistIds) {
      if (await this.tracks.count({ where: { artistId } })) continue;
      if (await this.albums.count({ where: { artistId } })) continue;
      await this.artists.delete({ id: artistId });
    }
  }

  private imageDirRemove(kind: string, id: string) {
    const dest = path.join(dataDirEnsure(), 'images', kind, id);
    try { fs.rmSync(dest, { recursive: true, force: true }); } catch { /* ignore */ }
  }

  private lanAddresses(): string[] {
    const nets = os.networkInterfaces();
    const out: string[] = [];
    for (const list of Object.values(nets)) {
      for (const net of list || []) {
        if (net.family === 'IPv4' && !net.internal) out.push(net.address);
      }
    }
    return out;
  }
}

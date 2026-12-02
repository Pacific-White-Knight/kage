import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import fs from 'fs';
import path from 'path';
import { In, IsNull, Repository } from 'typeorm';
import { IAudioMetadata, parseFile } from 'music-metadata';
import { AUDIO_EXTENSIONS, LibraryKind } from '../common/enums';
import { FfmpegService } from '../ffmpeg/ffmpeg.service';
import { mapPool } from '../common/limit';
import {
  Album, Artist, Episode, LibraryRoot, MediaFile, Movie, Season, Series, Track,
} from '../entities';
import { dataDirEnsure } from '../config/data-dir';
import { isGenericFile, mediaPathParse, showContextFromAncestors, titleNormalize } from '../metadata/filename-parser';
import { albumKindsRefresh } from '../music/album-kind';
import { albumDiscsMerge, albumsSplitMerge } from '../music/album-merge';
import { trackArtStore } from '../music/cover-art';
import { discFromFolder, discSplit, tagsFromFolder } from '../music/folder-tags';
import { genreForTrack, isGameSoundtrackPath } from '../music/genre';
import { MusicBrainzService } from '../metadata/musicbrainz.service';
import { ITmdbSeason, TmdbService } from '../metadata/tmdb.service';
import { episodeNumberByTitle, episodeTitleScore } from './episode-title';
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
/** TMDB's name for an episode it knows little about yet, and the scan's own fallback. */
const PLACEHOLDER_TITLE = /^Episode \d+$/i;

const artworkMissing = (relative: string | null) => (
  !relative || !fs.existsSync(path.join(dataDirEnsure(), 'images', relative))
);

/** TMDB's new payload, keeping the rating-site scores cached inside the old one (see RatingsService). */
const providerJsonKeepScores = (previous: string | null, raw: unknown): string => {
  const next = { ...((raw || {}) as Record<string, unknown>) };
  try {
    const old = previous ? JSON.parse(previous) as Record<string, unknown> : {};
    if (old.mnScores) next.mnScores = old.mnScores;
    if (old.mnScoresCheckedAt) next.mnScoresCheckedAt = old.mnScoresCheckedAt;
  } catch { /* unreadable old payload: nothing to keep */ }
  return JSON.stringify(next);
};
// TMDB had no still / season poster: ask again after this long (new episodes get stills later).
const IMAGE_RECHECK_DAYS = 14;
const imageCheckedRecently = (at: Date | string | null | undefined) => (
  Boolean(at) && Date.now() - new Date(at as Date).getTime() < IMAGE_RECHECK_DAYS * 864e5
);

const isUniqueError = (err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  return /UNIQUE constraint failed/i.test(message) || /SQLITE_CONSTRAINT/i.test(message);
};

@Injectable()
export class MatchService {
  private readonly logger = new Logger(MatchService.name);
  private readonly inflight = new Map<string, Promise<unknown>>();
  /** TMDB season episode lists for title matching, kept for one matching run. */
  private readonly seasonLists = new Map<string, Promise<ITmdbSeason | null>>();
  /** TMDB season lists per show, for year-numbered seasons (see tmdbSeasonNumber). */
  private readonly showSeasons = new Map<number, Promise<Array<{ seasonNumber: number; name: string; airDate: string | null }>>>();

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
    private readonly ffmpeg: FfmpegService,
    private readonly movieMatcher: MovieMatcher,
    private readonly tvMatcher: TvMatcher,
  ) {}

  /** `rootIds`: only files in these library folders (a folder's own Scan / Match). */
  async matchStart(opts: { kind?: MatchKind; fileIds?: string[]; rootIds?: string[] } = {}): Promise<boolean> {
    return this.jobs.run(() => this.matchUnmatched(opts));
  }

  async matchUnmatched(opts: { kind?: MatchKind; fileIds?: string[]; rootIds?: string[] } = {}): Promise<void> {
    this.movieMatcher.cacheClear();
    this.tvMatcher.cacheClear();
    this.seasonLists.clear();
    this.showSeasons.clear();
    const files = await this.unmatchedFiles(opts);
    if (!files.length) {
      await this.episodeStillsBackfill(undefined, opts.rootIds);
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
    if (musicFiles.length) {
      // Albums stored per disc before the scanner knew "… CD1" (new files are filed right).
      await albumDiscsMerge(this.albums);
      // Files without an album-artist tag land in one album per track artist: rejoin by folder.
      const merged = await albumsSplitMerge(this.albums);
      if (merged) this.logger.log(`Rejoined ${merged} album(s) split by track artist`);
      // New tracks can change an album's type (genre tags, folder): one query over all albums.
      await albumKindsRefresh(this.albums);
      // Then one MusicBrainz cover lookup per new album (after the merges, so once per real album).
      await this.albumCoversFetch(musicFiles.map((file) => file.id));
    }
    await this.episodeStillsBackfill(undefined, opts.rootIds);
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
    if (file.movieId || file.episodeId || file.trackId || file.audioPartId) return { file, action: 'none' };
    const root = file.libraryRoot;
    if (!root || root.kind === LibraryKind.AUDIO) return { file, action: 'none' };
    const ext = path.extname(file.path).toLowerCase();
    const isAudio = AUDIO_EXTENSIONS.has(ext);
    if (root.kind === LibraryKind.MUSIC || isAudio) return { file, action: 'music' };
    // "DISC 1.mp4" etc.: any search would match nonsense ("krotoplaxx diary disc 1.1"); leave
    // it in Unmatched for a manual match.
    if (isGenericFile(file.path)) return { file, action: 'none' };
    const parsed = mediaPathParse(file.path);
    if (parsed?.kind === 'episode') {
      let hit = await this.tvMatcher.bestHit(parsed.title, parsed.year);
      if (!hit) {
        // The show name in the file can be wrong ("vking S01E01" in "Vikings\Season 01"):
        // fall back to the show folder's name.
        const folder = showContextFromAncestors(file.path);
        if (folder.title && titleNormalize(folder.title) !== titleNormalize(parsed.title)) {
          hit = await this.tvMatcher.bestHit(folder.title, folder.year || parsed.year);
        }
      }
      if (!hit) return { file, action: 'none' };
      const season = await this.tmdbSeasonNumber(hit.id, parsed.season);
      const episode = await this.episodeNumberResolve(hit.id, season, parsed.episode, parsed.episodeTitle);
      return { file, action: 'episode', tmdbId: hit.id, season, episode };
    }
    if (parsed?.kind === 'movie') {
      const hit = await this.movieMatcher.bestHit(parsed.title, parsed.year);
      if (!hit) return { file, action: 'none' };
      return { file, action: 'movie', tmdbId: hit.id };
    }
    return { file, action: 'none' };
  }

  /**
   * TMDB's number for a season the file names by year ("S1937E13"): shows like Disney Animated
   * Shorts number their seasons 1, 2, … and name them "Season 1937". Plain numbers, years TMDB
   * itself uses as numbers, and years TMDB doesn't list (kept as "Season 1950") pass through.
   */
  async tmdbSeasonNumber(tmdbId: number, season: number): Promise<number> {
    if (season < 1900) return season;
    let list = this.showSeasons.get(tmdbId);
    if (!list) {
      list = this.tmdb.tvSeasonsList(tmdbId).catch(() => []);
      this.showSeasons.set(tmdbId, list);
    }
    const seasons = await list;
    if (seasons.some((row) => row.seasonNumber === season)) return season;
    const named = seasons.find((row) => new RegExp(`(^|\\D)${season}(\\D|$)`).test(row.name));
    if (named) return named.seasonNumber;
    const aired = seasons.filter((row) => row.seasonNumber > 0 && row.airDate?.startsWith(String(season)));
    return aired.length === 1 ? aired[0].seasonNumber : season;
  }

  /**
   * The episode a file belongs to: its number, unless the title in its name clearly names
   * another episode of that season on TMDB (files numbered another way, e.g. old Plex / TVDB).
   */
  private async episodeNumberResolve(tmdbId: number, season: number, episode: number, title?: string): Promise<number> {
    if (!title) return episode;
    const key = `${tmdbId}:${season}`;
    let list = this.seasonLists.get(key);
    if (!list) {
      list = this.tmdb.seasonGet(tmdbId, season);
      this.seasonLists.set(key, list);
    }
    const detail = await list;
    if (!detail?.episodes?.length) return episode;
    return episodeNumberByTitle(detail.episodes.map((row) => ({ episodeNumber: row.episodeNumber, title: row.title })), episode, title);
  }

  /**
   * Re-links already matched episode files whose name carries a title that doesn't match their
   * episode but clearly matches another one in the season (numbering differences). Returns how
   * many files moved; the caller removes episodes left without files.
   */
  async episodeTitlesRecheck(rootIds?: string[]): Promise<number> {
    this.seasonLists.clear();
    const scope = rootIds?.length ? `AND f.libraryRootId IN (${rootIds.map(() => '?').join(',')})` : '';
    const rows: Array<{ id: string; path: string; tmdbId: number; seasonNumber: number; episodeNumber: number; title: string }> = await this.files.query(
      `SELECT f.id, f.path, s.tmdbId, se.seasonNumber, e.episodeNumber, e.title
         FROM media_files f
         JOIN episodes e ON e.id = f.episodeId
         JOIN seasons se ON se.id = e.seasonId
         JOIN series s ON s.id = e.seriesId
        WHERE s.tmdbId IS NOT NULL ${scope}
        ORDER BY s.id, se.seasonNumber, e.episodeNumber`,
      rootIds?.length ? rootIds : [],
    );
    const suspects = rows.filter((row) => {
      const parsed = mediaPathParse(row.path);
      return parsed?.kind === 'episode' && parsed.episodeTitle && episodeTitleScore(parsed.episodeTitle, row.title) < 1;
    });
    let moved = 0;
    let checked = 0;
    for (const row of suspects) {
      this.jobs.throwIfCancelled();
      checked += 1;
      if (checked % 25 === 1) this.jobs.emit('matching', checked, suspects.length, `Checking episode titles · ${path.basename(row.path)}`);
      const parsed = mediaPathParse(row.path);
      if (parsed?.kind !== 'episode' || !parsed.episodeTitle) continue;
      const target = await this.episodeNumberResolve(row.tmdbId, row.seasonNumber, row.episodeNumber, parsed.episodeTitle);
      if (target === row.episodeNumber) continue;
      const file = await this.files.findOne({ where: { id: row.id } });
      if (!file) continue;
      try {
        await this.episodeLink(file, row.tmdbId, row.seasonNumber, target);
        moved += 1;
        this.logger.log(`Episode by title: ${path.basename(row.path)} -> S${row.seasonNumber}E${target} (was E${row.episodeNumber} "${row.title}")`);
      } catch (err) {
        if (isJobCancelled(err)) throw err;
        this.logger.warn(`Episode recheck skip ${row.path}: ${err instanceof Error ? err.message : err}`);
      }
    }
    if (suspects.length) this.logger.log(`Episode titles: checked ${suspects.length} file(s), moved ${moved}`);
    return moved;
  }

  /** The library movie for this TMDB id, created (artwork included) when no scan has added it yet. */
  movieByTmdb(tmdbId: number): Promise<Movie> {
    return this.once(`movie:${tmdbId}`, () => this.movieEnsure(tmdbId));
  }

  /** The library show for this TMDB id, created (artwork included) when no scan has added it yet. */
  seriesByTmdb(tmdbId: number): Promise<Series> {
    return this.once(`series:${tmdbId}`, () => this.seriesEnsure(tmdbId));
  }

  async movieLink(file: MediaFile, tmdbId: number): Promise<Movie> {
    const movie = await this.once(`movie:${tmdbId}`, () => this.movieEnsure(tmdbId));
    file.movieId = movie.id;
    file.episodeId = null;
    file.trackId = null;
    await this.files.save(file);
    return movie;
  }

  async episodeLink(file: MediaFile, tmdbSeriesId: number, seasonAsNamed: number, episodeNumber: number): Promise<Episode> {
    // Episode 0 is never a real episode: it's what an empty S / E field turns into.
    if (!Number.isInteger(seasonAsNamed) || seasonAsNamed < 0 || !Number.isInteger(episodeNumber) || episodeNumber < 1) {
      throw new Error(`Invalid season / episode S${seasonAsNamed}E${episodeNumber}`);
    }
    const seasonNumber = await this.tmdbSeasonNumber(tmdbSeriesId, seasonAsNamed);
    const series = await this.once(`series:${tmdbSeriesId}`, () => this.seriesEnsure(tmdbSeriesId));
    const season = await this.once(`season:${series.id}:${seasonNumber}`, () => this.seasonEnsure(series, tmdbSeriesId, seasonNumber));
    // Used as the episode's name when TMDB doesn't list it (e.g. shorts after TMDB's last season).
    const parsed = mediaPathParse(file.path);
    const titleHint = parsed?.kind === 'episode' && parsed.episode === episodeNumber ? parsed.episodeTitle : undefined;
    const episode = await this.once(
      `episode:${season.id}:${episodeNumber}`,
      () => this.episodeEnsure(series, season, tmdbSeriesId, seasonNumber, episodeNumber, titleHint),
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
    movie.backdropPath = await this.tmdb.backdropDownload(detail.backdropPath, `movies/${movie.id}/backdrop.jpg`) || movie.backdropPath;
    await this.tmdb.castImagesDownload(detail.raw);
    movie.metadataRefreshedAt = new Date();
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
    series.backdropPath = await this.tmdb.backdropDownload(detail.backdropPath, `series/${series.id}/backdrop.jpg`) || series.backdropPath;
    await this.tmdb.castImagesDownload(detail.raw);
    series.metadataRefreshedAt = new Date();
    await this.series.save(series);
    await this.seriesImagesBackfill(series);
    return series;
  }

  /**
   * The scheduled refresh (Refresh metadata): newer TMDB data without undoing anything chosen by
   * hand. Title and year stay as they are (they may have been edited), the overview is only
   * filled when empty, artwork is only downloaded when missing (a picked or uploaded poster lives
   * at the same path), and the cached IMDb / Rotten Tomatoes scores are kept.
   */
  async movieRefreshQuiet(movie: Movie): Promise<void> {
    if (!movie.tmdbId) return;
    const detail = await this.tmdb.movieGet(movie.tmdbId);
    movie.providerJson = providerJsonKeepScores(movie.providerJson, detail.raw);
    if (!movie.overview && detail.overview) movie.overview = detail.overview;
    if (artworkMissing(movie.posterPath)) {
      movie.posterPath = await this.tmdb.imageDownload(detail.posterPath, `movies/${movie.id}/poster.jpg`) || movie.posterPath;
    }
    if (artworkMissing(movie.backdropPath)) {
      movie.backdropPath = await this.tmdb.backdropDownload(detail.backdropPath, `movies/${movie.id}/backdrop.jpg`) || movie.backdropPath;
    }
    await this.tmdb.castImagesDownload(detail.raw);
    movie.metadataRefreshedAt = new Date();
    await this.movies.save(movie);
  }

  /** As movieRefreshQuiet, then episode details TMDB has added since the scan (returns how many episodes changed). */
  async seriesRefreshQuiet(series: Series): Promise<number> {
    if (!series.tmdbId) return 0;
    const detail = await this.tmdb.seriesGet(series.tmdbId);
    series.providerJson = providerJsonKeepScores(series.providerJson, detail.raw);
    if (!series.overview && detail.overview) series.overview = detail.overview;
    if (artworkMissing(series.posterPath)) {
      series.posterPath = await this.tmdb.imageDownload(detail.posterPath, `series/${series.id}/poster.jpg`) || series.posterPath;
    }
    if (artworkMissing(series.backdropPath)) {
      series.backdropPath = await this.tmdb.backdropDownload(detail.backdropPath, `series/${series.id}/backdrop.jpg`) || series.backdropPath;
    }
    await this.tmdb.castImagesDownload(detail.raw);
    series.metadataRefreshedAt = new Date();
    await this.series.save(series);
    const filled = await this.seriesEpisodesFill(series);
    await this.seriesImagesBackfill(series);
    return filled;
  }

  /**
   * Episodes scanned before TMDB had them in full (typical on air day): no TMDB entry yet, a
   * placeholder name ("Episode 5"), or no overview / air date. Only those gaps are filled; names
   * TMDB already gave, or edits, stay.
   */
  private async seriesEpisodesFill(series: Series): Promise<number> {
    if (!series.tmdbId) return 0;
    const seasons = await this.seasons.find({ where: { seriesId: series.id }, relations: ['episodes'] });
    let filled = 0;
    for (const season of seasons) {
      const gaps = (season.episodes || []).filter((episode) => (
        !episode.tmdbId || PLACEHOLDER_TITLE.test(episode.title) || !episode.overview || !episode.airDate
      ));
      if (!gaps.length) continue;
      // Straight from TMDB: seasonLists caches for the whole process, and this wants today's list.
      const detail = await this.tmdb.seasonGet(series.tmdbId, season.seasonNumber);
      if (!detail) continue;
      const byNumber = new Map(detail.episodes.map((row) => [row.episodeNumber, row]));
      for (const episode of gaps) {
        const row = byNumber.get(episode.episodeNumber);
        if (!row) continue;
        const patch: Partial<Episode> = {};
        if (!episode.tmdbId && row.id) patch.tmdbId = row.id;
        const realTitle = row.title && !PLACEHOLDER_TITLE.test(row.title) ? row.title : null;
        if (realTitle && realTitle !== episode.title && (!episode.tmdbId || PLACEHOLDER_TITLE.test(episode.title))) patch.title = realTitle;
        if (!episode.overview && row.overview) patch.overview = row.overview;
        if (!episode.airDate && row.airDate) patch.airDate = row.airDate;
        if (!Object.keys(patch).length) continue;
        await this.episodes.update({ id: episode.id }, patch);
        filled += 1;
      }
    }
    return filled;
  }

  /**
   * After a show is pointed at a different TMDB entry (Fix match): re-reads every season it has
   * from the new entry and rewrites season / episode names, overviews, air dates and artwork in
   * place, keeping their ids (so watch history and intro / credits markers stay). Episodes the
   * new entry doesn't have keep their numbers with a placeholder name and no still.
   */
  async seriesEpisodesRefresh(series: Series): Promise<void> {
    if (!series.tmdbId) return;
    const seasons = await this.seasons.find({ where: { seriesId: series.id }, relations: ['episodes'] });
    for (const season of seasons) {
      const detail = await this.tmdb.seasonGet(series.tmdbId, season.seasonNumber);
      await this.seasons.update({ id: season.id }, {
        tmdbId: detail?.id || null,
        title: detail?.name || `Season ${season.seasonNumber}`,
        posterPath: detail?.posterPath
          ? await this.tmdb.imageDownload(detail.posterPath, `seasons/${season.id}/poster.jpg`)
          : null,
        posterCheckedAt: detail && !detail.posterPath ? new Date() : null,
      });
      const byNumber = new Map((detail?.episodes || []).map((row) => [row.episodeNumber, row]));
      await mapPool(season.episodes || [], IMAGE_BACKFILL_CONCURRENCY, async (episode) => {
        const ep = byNumber.get(episode.episodeNumber);
        await this.episodes.update({ id: episode.id }, {
          tmdbId: ep?.id || null,
          title: ep?.title || `Episode ${episode.episodeNumber}`,
          overview: ep?.overview || null,
          airDate: ep?.airDate || null,
          stillPath: ep?.stillPath ? await this.tmdb.imageDownload(ep.stillPath, `episodes/${episode.id}/still.jpg`) : null,
          stillCheckedAt: detail && !ep?.stillPath ? new Date() : null,
          // A new TMDB entry: its still, or a fresh frame grab (Generate episode images).
          stillSource: null,
          stillFrameTriedAt: null,
        });
      });
    }
  }

  async musicIdentify(file: MediaFile) {
    if (file.damageError) return;
    const tags = await this.musicTagsRead(file);
    if (!tags) return;
    const { title, artistName, year, trackNumber, duration, picture, genre } = tags;
    // "Masters of the Universe CD1" is disc 1 of "Masters of the Universe", not its own album. The
    // disc in the album name wins over the disc tag (rips of each CD are often tagged "1/1"); a
    // "CD2" / "Disc 2" folder says which disc when neither does.
    const disc = discSplit(tags.albumTitle);
    const albumTitle = disc?.base || tags.albumTitle;
    const discNumber = disc?.disc ?? tags.discNumber ?? discFromFolder(file.path);

    let artist = await this.artists.findOne({ where: { name: artistName } });
    if (!artist) {
      artist = this.artists.create({ name: artistName });
      await this.artists.save(artist);
    }
    let album = await this.albums.findOne({ where: { artistId: artist.id, title: albumTitle } });
    if (!album) {
      album = this.albums.create({ artistId: artist.id, title: albumTitle, year });
      await this.albums.save(album);
    }
    if (picture && !album.coverPath) {
      const destRelative = `albums/${album.id}/cover.jpg`;
      const dest = path.join(dataDirEnsure(), 'images', destRelative);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, picture);
      album.coverPath = destRelative;
      album.coverLookupError = null;
      await this.albums.save(album);
    }
    // No embedded picture: MusicBrainz is asked once per album after all files are read
    // (albumCoversFetch), not once per track.
    let track = await this.tracks.findOne({ where: { albumId: album.id, title } });
    if (!track) {
      track = this.tracks.create({
        artistId: artist.id,
        albumId: album.id,
        title,
        trackNumber,
        discNumber,
        duration,
        genre,
      });
      await this.tracks.save(track);
    } else if (track.genre == null || isGameSoundtrackPath(file.path)) {
      track.genre = genre;
      await this.tracks.save(track);
    }
    if (track.coverPath == null) {
      // Songs can carry their own picture (singles, compilations): keep it when it isn't the album's.
      const art = await trackArtStore(picture, album.coverPath).catch(() => null);
      track.coverPath = art?.coverPath ?? '';
      track.coverColor = art?.coverColor || null;
      await this.tracks.save(track);
    }
    file.trackId = track.id;
    file.movieId = null;
    file.episodeId = null;
    file.damageKind = null;
    file.damageError = null;
    file.damagedAt = null;
    if (duration) file.duration = duration;
    await this.files.save(file);
  }

  async coverRetryStart(): Promise<boolean> {
    return this.jobs.run(() => this.coverRetryRun());
  }

  async coverRetryCount() {
    return this.coverRetryQuery().getCount();
  }

  private coverRetryQuery() {
    return this.albums.createQueryBuilder('album')
      .leftJoinAndSelect('album.artist', 'artist')
      .where('album.coverPath IS NULL')
      .andWhere(`(
        album.coverLookupError IS NULL
        OR album.coverLookupError LIKE :busy
        OR album.coverLookupError LIKE :rate
        OR album.coverLookupError LIKE :server
        OR album.coverLookupError LIKE :net
        OR album.coverLookupError = :old404
      )`, {
        busy: '%503%',
        rate: '%429%',
        server: '%500%',
        net: '%fetch failed%',
        old404: 'No cover on Cover Art Archive',
      });
  }

  private async coverRetryRun() {
    const unique = await this.coverRetryQuery().getMany();
    if (!unique.length) {
      this.jobs.emit('done', 0, 0, 'No albums waiting on MusicBrainz');
      return;
    }
    let done = 0;
    let recovered = 0;
    for (const album of unique) {
      this.jobs.throwIfCancelled();
      done += 1;
      this.jobs.emit('covers', done, unique.length, `Cover ${album.title}`);
      const artistName = album.artist?.name || '';
      const before = album.coverPath;
      await this.albumCoverLookup(album, artistName);
      if (album.coverPath && album.coverPath !== before) recovered += 1;
    }
    this.jobs.emit('done', unique.length, unique.length, recovered
      ? `Fetched covers for ${recovered} album${recovered === 1 ? '' : 's'}`
      : `Tried ${unique.length} album${unique.length === 1 ? '' : 's'}, no new covers`);
  }

  /**
   * After a music match run: one MusicBrainz lookup per album of these files that still has no
   * cover and was never looked up. Albums whose lookup fails keep the error; the "Retry covers"
   * task (coverRetryRun) tries those again later.
   */
  private async albumCoversFetch(fileIds: string[]) {
    const albumIds = new Set<string>();
    for (let i = 0; i < fileIds.length; i += 400) {
      const chunk = fileIds.slice(i, i + 400);
      const rows: Array<{ albumId: string }> = await this.albums.query(`
        SELECT DISTINCT t.albumId FROM media_files f JOIN tracks t ON t.id = f.trackId
         WHERE f.id IN (${chunk.map(() => '?').join(', ')})`, chunk);
      rows.forEach((row) => albumIds.add(row.albumId));
    }
    if (!albumIds.size) return;
    const albums = (await this.albums.find({ where: { id: In([...albumIds]) }, relations: ['artist'] }))
      .filter((album) => !album.coverPath && album.coverLookupError == null);
    let done = 0;
    for (const album of albums) {
      this.jobs.throwIfCancelled();
      done += 1;
      this.jobs.emit('covers', done, albums.length, `Cover ${album.title}`);
      await this.albumCoverLookup(album, album.artist?.name || '');
    }
  }

  private async albumCoverLookup(album: Album, artistName: string) {
    try {
      const hits = await this.musicbrainz.searchRelease(artistName, album.title);
      const ordered = hits.filter((hit) => hit.id !== album.musicbrainzId);
      if (album.musicbrainzId) {
        const known = hits.find((hit) => hit.id === album.musicbrainzId);
        ordered.unshift(known || {
          id: album.musicbrainzId,
          title: album.title,
          artist: artistName,
          year: album.year,
          releaseGroupId: null,
        });
      }
      const found = await this.musicbrainz.coverDownloadBest(ordered, `albums/${album.id}/cover.jpg`);
      if (found) {
        album.coverPath = found.path;
        album.musicbrainzId = found.releaseId;
        album.coverLookupError = null;
      } else {
        if (!album.musicbrainzId && hits[0]) album.musicbrainzId = hits[0].id;
        album.coverLookupError = ordered.length ? 'No cover after trying releases' : 'No MusicBrainz release';
      }
      const chosen = hits.find((hit) => hit.id === album.musicbrainzId);
      if (chosen?.soundtrack !== undefined) album.mbSoundtrack = chosen.soundtrack;
      await this.albums.save(album);
      await albumKindsRefresh(this.albums, [album.id]);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(`MusicBrainz ${album.title}: ${message}`);
      album.coverLookupError = message;
      await this.albums.save(album);
    }
  }

  private applyAudioMeta(meta: IAudioMetadata, fallbackTitle: string, filePath: string, rootPath?: string | null) {
    const pic = meta.common.picture?.[0];
    const named = tagsFromFolder(
      meta.common.albumartist || meta.common.artist || '',
      meta.common.album || '',
      meta.common.year || null,
      filePath,
      rootPath,
    );
    return {
      title: meta.common.title || fallbackTitle,
      artistName: named.artistName,
      albumTitle: named.albumTitle,
      year: named.year,
      trackNumber: meta.common.track?.no || null,
      discNumber: meta.common.disk?.no || null,
      duration: meta.format.duration || null,
      genre: genreForTrack(meta.common.genre?.[0], filePath),
      picture: pic?.data ? Buffer.from(pic.data) : null,
    };
  }

  private tagsFromProbeRaw(raw: unknown, fallbackTitle: string, duration: number | null, filePath: string, rootPath?: string | null) {
    const format = raw && typeof raw === 'object' && 'format' in raw
      ? (raw as { format?: { tags?: Record<string, unknown>; duration?: string } }).format
      : undefined;
    const tags = format?.tags || {};
    const pick = (...keys: string[]) => {
      const found = Object.entries(tags).find(([name]) => keys.includes(name.toLowerCase()));
      const value = found?.[1];
      return typeof value === 'string' && value.trim() ? value.trim() : null;
    };
    const yearRaw = pick('date', 'year');
    const year = yearRaw ? Number(yearRaw.slice(0, 4)) : NaN;
    const trackRaw = pick('track');
    const discRaw = pick('disc');
    const probeDuration = format?.duration ? Number(format.duration) : duration;
    return {
      title: pick('title') || fallbackTitle,
      ...tagsFromFolder(
        pick('album_artist', 'albumartist', 'artist') || '',
        pick('album') || '',
        Number.isFinite(year) && year > 1900 ? year : null,
        filePath,
        rootPath,
      ),
      trackNumber: trackRaw ? Number(trackRaw.split('/')[0]) || null : null,
      discNumber: discRaw ? Number(discRaw.split('/')[0]) || null : null,
      duration: Number.isFinite(probeDuration) ? probeDuration : duration,
      genre: genreForTrack(pick('genre'), filePath),
      picture: null as Buffer | null,
    };
  }

  private async musicTagsRead(file: MediaFile) {
    const fallbackTitle = path.parse(file.path).name;
    try {
      // One read for tags and picture; only when that fails (a broken picture frame can fail the
      // whole parse) read again without the picture, so the tags still come through.
      let meta: IAudioMetadata;
      try {
        meta = await parseFile(file.path, { duration: false, skipCovers: false });
      } catch {
        meta = await parseFile(file.path, { duration: false, skipCovers: true });
      }
      const tags = this.applyAudioMeta(meta, fallbackTitle, file.path, file.libraryRoot?.path);
      return tags;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.warn(`tags failed ${file.path}: ${message}`);
      try {
        let raw: unknown = null;
        if (file.ffprobeJson) {
          try { raw = JSON.parse(file.ffprobeJson); } catch { raw = null; }
        }
        if (!raw) {
          const probe = await this.ffmpeg.probe(file.path);
          raw = probe.raw;
          file.ffprobeJson = JSON.stringify(probe.raw);
          file.duration = probe.duration;
          file.audioCodecs = JSON.stringify(probe.audioCodecs);
        }
        return this.tagsFromProbeRaw(raw, fallbackTitle, file.duration, file.path, file.libraryRoot?.path);
      } catch (probeErr) {
        const probeMessage = probeErr instanceof Error ? probeErr.message : String(probeErr);
        await this.fileMarkDamaged(file, 'format', message || probeMessage);
        return null;
      }
    }
  }

  private async fileMarkDamaged(file: MediaFile, kind: string, error: string) {
    file.damageKind = kind;
    file.damageError = error.replace(/\s+/g, ' ').trim().slice(0, 500);
    file.damagedAt = new Date();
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
        mbSoundtrack: hit.soundtrack ?? null,
      });
      await this.albums.save(album);
      const cover = await this.musicbrainz.coverDownloadBest([hit], `albums/${album.id}/cover.jpg`);
      album.coverPath = cover?.path || null;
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
    await albumKindsRefresh(this.albums, [album.id]);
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
      this.tmdb.backdropDownload(detail.backdropPath, `movies/${movie.id}/backdrop.jpg`),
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
      this.tmdb.backdropDownload(detail.backdropPath, `series/${series.id}/backdrop.jpg`),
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
    titleHint?: string,
  ): Promise<Episode> {
    const existing = await this.episodes.findOne({ where: { seasonId: season.id, episodeNumber } });
    if (existing?.stillPath) return existing;
    const epDetail = await this.tmdb.episodeGet(tmdbSeriesId, seasonNumber, episodeNumber);
    const episode = existing || this.episodes.create({
      seriesId: series.id,
      seasonId: season.id,
      episodeNumber,
      tmdbId: epDetail?.id || null,
      title: epDetail?.title || titleHint || `Episode ${episodeNumber}`,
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
        episode.stillSource = null;
        await this.episodes.save(episode);
      }
    }
    return episode;
  }

  /** Missing stills / season posters: one show, the shows in `rootIds`' folders, or all shows. */
  private async episodeStillsBackfill(seriesId?: string, rootIds?: string[]): Promise<void> {
    if (seriesId) {
      const series = await this.series.findOne({ where: { id: seriesId } });
      if (series) await this.seriesImagesBackfill(series);
      return;
    }
    const recheck = `datetime('now', '-${IMAGE_RECHECK_DAYS} days')`;
    const missingEpisodes = await this.episodes.createQueryBuilder('e')
      .select(['e.id', 'e.seriesId'])
      .where(`(e.stillPath IS NULL OR e.stillSource = 'frame') AND (e.stillCheckedAt IS NULL OR e.stillCheckedAt < ${recheck})`)
      .getMany();
    const missingSeasons = await this.seasons.createQueryBuilder('s')
      .select(['s.id', 's.seriesId'])
      .where(`s.posterPath IS NULL AND (s.posterCheckedAt IS NULL OR s.posterCheckedAt < ${recheck})`)
      .getMany();
    let ids = [...new Set([...missingEpisodes, ...missingSeasons].map((row) => row.seriesId))];
    if (rootIds?.length && ids.length) {
      const inFolders: Array<{ seriesId: string }> = await this.files.query(
        `SELECT DISTINCT e.seriesId FROM media_files f JOIN episodes e ON e.id = f.episodeId
          WHERE f.libraryRootId IN (${rootIds.map(() => '?').join(',')})`,
        rootIds,
      );
      const keep = new Set(inFolders.map((row) => row.seriesId));
      ids = ids.filter((id) => keep.has(id));
    }
    if (!ids.length) return;
    const rows = await this.series.find({ where: { id: In(ids) } });
    await mapPool(rows, 4, (row) => this.seriesImagesBackfill(row));
  }

  private async seriesImagesBackfill(series: Series): Promise<void> {
    if (!series.tmdbId) return;
    const seasons = await this.seasons.find({ where: { seriesId: series.id }, relations: ['episodes'] });
    for (const season of seasons) {
      // Frames grabbed from the video count as missing: TMDB's still replaces them once it has one.
      const missingEps = (season.episodes || []).filter((episode) => (
        (!episode.stillPath || episode.stillSource === 'frame') && !imageCheckedRecently(episode.stillCheckedAt)
      ));
      const wantPoster = !season.posterPath && !imageCheckedRecently(season.posterCheckedAt);
      if (!wantPoster && !missingEps.length) continue;
      const seasonDetail = await this.tmdb.seasonGet(series.tmdbId, season.seasonNumber);
      if (!seasonDetail) continue;
      if (wantPoster && !seasonDetail.posterPath) {
        await this.seasons.update({ id: season.id }, { posterCheckedAt: new Date() });
      }
      if (wantPoster && seasonDetail.posterPath) {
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
          await this.episodes.update({ id: episode.id }, { stillCheckedAt: new Date() });
          return;
        }
        const saved = await this.tmdb.imageDownload(epDetail.stillPath, `episodes/${episode.id}/still.jpg`);
        if (!saved) {
          this.logger.error(`Episode still download failed ${series.title} S${season.seasonNumber}E${episode.episodeNumber} ${epDetail.stillPath}`);
          return;
        }
        if (episode.stillSource === 'frame') {
          fs.rmSync(path.join(dataDirEnsure(), 'images', `episodes/${episode.id}/frame.jpg`), { force: true });
        }
        episode.stillPath = saved;
        episode.stillSource = null;
        await this.episodes.save(episode);
      });
    }
  }

  private async unmatchedFiles(opts: { kind?: MatchKind; fileIds?: string[]; rootIds?: string[] }): Promise<MediaFile[]> {
    const where: Record<string, unknown> = {
      movieId: IsNull(),
      episodeId: IsNull(),
      trackId: IsNull(),
      audioPartId: IsNull(),
      damageError: IsNull(),
    };
    if (opts.rootIds?.length) where.libraryRootId = In(opts.rootIds);
    // Audio libraries are indexed from their folders (AudioIndexService), never matched.
    const matchable = (file: MediaFile) => file.libraryRoot?.kind !== LibraryKind.AUDIO;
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
      if (!opts.kind) return chunks.filter(matchable);
      return chunks.filter((file) => matchable(file) && this.fileKind(file) === opts.kind);
    }
    const files = await this.files.find({
      where,
      relations: ['libraryRoot'],
      order: { path: 'ASC' },
    });
    if (!opts.kind) return files.filter(matchable);
    return files.filter((file) => matchable(file) && this.fileKind(file) === opts.kind);
  }

  private fileKind(file: MediaFile): MatchKind {
    const ext = path.extname(file.path).toLowerCase();
    if (file.libraryRoot?.kind === LibraryKind.MUSIC || AUDIO_EXTENSIONS.has(ext)) return 'music';
    const parsed = mediaPathParse(file.path);
    if (parsed?.kind === 'episode' || file.libraryRoot?.kind === LibraryKind.TV) return 'tv';
    return 'movie';
  }
}

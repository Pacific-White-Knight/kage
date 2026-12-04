import {
  BadRequestException, ConflictException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit, ServiceUnavailableException,
} from '@nestjs/common';
import { AccessService } from '../access/access.service';
import { IAccessScope, accessFilter, accessSees } from '../access/library-access';
import { InjectRepository } from '@nestjs/typeorm';
import { spawn } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import sharp from 'sharp';
import { In, IsNull, Not, Repository } from 'typeorm';
import { appConfigResolved, appConfigWrite, secretMask, tmdbKeySourceGet } from '../config/app-config';
import { dataDirEnsure } from '../config/data-dir';
import { AUDIO_EXTENSIONS, ItemKind, LibraryKind } from '../common/enums';
import { openCommand, trashName } from '../platform/os';
import { trashSend } from '../platform/trash';
import {
  Album, Artist, Episode, LibraryAccess, LibraryRoot, LibraryRootUser, MediaFile, MediaSegment, Movie, PlaybackState, Season, SegmentAnalysis, Series, TmdbCollection, Track,
} from '../entities';
import { FfmpegService } from '../ffmpeg/ffmpeg.service';
import { ITmdbEpisodeCredits, ITmdbPerson, ITmdbTitleCard, TmdbService } from '../metadata/tmdb.service';
import { TtlCache } from '../common/ttl-cache';
import { MusicBrainzService } from '../metadata/musicbrainz.service';
import { RatingsService, RatingsUnavailableError } from '../metadata/ratings.service';
import { imageCacheWriteBuffer, imageCacheWriteUrl } from '../metadata/image-cache';
import { isGenericFile, mediaPathParse, searchTitleFromQuery, showContextFromAncestors, titleScore, yearFrom } from '../metadata/filename-parser';
import { MatchKind, MatchService } from '../scan/match.service';
import { TitleSweepService } from '../scan/title-sweep.service';
import { AudioIndexService } from '../audio/audio-index.service';
import { autostartStatus, productionMode } from '../platform/autostart';
import { airingFieldsJson, airingFieldsParse, airingLabel, airingPick, localDateIso } from './airing';
import { IMovieIndexRow, MIN_PROGRESS_SECONDS, MovieBrowseQuery, moviesBrowseRun, qualityFromSize } from './movie-browse';
import {
  collectionOrder, ICollectionPart, IRelatedFields, IRelatedItem, relatedFieldsFromRaw, relatedFieldsJson, relatedFieldsParse, relatedRank,
} from './related';
import { IProviderPerson, providerListFields, providerListFieldsFromRaw } from './provider-fields';
import { actingCreditsOnly, alsoKnownAsPick, creditsByDate, musicCrewNames, titleCrewLinks, IPersonRole, personCreditsGroup, personLocalCredit } from './person-credits';
import {
  IPersonCredit, ISearchQuickResult, likePattern, peopleGroup, rankGroup, runtimeText, searchNeedle,
} from './global-search';
import { MOVIE_LIST_FIELDS_VERSION } from '../entities/movie.entity';
import { SERIES_LIST_FIELDS_VERSION } from '../entities/series.entity';
import { folderPickNative } from '../platform/folder-picker';
import { imagePathResolve } from './image-path';
import { IMusicAlbumRow, IMusicAlbumsQuery, musicAlbumsSql, sqliteDate } from './music-browse';
import { MusicService } from '../music/music.service';
import { AlbumKind, albumKindInfer, albumKindsRefresh, isAlbumKind } from '../music/album-kind';
import {
  ISoundtrackCandidate, soundtrackDiscGroups, soundtrackFit, soundtrackMoviesFor, yearGap,
} from '../music/soundtrack-link';
import { IOnlineSoundtrackResult, SoundtrackLookupService } from '../music/soundtrack-lookup.service';

/** One show in the list index (SQL row). */
interface ISeriesIndexRow {
  id: string;
  title: string;
  year: number | null;
  posterPath: string | null;
  backdropPath: string | null;
  createdAt: string | null;
  listGenres: string | null;
  listRuntime: number | null;
  listRating: string | null;
  listScore: number | null;
  seasonCount: number;
  episodeCount: number;
  unwatchedCount: number;
}

/** Person, TMDB-only movie and episode pages keep TMDB's answer this long (it changes rarely). */
const TMDB_CACHE_MS = 12 * 3600_000;
const TMDB_CACHE_MAX = 200;
/** How long an incomplete ratings lookup (e.g. no IMDb rating found) is trusted before retrying. */
const RATINGS_RECHECK_MS = 30 * 24 * 3600_000;
/** Ratings backfill: first run after startup, then daily; one title per step (2-3 web requests). */
const RATINGS_BACKFILL_START_MS = 2 * 60_000;
const RATINGS_BACKFILL_EVERY_MS = 24 * 3600_000;
const RATINGS_BACKFILL_STEP_MS = 1500;
const RATINGS_BACKFILL_RETRY_MS = 3600_000;
/** Full-size backdrop upgrade (see backdropsUpgrade): once, a minute after startup, a few at a time. */
const BACKDROPS_UPGRADE_START_MS = 60_000;
const BACKDROPS_UPGRADE_BATCH = 4;
/** Width TMDB's w780 backdrops were saved at before backdrops were downloaded at full size. */
const BACKDROP_OLD_WIDTH = 780;
const BACKDROPS_UPGRADE_DONE = 'backdrops-original.done';
/** Recommendations + keywords for titles matched before they were fetched: one TMDB call each. */
const RELATED_BACKFILL_START_MS = 3 * 60_000;
const RELATED_BACKFILL_EVERY_MS = 24 * 3600_000;
const RELATED_BACKFILL_STEP_MS = 250;
const RELATED_BACKFILL_RETRY_MS = 3600_000;
/** TMDB's list of a collection's films is asked again after this long (a week while one is unreleased). */
const COLLECTION_FRESH_MS = 30 * 24 * 3600_000;
const COLLECTION_UPCOMING_FRESH_MS = 7 * 24 * 3600_000;
const SIMILAR_LIMIT = 12;
/** TMDB pages' "More like this" (TMDB sends 20; the library's titles are left out). */
const TMDB_MORE_LIKE_LIMIT = 16;

/** A card in a TMDB page's "More like this": opens that title's TMDB page. */
export interface ITmdbMoreLike {
  tmdbId: number;
  title: string;
  year: number | null;
  posterUrl: string | null;
}

/** Which table a related-titles lookup reads. */
type RelatedKind = 'movie' | 'tv';

/** "24000/1001" → 23.976 (ffprobe frame rates are fractions; 0/0 when unknown). */
const frameRateOf = (raw: unknown) => {
  const [num, den] = String(raw || '').split('/').map(Number);
  return num > 0 && den > 0 ? Math.round((num / den) * 1000) / 1000 : null;
};

const numberOr = (raw: unknown) => {
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : null;
};

/** One file for the "File info" dialog: where it is, and its container and streams. */
const fileInfoOf = (file: MediaFile) => {
  let probe: { format?: Record<string, any>; streams?: Array<Record<string, any>> } = {};
  try { probe = file.ffprobeJson ? JSON.parse(file.ffprobeJson) : {}; } catch { probe = {}; }
  const streams = probe.streams || [];
  const format = probe.format || {};
  const tag = (stream: Record<string, any>, key: string) => (stream.tags?.[key] ?? stream.tags?.[key.toUpperCase()] ?? null) as string | null;
  const flag = (stream: Record<string, any>, key: string) => Boolean(stream.disposition?.[key]);
  const video = streams.filter((stream) => stream.codec_type === 'video' && !flag(stream, 'attached_pic'));
  let onDisk: { size: number; modifiedAt: string } | null = null;
  try {
    const stat = fs.statSync(file.path);
    onDisk = { size: stat.size, modifiedAt: stat.mtime.toISOString() };
  } catch {
    onDisk = null;
  }
  return {
    id: file.id,
    path: file.path,
    folder: path.dirname(file.path),
    basename: path.basename(file.path),
    library: file.libraryRoot ? { path: file.libraryRoot.path, kind: file.libraryRoot.kind } : null,
    size: Number(file.size),
    /** Null when the file isn't there any more (drive offline, moved, deleted outside the app). */
    onDisk,
    modifiedAt: Number.isFinite(Number(file.mtime)) ? new Date(Number(file.mtime)).toISOString() : null,
    addedAt: file.createdAt ? new Date(file.createdAt).toISOString() : null,
    duration: file.duration,
    container: (format.format_long_name || format.format_name || null) as string | null,
    bitrate: numberOr(format.bit_rate),
    hdrKind: file.hdrKind,
    video: video.map((stream) => ({
      codec: (stream.codec_name || null) as string | null,
      profile: (stream.profile || null) as string | null,
      width: numberOr(stream.width),
      height: numberOr(stream.height),
      frameRate: frameRateOf(stream.avg_frame_rate) ?? frameRateOf(stream.r_frame_rate),
      bitDepth: numberOr(stream.bits_per_raw_sample),
      pixelFormat: (stream.pix_fmt || null) as string | null,
      bitrate: numberOr(stream.bit_rate),
    })),
    audio: streams.filter((stream) => stream.codec_type === 'audio').map((stream) => ({
      codec: (stream.codec_name || null) as string | null,
      profile: (stream.profile || null) as string | null,
      channels: numberOr(stream.channels),
      channelLayout: (stream.channel_layout || null) as string | null,
      language: tag(stream, 'language'),
      title: tag(stream, 'title'),
      bitrate: numberOr(stream.bit_rate),
      isDefault: flag(stream, 'default'),
    })),
    subtitles: streams.filter((stream) => stream.codec_type === 'subtitle').map((stream) => ({
      codec: (stream.codec_name || null) as string | null,
      language: tag(stream, 'language'),
      title: tag(stream, 'title'),
      isDefault: flag(stream, 'default'),
      forced: flag(stream, 'forced'),
    })),
    damage: file.damageError || null,
  };
};

/** Sidecars deleted with a video when its folder isn't deleted whole: subtitles, metadata, artwork. */
const SIDECAR_EXT = new Set(['.srt', '.ass', '.ssa', '.sub', '.idx', '.vtt', '.sup', '.nfo', '.txt', '.jpg', '.jpeg', '.png', '.webp', '.tbn']);

/** `Movie.mkv` → `Movie.srt`, `Movie.en.forced.srt`, `Movie.nfo`, `Movie-poster.jpg` next to it. */
const sidecarsOf = (videoPath: string) => {
  const dir = path.dirname(videoPath);
  const stem = path.basename(videoPath, path.extname(videoPath)).toLowerCase();
  let names: string[] = [];
  try { names = fs.readdirSync(dir); } catch { return []; }
  return names
    .filter((name) => {
      const lower = name.toLowerCase();
      return (lower.startsWith(`${stem}.`) || lower.startsWith(`${stem}-`)) && SIDECAR_EXT.has(path.extname(lower));
    })
    .map((name) => path.join(dir, name))
    .filter((full) => { try { return fs.statSync(full).isFile(); } catch { return false; } });
};

const FOLDER_EXTRA_EXT = new Set([...SIDECAR_EXT].filter((ext) => ext !== '.txt'));

/** Files listed per folder in the delete dialog; the rest only counted. */
const FOLDER_LIST_MAX = 300;

/** What a file in a folder about to be deleted is: the movie's video, a known extra, or something else. */
export type FolderFileRole = 'video' | 'extra' | 'other';

/**
 * Everything under a folder the delete would take, for the confirm dialog: each file (path
 * relative to the folder) with its size and role, so files that aren't the movie's stand out.
 */
const folderContents = (dir: string, videoPaths: Set<string>) => {
  let bytes = 0;
  let files = 0;
  let others = 0;
  const list: Array<{ name: string; bytes: number; role: FolderFileRole }> = [];
  const walk = (at: string) => {
    let entries: fs.Dirent[] = [];
    try { entries = fs.readdirSync(at, { withFileTypes: true }); } catch { return; }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(at, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (!entry.isFile()) continue;
      let size = 0;
      try { size = fs.statSync(full).size; } catch { /* gone meanwhile */ }
      const role: FolderFileRole = videoPaths.has(full.toLowerCase())
        ? 'video'
        // Subtitles, .nfo, artwork. Not .txt here: a loose text file in the folder may be someone's notes.
        : FOLDER_EXTRA_EXT.has(path.extname(entry.name).toLowerCase()) ? 'extra' : 'other';
      files += 1;
      bytes += size;
      if (role === 'other') others += 1;
      if (list.length < FOLDER_LIST_MAX) list.push({ name: path.relative(dir, full), bytes: size, role });
    }
  };
  walk(dir);
  return { bytes, files, others, list };
};

export interface IMovieDeleteItem {
  path: string;
  /** A folder (the movie's own, deleted whole) or one file. */
  kind: 'folder' | 'file';
  bytes: number;
  fileCount: number;
  /** Library files that go with it (none for a sidecar). */
  fileIds: string[];
  /** Folders: the files inside (the first FOLDER_LIST_MAX), and how many aren't the movie's. */
  contents?: Array<{ name: string; bytes: number; role: FolderFileRole }>;
  otherCount?: number;
}

@Injectable()
export class LibraryService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LibraryService.name);
  private listBackfill: Promise<void> | null = null;
  /** Ratings lookups running in the background, by `kind:id` (page visits + backfill share it). */
  private readonly ratingsInflight = new Map<string, Promise<boolean>>();
  private ratingsTimer: ReturnType<typeof setTimeout> | null = null;
  private ratingsBackfillRunning = false;
  /** Recommendations / keywords lookups running, by `kind:id` (page visits + backfill share it). */
  private readonly relatedInflight = new Map<string, Promise<void>>();
  private relatedTimer: ReturnType<typeof setTimeout> | null = null;
  private relatedBackfillRunning = false;
  private backdropsTimer: ReturnType<typeof setTimeout> | null = null;
  private destroyed = false;

  constructor(
    @InjectRepository(LibraryRoot) private readonly roots: Repository<LibraryRoot>,
    @InjectRepository(LibraryRootUser) private readonly rootUsers: Repository<LibraryRootUser>,
    @InjectRepository(MediaFile) private readonly files: Repository<MediaFile>,
    @InjectRepository(Movie) private readonly movies: Repository<Movie>,
    @InjectRepository(Series) private readonly series: Repository<Series>,
    @InjectRepository(Season) private readonly seasons: Repository<Season>,
    @InjectRepository(Episode) private readonly episodes: Repository<Episode>,
    @InjectRepository(Artist) private readonly artists: Repository<Artist>,
    @InjectRepository(Album) private readonly albums: Repository<Album>,
    @InjectRepository(Track) private readonly tracks: Repository<Track>,
    @InjectRepository(PlaybackState) private readonly states: Repository<PlaybackState>,
    @InjectRepository(TmdbCollection) private readonly collections: Repository<TmdbCollection>,
    private readonly match: MatchService,
    private readonly tmdb: TmdbService,
    private readonly musicbrainz: MusicBrainzService,
    private readonly ratings: RatingsService,
    private readonly ffmpeg: FfmpegService,
    private readonly music: MusicService,
    private readonly sweep: TitleSweepService,
    private readonly audioIndex: AudioIndexService,
    private readonly access: AccessService,
    private readonly soundtrackLookup: SoundtrackLookupService,
  ) {}

  async serverInfo(scope: IAccessScope) {
    const config = appConfigResolved();
    const ffmpeg = await this.ffmpeg.statusGet();
    const dataDir = dataDirEnsure();
    // A library hidden from this member isn't listed (its folder name alone would say too much).
    const visibleRoots = (await this.roots.find({ order: { createdAt: 'ASC' } }))
      .filter((root) => !scope.roots.has(root.id) && root.kind !== LibraryKind.RECORDINGS);
    const libraries = visibleRoots.map((root) => ({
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
      ffmpegSource: ffmpeg.source,
      ffmpegFull: ffmpeg.full,
      ffmpegInstall: ffmpeg.install,
      chromaprint: ffmpeg.chromaprint,
      blackframe: ffmpeg.blackframe,
      tonemap: ffmpeg.tonemap,
      dataDir,
      dataDirWritable,
      autostart: await autostartStatus(),
      libraries,
      addresses: this.lanAddresses(),
    };
  }

  ffmpegInstall() {
    return this.ffmpeg.installStart();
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
    if (patch.ffmpegPath !== undefined || patch.ffprobePath !== undefined) this.ffmpeg.reset();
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
    const rows = (await this.roots.find({ order: { createdAt: 'ASC' } })).filter((root) => root.kind !== LibraryKind.RECORDINGS);
    const files = await this.files.find({
      select: ['id', 'libraryRootId', 'movieId', 'episodeId', 'trackId', 'audioPartId', 'damageError', 'updatedAt'],
    });
    const audioCollections: Array<{ libraryRootId: string; n: number }> = await this.files.query(
      'SELECT libraryRootId, COUNT(*) AS n FROM audio_collections GROUP BY libraryRootId',
    );
    const collectionCounts = new Map(audioCollections.map((row) => [row.libraryRootId, Number(row.n)]));
    const shares = await this.rootUsers.find();
    return rows.map((root) => {
      const mine = files.filter((file) => file.libraryRootId === root.id);
      const unmatchedCount = mine.filter((file) => !file.movieId && !file.episodeId && !file.trackId && !file.audioPartId && !file.damageError).length;
      const damagedCount = mine.filter((file) => file.damageError).length;
      const matched = new Set(mine.map((file) => file.movieId || file.episodeId || file.trackId || file.audioPartId).filter(Boolean));
      const last = mine.reduce((acc, file) => {
        const stamp = new Date(file.updatedAt).getTime();
        return Number.isFinite(stamp) ? Math.max(acc, stamp) : acc;
      }, 0);
      return {
        id: root.id,
        path: root.path,
        kind: root.kind,
        lookupCovers: Boolean(root.lookupCovers),
        access: root.access === 'restricted' ? 'restricted' as const : 'all' as const,
        userIds: shares.filter((row) => row.libraryRootId === root.id).map((row) => row.userId),
        // Audio: collections (books / shows), not parts.
        itemCount: root.kind === LibraryKind.AUDIO ? collectionCounts.get(root.id) || 0 : matched.size || mine.length,
        fileCount: mine.length,
        unmatchedCount,
        damagedCount,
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

  /**
   * `access`: 'restricted' shows the library only to admins and `userIds` (set before the first
   * scan, so its content is never visible to anyone else).
   */
  async rootAdd(folderPath: string, kind: LibraryKind, lookupCovers = false, share?: { access?: LibraryAccess; userIds?: string[] }) {
    if (!folderPath) throw new BadRequestException('Path is required');
    if (!Object.values(LibraryKind).includes(kind) || kind === LibraryKind.RECORDINGS) throw new BadRequestException('Not a library type');
    if (!fs.existsSync(folderPath) || !fs.statSync(folderPath).isDirectory()) {
      throw new BadRequestException('That folder does not exist on the server');
    }
    const root = this.roots.create({
      path: folderPath,
      kind,
      lookupCovers: kind === LibraryKind.AUDIO && lookupCovers,
      access: share?.access === 'restricted' ? 'restricted' : 'all',
    });
    const saved = await this.roots.save(root);
    if (share?.userIds) await this.rootSharesSet(saved.id, share.userIds);
    this.access.invalidate();
    return saved;
  }

  /**
   * Audio libraries: switch Open Library cover lookups on or off (applies on the next scan).
   * Any library: who sees it (`access`, and the members a restricted one is shared with).
   */
  async rootUpdate(id: string, body: { lookupCovers?: boolean; access?: LibraryAccess; userIds?: string[] }) {
    const root = await this.roots.findOne({ where: { id } });
    if (!root || root.kind === LibraryKind.RECORDINGS) throw new NotFoundException('Library folder not found');
    if (typeof body.lookupCovers === 'boolean') root.lookupCovers = root.kind === LibraryKind.AUDIO && body.lookupCovers;
    if (body.access === 'all' || body.access === 'restricted') root.access = body.access;
    await this.roots.save(root);
    if (Array.isArray(body.userIds)) await this.rootSharesSet(root.id, body.userIds);
    this.access.invalidate();
    return { ok: true };
  }

  /** Replaces the members a library is shared with (ids that aren't users are ignored). */
  private async rootSharesSet(rootId: string, userIds: string[]) {
    const wanted = [...new Set(userIds.filter((id) => typeof id === 'string' && id))];
    const known: Array<{ id: string }> = wanted.length
      ? await this.rootUsers.query(`SELECT id FROM users WHERE id IN (${wanted.map(() => '?').join(',')})`, wanted)
      : [];
    await this.rootUsers.delete({ libraryRootId: rootId });
    if (known.length) await this.rootUsers.save(known.map((row) => ({ libraryRootId: rootId, userId: row.id })));
  }

  async rootRemove(id: string) {
    const root = await this.roots.findOne({ where: { id } });
    if (root?.kind === LibraryKind.RECORDINGS) throw new NotFoundException('Library folder not found');
    const files = await this.files.find({ where: { libraryRootId: id } });
    await this.fileExtrasClear(files.map((file) => file.id));
    await this.files.delete({ libraryRootId: id });
    await this.rootUsers.delete({ libraryRootId: id });
    await this.roots.delete({ id });
    this.access.invalidate();
    await this.emptyTitlesSweep();
    await this.audioIndex.orphansRemove();
    return { ok: true };
  }

  /**
   * Shows in the library with an episode that aired in the last 90 days and has no file yet.
   * Dates come from listAiring, filled from the TMDB detail the show was last matched or refreshed with.
   */
  private async newThisWeek(scope: IAccessScope) {
    await this.listBackfill;
    const shows: Array<{ id: string; title: string; posterPath: string | null; backdropPath: string | null; listAiring: string | null }> = await this.series.query(
      'SELECT id, title, posterPath, backdropPath, listAiring FROM series WHERE listAiring IS NOT NULL',
    );
    const visible = accessFilter(scope, 'series', shows, (row) => row.id);
    if (!visible.length) return [];
    const files: Array<{ seriesId: string; seasonNumber: number; episodeNumber: number; libraryRootId: string }> = await this.series.query(
      `SELECT e.seriesId AS seriesId, se.seasonNumber AS seasonNumber, e.episodeNumber AS episodeNumber, f.libraryRootId AS libraryRootId
         FROM episodes e
         JOIN seasons se ON se.id = e.seasonId
         JOIN media_files f ON f.episodeId = e.id`,
    );
    const owned = new Set<string>();
    for (const file of files) {
      if (!scope.all && scope.roots.has(String(file.libraryRootId))) continue;
      owned.add(`${file.seriesId}:${Number(file.seasonNumber)}:${Number(file.episodeNumber)}`);
    }
    const today = localDateIso();
    const cards: Array<{
      seriesId: string;
      seriesTitle: string;
      posterUrl: string | null;
      backdropUrl: string | null;
      seasonNumber: number;
      episodeNumber: number;
      episodeTitle: string;
      airDate: string;
      label: string;
    }> = [];
    for (const show of visible) {
      const pick = airingPick(airingFieldsParse(show.listAiring), today, (season, episode) => owned.has(`${show.id}:${season}:${episode}`));
      if (!pick) continue;
      cards.push({
        seriesId: show.id,
        seriesTitle: show.title,
        posterUrl: this.imageUrl(show.posterPath),
        backdropUrl: this.imageUrl(show.backdropPath),
        seasonNumber: pick.season,
        episodeNumber: pick.episode,
        episodeTitle: pick.title,
        airDate: pick.airDate,
        label: airingLabel(pick.airDate, today),
      });
    }
    cards.sort((a, b) => b.airDate.localeCompare(a.airDate) || a.seriesTitle.localeCompare(b.seriesTitle));
    return cards.slice(0, 40);
  }

  async home(userId: string, scope: IAccessScope) {
    const continueWatching = await this.continueWatching(userId, scope);
    const movies = await this.recentMovieCards(userId, 40, scope);
    // A member with hidden libraries: the newest 40 they can see, not the newest 40 minus hidden ones.
    const albums = accessFilter(
      scope, 'albums',
      await this.albums.find({ relations: ['artist'], order: { createdAt: 'DESC' }, take: scope.all ? 40 : undefined }),
      (album) => album.id,
    ).slice(0, 40);
    const albumCounts = await this.albumTrackCounts(albums.map((album) => album.id), scope);
    // Newest shows from the lean list index (not full rows: each carries ~270 KB of TMDB JSON).
    const recentSeries = [...await this.seriesIndex(userId, scope)]
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')))
      .slice(0, 40);
    return {
      continueWatching,
      newThisWeek: await this.newThisWeek(scope),
      recentlyAdded: {
        movies,
        series: recentSeries.map((row) => this.seriesListCard(row)),
        albums: albums.map((album) => this.albumCard(album, albumCounts.get(album.id) || 0)),
      },
    };
  }

  onModuleDestroy() {
    this.destroyed = true;
    if (this.ratingsTimer) clearTimeout(this.ratingsTimer);
    if (this.relatedTimer) clearTimeout(this.relatedTimer);
    if (this.backdropsTimer) clearTimeout(this.backdropsTimer);
  }

  onModuleInit() {
    this.ratingsTimer = setTimeout(() => void this.ratingsBackfill(), RATINGS_BACKFILL_START_MS);
    this.relatedTimer = setTimeout(() => void this.relatedBackfill(), RELATED_BACKFILL_START_MS);
    this.backdropsTimer = setTimeout(() => void this.backdropsUpgrade(), BACKDROPS_UPGRADE_START_MS);
    this.listBackfill = Promise.all([
      this.movieListFieldsBackfill().catch((err) => {
        this.logger.warn(`Movie list-field backfill failed: ${err instanceof Error ? err.message : err}`);
      }),
      this.seriesListFieldsBackfill().catch((err) => {
        this.logger.warn(`Series list-field backfill failed: ${err instanceof Error ? err.message : err}`);
      }),
    ]).then(() => undefined);
  }

  /** Fills the denormalized list columns for movies saved before they existed (one-time per version). */
  private async movieListFieldsBackfill() {
    const started = Date.now();
    let done = 0;
    for (;;) {
      const rows: Array<{ id: string; providerJson: string | null; listRelated: string | null }> = await this.movies.query(
        'SELECT id, providerJson, listRelated FROM movies WHERE listVersion IS NULL OR listVersion < ? LIMIT 200',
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
          listPeople: JSON.stringify(fields.people),
          listRelated: relatedFieldsJson(row.providerJson, row.listRelated),
          listVersion: MOVIE_LIST_FIELDS_VERSION,
        });
      }
      done += rows.length;
    }
    if (done) this.logger.log(`Backfilled list fields for ${done} movie(s) in ${Date.now() - started}ms`);
  }

  /** Same as movies: list columns for shows saved before they existed (one-time per version). */
  private async seriesListFieldsBackfill() {
    const started = Date.now();
    let done = 0;
    for (;;) {
      const rows: Array<{ id: string; providerJson: string | null; listRelated: string | null }> = await this.series.query(
        'SELECT id, providerJson, listRelated FROM series WHERE listVersion IS NULL OR listVersion < ? LIMIT 50',
        [SERIES_LIST_FIELDS_VERSION],
      );
      if (!rows.length) break;
      for (const row of rows) {
        const fields = providerListFields(row.providerJson);
        await this.series.update({ id: row.id }, {
          listGenres: JSON.stringify(fields.genres),
          listRuntime: fields.runtime,
          listRating: fields.rating,
          listScore: fields.score,
          listRelated: relatedFieldsJson(row.providerJson, row.listRelated),
          listAiring: airingFieldsJson(row.providerJson),
          listVersion: SERIES_LIST_FIELDS_VERSION,
        });
      }
      done += rows.length;
    }
    if (done) this.logger.log(`Backfilled list fields for ${done} show(s) in ${Date.now() - started}ms`);
  }

  /**
   * One small row per show for the TV grid, Home and "similar shows": list columns plus season,
   * episode and unwatched counts computed by SQLite. No TMDB payload, no episode rows.
   */
  private async seriesIndex(userId: string, scope: IAccessScope): Promise<ISeriesIndexRow[]> {
    await this.listBackfill;
    const rows: ISeriesIndexRow[] = await this.series.query(
      `SELECT s.id, s.title, s.year, s.posterPath, s.backdropPath, s.createdAt,
              s.listGenres, s.listRuntime, s.listRating, s.listScore,
              (SELECT COUNT(*) FROM seasons se WHERE se.seriesId = s.id) AS seasonCount,
              COALESCE(ep.n, 0) AS episodeCount,
              COALESCE(ep.n, 0) - COALESCE(w.n, 0) AS unwatchedCount
         FROM series s
         LEFT JOIN (SELECT seriesId, COUNT(*) AS n FROM episodes GROUP BY seriesId) ep ON ep.seriesId = s.id
         LEFT JOIN (SELECT e.seriesId, COUNT(*) AS n
                      FROM episodes e
                      JOIN playback_states ps ON ps.itemId = e.id AND ps.userId = ? AND ps.itemKind = ? AND ps.watched = 1
                     GROUP BY e.seriesId) w ON w.seriesId = s.id
        ORDER BY s.title ASC`,
      [userId, ItemKind.EPISODE],
    );
    return accessFilter(scope, 'series', rows, (row) => row.id);
  }

  /** Lean show card for lists (the show page has the full one: cast, crew, scores…). */
  private seriesListCard(row: ISeriesIndexRow) {
    let genres: string[] = [];
    try { genres = row.listGenres ? JSON.parse(row.listGenres) : []; } catch { genres = []; }
    return {
      id: row.id,
      title: row.title,
      year: row.year ?? null,
      posterUrl: this.imageUrl(row.posterPath),
      backdropUrl: this.imageUrl(row.backdropPath),
      episodeCount: Number(row.episodeCount) || 0,
      unwatchedCount: Number(row.unwatchedCount) || 0,
      seasonCount: Number(row.seasonCount) || 0,
      genres,
      rating: row.listRating ?? null,
      score: row.listScore ?? null,
      runtime: row.listRuntime ?? null,
      createdAt: sqliteDate(row.createdAt)?.toISOString() ?? undefined,
    };
  }

  /** One small row per movie for browsing: no TMDB payload, no file probe JSON. */
  private async movieIndex(userId: string, scope: IAccessScope): Promise<IMovieIndexRow[]> {
    await this.listBackfill;
    const all: Array<Record<string, any>> = await this.movies.query(
      `SELECT m.id, m.title, m.year, m.createdAt, m.posterPath, m.listGenres, m.listRuntime, m.listRating, m.listScore,
              size.maxWidth, size.maxHeight,
              ps.watched, ps.positionSeconds, ps.durationSeconds, ps.updatedAt AS stateUpdatedAt
         FROM movies m
         LEFT JOIN (SELECT movieId, MAX(width) AS maxWidth, MAX(height) AS maxHeight
                      FROM media_files WHERE movieId IS NOT NULL GROUP BY movieId) size ON size.movieId = m.id
         LEFT JOIN playback_states ps ON ps.itemId = m.id AND ps.userId = ? AND ps.itemKind = ?`,
      [userId, ItemKind.MOVIE],
    );
    // Hidden movies go before browsing, so totals and filter counts don't include them.
    return accessFilter(scope, 'movies', all, (row) => row.id).map((row) => {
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

  /**
   * Newest movies for Home's "Recently added": list columns + this user's playback state in one
   * query (not full rows with files: each movie carries ~60 KB of TMDB JSON).
   */
  private async recentMovieCards(userId: string, limit: number, scope: IAccessScope) {
    await this.listBackfill;
    const all: Array<Record<string, any>> = await this.movies.query(
      `SELECT m.id, m.title, m.year, m.posterPath, m.backdropPath, m.createdAt,
              m.listGenres, m.listRuntime, m.listRating, m.listScore,
              ps.watched, ps.positionSeconds, ps.durationSeconds, ps.updatedAt AS stateUpdatedAt
         FROM movies m
         LEFT JOIN playback_states ps ON ps.itemId = m.id AND ps.userId = ? AND ps.itemKind = ?
        ORDER BY m.createdAt DESC
        LIMIT ?`,
      [userId, ItemKind.MOVIE, scope.all ? limit : -1],
    );
    const rows = accessFilter(scope, 'movies', all, (row) => row.id).slice(0, limit);
    return rows.map((row) => {
      let genres: string[] = [];
      try { genres = row.listGenres ? JSON.parse(row.listGenres) : []; } catch { genres = []; }
      const watched = Boolean(row.watched);
      return {
        id: row.id,
        title: row.title,
        year: row.year ?? null,
        posterUrl: this.imageUrl(row.posterPath),
        backdropUrl: this.imageUrl(row.backdropPath),
        watched,
        playback: {
          positionSeconds: Number(row.positionSeconds) || 0,
          durationSeconds: Number(row.durationSeconds) || 0,
          watched,
          updatedAt: row.stateUpdatedAt ?? null,
        },
        createdAt: sqliteDate(row.createdAt),
        genres,
        runtime: row.listRuntime ?? null,
        rating: row.listRating ?? null,
        score: row.listScore ?? null,
      };
    });
  }

  /** Paged, filtered, sorted movie list for the Movies page (infinite scroll). */
  async moviesBrowse(userId: string, query: MovieBrowseQuery, scope: IAccessScope) {
    const result = moviesBrowseRun(await this.movieIndex(userId, scope), query);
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

  /**
   * "More like this" (related.ts relatedRank), each with the reason it was picked. Films of the
   * movie's collection are left out: the collection row shows them. `next`: the post-play screen
   * wants the collection's next film in the library first.
   */
  async moviesSimilar(id: string, userId: string, scope: IAccessScope, { next = false } = {}) {
    await this.relatedEnsure('movie', id);
    const items = await this.relatedItems('movie');
    const collectionId = items.find((row) => row.id === id)?.related.collection?.id;
    const members = new Set(collectionId ? items.filter((row) => row.related.collection?.id === collectionId).map((row) => row.id) : []);
    const picks = relatedRank(items, id, SIMILAR_LIMIT, members);
    if (next && members.size > 1) {
      const collection = await this.moviesCollection(id, userId, scope);
      const at = collection ? collection.items.findIndex((item) => item.current) : -1;
      const following = at >= 0 ? collection?.items.slice(at + 1).find((item) => item.owned) : undefined;
      if (following?.id) picks.unshift({ id: following.id, reason: 'Next in collection' });
    }
    const byId = new Map((await this.movieIndex(userId, scope)).map((row) => [row.id, row]));
    return picks
      .filter((pick) => byId.has(pick.id))
      .map((pick) => ({ ...this.movieIndexCard(byId.get(pick.id) as IMovieIndexRow), reason: pick.reason }));
  }

  /** "More like this" for a show: TMDB's recommendations in the library, then shared keywords and genres. */
  async seriesSimilar(id: string, userId: string, scope: IAccessScope) {
    await this.relatedEnsure('tv', id);
    const picks = relatedRank(await this.relatedItems('tv'), id, SIMILAR_LIMIT);
    const byId = new Map((await this.seriesIndex(userId, scope)).map((row) => [row.id, row]));
    return picks
      .filter((pick) => byId.has(pick.id))
      .map((pick) => ({ ...this.seriesListCard(byId.get(pick.id) as ISeriesIndexRow), reason: pick.reason }));
  }

  /** Every movie or show as related-titles ranking sees it (small list columns only). */
  private async relatedItems(kind: RelatedKind): Promise<IRelatedItem[]> {
    await this.listBackfill;
    const rows: Array<Record<string, any>> = kind === 'movie'
      ? await this.movies.query('SELECT id, tmdbId, title, listGenres, listScore, listPeople, listRelated FROM movies')
      : await this.series.query('SELECT id, tmdbId, title, listGenres, listScore, NULL AS listPeople, listRelated FROM series');
    const list = <T>(json: string | null): T[] => {
      try { const value = json ? JSON.parse(json) : []; return Array.isArray(value) ? value : []; } catch { return []; }
    };
    return rows.map((row) => ({
      id: row.id,
      tmdbId: row.tmdbId ?? null,
      title: row.title || '',
      score: row.listScore ?? null,
      genres: list<string>(row.listGenres),
      directors: list<{ name: string; job: string }>(row.listPeople).filter((person) => person.job === 'Director').map((person) => person.name),
      related: relatedFieldsParse(row.listRelated),
    }));
  }

  /**
   * A title matched before recommendations and keywords were fetched: one TMDB call for them now.
   * Written to listRelated alone (not providerJson), so a ratings lookup saving the same row at the
   * same time can't undo it. Never throws: the page shows what's stored.
   */
  private relatedEnsure(kind: RelatedKind, id: string): Promise<void> {
    const key = `${kind}:${id}`;
    const running = this.relatedInflight.get(key);
    if (running) return running;
    const job = this.relatedFetch(kind, id)
      .then(() => undefined)
      .catch((err) => {
        this.logger.debug(`Related titles ${key} failed: ${err instanceof Error ? err.message : err}`);
      })
      .finally(() => this.relatedInflight.delete(key));
    this.relatedInflight.set(key, job);
    return job;
  }

  /** relatedEnsure's work; throws when TMDB can't be reached (the backfill pauses on that). */
  private async relatedFetch(kind: RelatedKind, id: string): Promise<boolean> {
    await this.listBackfill;
    const table = kind === 'movie' ? 'movies' : 'series';
    const [row]: Array<{ tmdbId: number | null; listRelated: string | null }> = await this.movies.query(
      `SELECT tmdbId, listRelated FROM ${table} WHERE id = ?`, [id],
    );
    if (!row?.tmdbId) return false;
    const stored = relatedFieldsParse(row.listRelated);
    if (stored.fetched) return false;
    let next: IRelatedFields;
    try {
      next = await this.tmdb.relatedGet(kind, row.tmdbId);
    } catch (err) {
      // Gone from TMDB: nothing to fetch, don't ask again. Anything else (offline, no key): throw.
      if (!(err instanceof Error && /^TMDB 404\b/.test(err.message))) throw err;
      next = { ...stored, fetched: true };
    }
    if (kind === 'tv') next.collection = null;
    await this.movies.query(`UPDATE ${table} SET listRelated = ? WHERE id = ?`, [JSON.stringify(next), id]);
    return true;
  }

  /**
   * Fetches recommendations and keywords for every title matched before they were part of the
   * details (one TMDB call each), slowly. Runs after startup, then daily; new matches have them.
   */
  private async relatedBackfill() {
    if (this.relatedBackfillRunning || this.destroyed) return;
    this.relatedBackfillRunning = true;
    let done = 0;
    let retrySoon = false;
    try {
      await this.listBackfill;
      const needs = (table: 'movies' | 'series') => `
        SELECT id FROM ${table}
         WHERE tmdbId IS NOT NULL
           AND COALESCE(CASE WHEN json_valid(listRelated) THEN json_extract(listRelated, '$.fetched') END, 0) = 0`;
      const queue = [
        ...(await this.movies.query(needs('movies')) as Array<{ id: string }>).map((row) => ({ kind: 'movie' as const, id: row.id })),
        ...(await this.series.query(needs('series')) as Array<{ id: string }>).map((row) => ({ kind: 'tv' as const, id: row.id })),
      ];
      for (const item of queue) {
        if (this.destroyed) return;
        if (!this.tmdb.enabled()) return;
        try {
          if (await this.relatedFetch(item.kind, item.id)) done += 1;
        } catch (err) {
          this.logger.warn(`Related titles backfill paused after ${done}: ${err instanceof Error ? err.message : err}`);
          retrySoon = true;
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, RELATED_BACKFILL_STEP_MS));
      }
      if (done) this.logger.log(`Related titles backfill: fetched recommendations and keywords for ${done} title(s)`);
    } catch (err) {
      this.logger.warn(`Related titles backfill stopped after ${done}: ${err instanceof Error ? err.message : err}`);
    } finally {
      this.relatedBackfillRunning = false;
      if (!this.destroyed) {
        this.relatedTimer = setTimeout(() => void this.relatedBackfill(), retrySoon ? RELATED_BACKFILL_RETRY_MS : RELATED_BACKFILL_EVERY_MS);
      }
    }
  }

  /**
   * The movie's collection in release order: its films in the library (with this user's watched
   * state) and, from TMDB's list, the ones that aren't. Null when the movie isn't in a collection
   * or the collection has a single film.
   */
  async moviesCollection(id: string, userId: string, scope: IAccessScope) {
    const [movie]: Array<{ listRelated: string | null }> = await this.movies.query('SELECT listRelated FROM movies WHERE id = ?', [id]);
    if (!movie) throw new NotFoundException('Movie not found');
    const collection = relatedFieldsParse(movie.listRelated).collection;
    if (!collection) return null;
    return this.collectionBuild(collection, userId, { id }, scope);
  }

  /**
   * A collection's films in release order, owned or not. `current`: the film whose page this is,
   * by library id, or by TMDB id for a film that isn't in the library (its TMDB page).
   */
  private async collectionBuild(
    collection: { id: number; name: string },
    userId: string,
    current: { id?: string; tmdbId?: number },
    scope: IAccessScope,
  ) {
    const isCurrent = (id: string | null, tmdbId: number | null) => Boolean(
      (current.id && id === current.id) || (current.tmdbId && tmdbId === current.tmdbId),
    );
    const allMembers: Array<Record<string, any>> = await this.movies.query(
      `SELECT m.id, m.tmdbId, m.title, m.year, m.posterPath,
              CASE WHEN json_valid(m.providerJson) THEN json_extract(m.providerJson, '$.release_date') END AS releaseDate,
              ps.watched, ps.positionSeconds, ps.durationSeconds
         FROM movies m
         LEFT JOIN playback_states ps ON ps.itemId = m.id AND ps.userId = ? AND ps.itemKind = ?
        WHERE CASE WHEN json_valid(m.listRelated) THEN json_extract(m.listRelated, '$.collection.id') END = ?`,
      [userId, ItemKind.MOVIE, collection.id],
    );
    // A film this user can't see shows as one the library doesn't have (TMDB's entry).
    const members = accessFilter(scope, 'movies', allMembers, (row) => row.id);
    const tmdb = await this.collectionParts(collection.id);

    const owned = (row: Record<string, any>, releaseDate: string) => {
      const duration = Number(row.durationSeconds) || 0;
      return {
        id: row.id as string,
        tmdbId: row.tmdbId ?? null,
        title: row.title as string,
        year: row.year ?? null,
        releaseDate: releaseDate || (row.year ? `${row.year}-12-31` : ''),
        posterUrl: this.imageUrl(row.posterPath),
        owned: true,
        current: isCurrent(row.id, row.tmdbId ?? null),
        watched: Boolean(row.watched),
        progress: !row.watched && duration > 0 ? (Number(row.positionSeconds) || 0) / duration : 0,
      };
    };
    const byTmdb = new Map(members.filter((row) => row.tmdbId).map((row) => [Number(row.tmdbId), row]));
    const used = new Set<string>();
    const items = (tmdb?.parts || []).map((part) => {
      const row = part.tmdbId ? byTmdb.get(part.tmdbId) : undefined;
      if (row) {
        used.add(row.id);
        return owned(row, part.releaseDate || row.releaseDate || '');
      }
      return {
        id: null,
        tmdbId: part.tmdbId,
        title: part.title,
        year: part.releaseDate ? Number(part.releaseDate.slice(0, 4)) || null : null,
        releaseDate: part.releaseDate,
        posterUrl: part.posterPath ? `https://image.tmdb.org/t/p/w342${part.posterPath}` : null,
        owned: false,
        current: isCurrent(null, part.tmdbId ?? null),
        watched: false,
        progress: 0,
      };
    });
    // Library films TMDB's list doesn't have (yet), or the whole collection when TMDB is unreachable.
    for (const row of members) if (!used.has(row.id)) items.push(owned(row, row.releaseDate || ''));
    if (items.length < 2) return null;
    return {
      id: collection.id,
      name: tmdb?.name || collection.name,
      ownedCount: items.filter((item) => item.owned).length,
      items: collectionOrder(items),
    };
  }

  /** TMDB's films of a collection, cached in tmdb_collections; the stale copy (or null) when TMDB fails. */
  private async collectionParts(collectionId: number): Promise<{ name: string; parts: ICollectionPart[] } | null> {
    const cached = await this.collections.findOne({ where: { tmdbId: collectionId } });
    const parse = (row: TmdbCollection) => {
      try { return { name: row.name, parts: JSON.parse(row.partsJson) as ICollectionPart[] }; } catch { return { name: row.name, parts: [] }; }
    };
    if (cached) {
      const value = parse(cached);
      const today = new Date().toISOString().slice(0, 10);
      const upcoming = value.parts.some((part) => !part.releaseDate || part.releaseDate > today);
      const age = Date.now() - new Date(cached.fetchedAt).getTime();
      if (age < (upcoming ? COLLECTION_UPCOMING_FRESH_MS : COLLECTION_FRESH_MS)) return value;
    }
    if (!this.tmdb.enabled()) return cached ? parse(cached) : null;
    try {
      const fresh = await this.tmdb.collectionGet(collectionId);
      await this.collections.save({ tmdbId: collectionId, name: fresh.name, partsJson: JSON.stringify(fresh.parts), fetchedAt: new Date() });
      return { name: fresh.name, parts: fresh.parts };
    } catch (err) {
      this.logger.debug(`Collection ${collectionId} from TMDB failed: ${err instanceof Error ? err.message : err}`);
      return cached ? parse(cached) : null;
    }
  }

  /** Top-bar search: ranked, grouped results across every library (see global-search.ts). */
  async searchQuick(raw: unknown, scope: IAccessScope): Promise<ISearchQuickResult> {
    const needle = searchNeedle(raw);
    const empty = { total: 0, items: [] };
    if (!needle) return { q: '', movies: empty, shows: empty, episodes: empty, music: empty, people: empty };
    const like = likePattern(needle);
    const sql = <T>(query: string, params: unknown[]) => this.movies.query(query, params) as Promise<T[]>;

    const [allMovies, allShows, allEpisodes, allAlbums, allArtists, allTracks, allMoviePeople, allShowPeople] = await Promise.all([
      sql<Record<string, any>>(
        `SELECT m.id, m.title, m.year, m.posterPath, m.listRuntime, size.maxWidth, size.maxHeight
           FROM movies m
           LEFT JOIN (SELECT movieId, MAX(width) AS maxWidth, MAX(height) AS maxHeight
                        FROM media_files WHERE movieId IS NOT NULL GROUP BY movieId) size ON size.movieId = m.id
          WHERE m.title LIKE ? ESCAPE '\\'`, [like]),
      sql<Record<string, any>>(
        `SELECT s.id, s.title, s.year, s.posterPath,
                (SELECT COUNT(*) FROM seasons se WHERE se.seriesId = s.id) AS seasonCount
           FROM series s WHERE s.title LIKE ? ESCAPE '\\'`, [like]),
      sql<Record<string, any>>(
        `SELECT e.id, e.title, e.episodeNumber, e.stillPath, e.seriesId, se.seasonNumber, s.title AS seriesTitle,
                (SELECT f.id FROM media_files f WHERE f.episodeId = e.id LIMIT 1) AS fileId
           FROM episodes e
           JOIN seasons se ON se.id = e.seasonId
           JOIN series s ON s.id = e.seriesId
          WHERE e.title LIKE ? ESCAPE '\\' LIMIT 500`, [like]),
      sql<Record<string, any>>(
        `SELECT a.id, a.title, a.year, a.coverPath, ar.name AS artistName
           FROM albums a JOIN artists ar ON ar.id = a.artistId
          WHERE a.title LIKE ? ESCAPE '\\' OR ar.name LIKE ? ESCAPE '\\'`, [like, like]),
      sql<Record<string, any>>(
        `SELECT ar.id, ar.name,
                (SELECT COUNT(*) FROM albums a WHERE a.artistId = ar.id) AS albumCount,
                (SELECT a.coverPath FROM albums a WHERE a.artistId = ar.id AND a.coverPath IS NOT NULL LIMIT 1) AS coverPath
           FROM artists ar WHERE ar.name LIKE ? ESCAPE '\\'`, [like]),
      sql<Record<string, any>>(
        `SELECT t.id, t.title, ar.name AS artistName, al.id AS albumId, al.title AS albumTitle, al.coverPath
           FROM tracks t JOIN artists ar ON ar.id = t.artistId JOIN albums al ON al.id = t.albumId
          WHERE t.title LIKE ? ESCAPE '\\' LIMIT 500`, [like]),
      sql<Record<string, any>>(
        `SELECT id, title, year, listPeople FROM movies WHERE listPeople LIKE ? ESCAPE '\\'`, [like]),
      sql<Record<string, any>>(
        `SELECT id, title, year, providerJson FROM series WHERE providerJson LIKE ? ESCAPE '\\'`, [like]),
    ]);
    const idOf = (row: Record<string, any>) => row.id as string;
    const movies = accessFilter(scope, 'movies', allMovies, idOf);
    const shows = accessFilter(scope, 'series', allShows, idOf);
    const episodes = accessFilter(scope, 'episodes', allEpisodes, idOf);
    const albums = accessFilter(scope, 'albums', allAlbums, idOf);
    const artists = accessFilter(scope, 'artists', allArtists, idOf);
    const tracks = accessFilter(scope, 'tracks', allTracks, idOf);
    const moviePeople = accessFilter(scope, 'movies', allMoviePeople, idOf);
    const showPeople = accessFilter(scope, 'series', allShowPeople, idOf);

    const movieGroup = rankGroup(movies, needle, (row) => row.title, (row) => ({
      kind: 'movie' as const,
      id: row.id,
      title: row.title,
      meta: [row.year, runtimeText(row.listRuntime), qualityFromSize(row.maxWidth, row.maxHeight) === '4K' ? '4K' : '']
        .filter(Boolean).join(' · '),
      imageUrl: this.imageUrl(row.posterPath),
      href: `/movies/${row.id}`,
    }));
    const showGroup = rankGroup(shows, needle, (row) => row.title, (row) => ({
      kind: 'show' as const,
      id: row.id,
      title: row.title,
      meta: [`${row.seasonCount || 0} season${row.seasonCount === 1 ? '' : 's'}`, row.year].filter(Boolean).join(' · '),
      imageUrl: this.imageUrl(row.posterPath),
      href: `/tv/${row.id}`,
    }));
    const episodeGroup = rankGroup(episodes, needle, (row) => row.title, (row) => ({
      kind: 'episode' as const,
      id: row.id,
      title: row.title,
      meta: `${row.seriesTitle} · S${row.seasonNumber} · E${row.episodeNumber}`,
      imageUrl: this.imageUrl(row.stillPath),
      href: row.fileId && accessSees(scope, 'files', row.fileId) ? `/play/${row.fileId}` : `/tv/${row.seriesId}`,
    }));

    type MusicRow = { kind: 'album' | 'artist' | 'track'; row: Record<string, any> };
    const musicRows: MusicRow[] = [
      ...albums.map((row) => ({ kind: 'album' as const, row })),
      ...artists.map((row) => ({ kind: 'artist' as const, row })),
      ...tracks.map((row) => ({ kind: 'track' as const, row })),
    ];
    const musicGroup = rankGroup(musicRows, needle, ({ row, kind }) => (kind === 'artist' ? row.name : row.title), ({ kind, row }) => {
      if (kind === 'artist') {
        return {
          kind, id: row.id, title: row.name,
          meta: `Artist · ${row.albumCount || 0} album${row.albumCount === 1 ? '' : 's'}`,
          imageUrl: this.imageUrl(row.coverPath),
          href: `/search?q=${encodeURIComponent(row.name)}`,
        };
      }
      if (kind === 'track') {
        return {
          kind, id: row.id, title: row.title,
          meta: `Track · ${row.artistName} · ${row.albumTitle}`,
          imageUrl: this.imageUrl(row.coverPath),
          href: `/music/albums/${row.albumId}`,
        };
      }
      return {
        kind, id: row.id, title: row.title,
        meta: ['Album', row.artistName, row.year].filter(Boolean).join(' · '),
        imageUrl: this.imageUrl(row.coverPath),
        href: `/music/albums/${row.id}`,
      };
    }, { metaText: ({ row, kind }) => (kind === 'album' ? row.artistName || '' : '') });

    const credits: IPersonCredit[] = [];
    for (const row of moviePeople) {
      let people: IProviderPerson[] = [];
      try { people = row.listPeople ? JSON.parse(row.listPeople) : []; } catch { people = []; }
      for (const person of people) credits.push({ ...person, titleId: row.id, title: row.title, year: row.year, kind: 'movie' });
    }
    for (const row of showPeople) {
      for (const person of providerListFields(row.providerJson).people) {
        credits.push({ ...person, titleId: row.id, title: row.title, year: row.year, kind: 'show' });
      }
    }

    return {
      q: needle,
      movies: movieGroup,
      shows: showGroup,
      episodes: episodeGroup,
      music: musicGroup,
      people: peopleGroup(credits, needle),
    };
  }

  /** Titles a person directed, created or starred in (target of a People search result). */
  async searchPerson(rawName: unknown, userId: string, scope: IAccessScope) {
    const name = typeof rawName === 'string' ? rawName.trim().slice(0, 200) : '';
    if (!name) return { name: '', movies: [], series: [] };
    const like = likePattern(name.toLowerCase());
    const hasPerson = (people: IProviderPerson[]) => people.some((person) => person.name === name);
    const movieRows: Array<{ id: string; listPeople: string | null }> = await this.movies.query(
      `SELECT id, listPeople FROM movies WHERE listPeople LIKE ? ESCAPE '\\'`, [like],
    );
    const movieIds = new Set(movieRows.filter((row) => {
      try { return hasPerson(row.listPeople ? JSON.parse(row.listPeople) : []); } catch { return false; }
    }).map((row) => row.id));
    const movies = (await this.movieIndex(userId, scope))
      .filter((row) => movieIds.has(row.id))
      .sort((a, b) => (b.year || 0) - (a.year || 0))
      .map((row) => this.movieIndexCard(row));
    const seriesRows = await this.series.createQueryBuilder('s')
      .where(`s.providerJson LIKE :like ESCAPE '\\'`, { like })
      .getMany();
    const series = accessFilter(scope, 'series', seriesRows, (row) => row.id)
      .filter((row) => hasPerson(providerListFields(row.providerJson).people))
      .sort((a, b) => (b.year || 0) - (a.year || 0))
      .map((row) => this.seriesCard(row));
    return { name, movies, series };
  }

  /**
   * Person page: TMDB profile plus the person's titles in the library, matched by TMDB id against
   * their full filmography (every role, not just the top billing kept for search). Without TMDB
   * (no key, offline) it falls back to the credits stored with each title.
   */
  async personGet(rawId: string, userId: string, scope: IAccessScope) {
    const tmdbId = Number(rawId);
    if (!Number.isInteger(tmdbId) || tmdbId <= 0) throw new BadRequestException('Bad person id');
    let person: ITmdbPerson | null = null;
    try {
      person = await this.tmdbPersonCached(tmdbId);
    } catch (err) {
      this.logger.warn(`Person ${tmdbId} from TMDB failed, using library credits: ${err instanceof Error ? err.message : String(err)}`);
    }
    return person ? this.personFromTmdb(person, userId, scope) : this.personFromLibrary(tmdbId, userId, scope);
  }

  private readonly personCache = new TtlCache<number, ITmdbPerson>(TMDB_CACHE_MS, TMDB_CACHE_MAX);

  private tmdbPersonCached(tmdbId: number): Promise<ITmdbPerson> {
    return this.personCache.through(tmdbId, () => this.tmdb.personGet(tmdbId));
  }

  private async personFromTmdb(person: ITmdbPerson, userId: string, scope: IAccessScope) {
    const all = personCreditsGroup(person.cast, person.crew);
    // Actors: only what they acted in (library titles and filmography alike).
    const credits = person.knownFor === 'Acting' ? actingCreditsOnly(all) : all;
    const creditByKey = new Map(credits.map((row) => [`${row.kind}:${row.tmdbId}`, row]));
    // Titles this user can't see count as not in the library (TMDB links in the filmography).
    const [allMovieIds, allSeriesIds]: Array<Array<{ id: string; tmdbId: number }>> = await Promise.all([
      this.movies.query(`SELECT id, tmdbId FROM movies WHERE tmdbId IS NOT NULL`),
      this.series.query(`SELECT id, tmdbId FROM series WHERE tmdbId IS NOT NULL`),
    ]);
    const movieIds = accessFilter(scope, 'movies', allMovieIds, (row) => row.id);
    const seriesIds = accessFilter(scope, 'series', allSeriesIds, (row) => row.id);
    const roles = new Map<string, IPersonRole>();
    /** "movie:603" → library id. */
    const libraryIdByKey = new Map<string, string>();
    for (const [kind, rows] of [['movie', movieIds], ['show', seriesIds]] as const) {
      for (const row of rows) {
        const credit = creditByKey.get(`${kind}:${row.tmdbId}`);
        if (!credit) continue;
        roles.set(row.id, credit);
        libraryIdByKey.set(`${kind}:${row.tmdbId}`, row.id);
      }
    }
    const titles = await this.personLibraryTitles(roles, userId, scope);
    const titleById = new Map(titles.map((row) => [row.id, row]));

    let photoUrl: string | null = null;
    if (person.profilePath) {
      const relative = this.tmdb.personImagePath(person.id);
      if (!fs.existsSync(path.join(dataDirEnsure(), 'images', relative))) {
        await this.tmdb.imageDownload(person.profilePath, relative, 'h632').catch(() => null);
      }
      photoUrl = this.imageUrlIfExists(relative);
    }
    photoUrl ||= this.imageUrlIfExists(this.tmdb.castImagePath(person.id));

    const filmography = creditsByDate(credits.filter((row) => {
      const key = `${row.kind}:${row.tmdbId}`;
      return !row.appearance || libraryIdByKey.has(key);
    })).map((row) => {
      const libraryId = libraryIdByKey.get(`${row.kind}:${row.tmdbId}`) || null;
      const local = libraryId ? titleById.get(libraryId) : undefined;
      return {
        kind: row.kind,
        tmdbId: row.tmdbId,
        title: local?.title || row.title,
        year: row.year,
        posterUrl: local?.posterUrl || (row.posterPath ? `https://image.tmdb.org/t/p/w342${row.posterPath}` : null),
        character: row.character,
        jobs: row.jobs,
        episodes: row.episodes,
        libraryId,
      };
    });

    return {
      tmdbId: person.id,
      name: person.name,
      photoUrl,
      knownFor: person.knownFor,
      alsoKnownAs: alsoKnownAsPick(person.alsoKnownAs, person.name),
      biography: person.biography,
      birthday: person.birthday,
      deathday: person.deathday,
      placeOfBirth: person.placeOfBirth,
      imdbId: person.imdbId,
      titles,
      filmography,
    };
  }

  private async personFromLibrary(tmdbId: number, userId: string, scope: IAccessScope) {
    // Person objects in TMDB payloads serialize as {...,"id":123,...}; parsing rules out other ids.
    const like = `%"id":${tmdbId},%`;
    const [movieRows, seriesRows]: Array<Array<{ id: string; providerJson: string | null }>> = await Promise.all([
      this.movies.query(`SELECT id, providerJson FROM movies WHERE providerJson LIKE ?`, [like]),
      this.series.query(`SELECT id, providerJson FROM series WHERE providerJson LIKE ?`, [like]),
    ]);
    const found: Array<{ id: string; credit: NonNullable<ReturnType<typeof personLocalCredit>> }> = [];
    const tmdbIds = new Map<string, number>();
    let name = '';
    const visible = [
      ...accessFilter(scope, 'movies', movieRows, (row) => row.id),
      ...accessFilter(scope, 'series', seriesRows, (row) => row.id),
    ];
    for (const row of visible) {
      let raw: Record<string, any> = {};
      try { raw = row.providerJson ? JSON.parse(row.providerJson) : {}; } catch { continue; }
      const credit = personLocalCredit(raw, tmdbId);
      if (!credit) continue;
      name ||= credit.name;
      found.push({ id: row.id, credit });
      tmdbIds.set(row.id, Number(raw.id) || 0);
    }
    if (!name) throw new NotFoundException('Person not found');
    // No TMDB "known for" offline: mostly acting credits counts as an actor (see personFromTmdb).
    const actor = found.filter((row) => row.credit.acted).length * 2 >= found.length;
    const credits = actor ? actingCreditsOnly(found.map((row) => ({ ...row.credit, id: row.id }))) : found.map((row) => ({ ...row.credit, id: row.id }));
    const roles = new Map<string, IPersonRole>(credits.map((row) => [row.id, row]));
    const titles = await this.personLibraryTitles(roles, userId, scope);
    return {
      tmdbId,
      name,
      photoUrl: this.imageUrlIfExists(this.tmdb.personImagePath(tmdbId)) || this.imageUrlIfExists(this.tmdb.castImagePath(tmdbId)),
      knownFor: null,
      alsoKnownAs: [],
      biography: '',
      birthday: null,
      deathday: null,
      placeOfBirth: null,
      imdbId: null,
      titles,
      filmography: titles.map((row) => ({
        kind: row.kind,
        tmdbId: tmdbIds.get(row.id) || 0,
        title: row.title,
        year: row.year,
        posterUrl: row.posterUrl,
        character: row.character,
        jobs: row.jobs,
        episodes: row.episodes,
        libraryId: row.id,
      })),
      offline: true,
    };
  }

  /** Library cards (movies and shows) for the given title ids, newest first, with the person's role. */
  private async personLibraryTitles(roles: Map<string, IPersonRole>, userId: string, scope: IAccessScope) {
    if (!roles.size) return [];
    const [movies, shows] = await Promise.all([this.movieIndex(userId, scope), this.seriesIndex(userId, scope)]);
    const roleOf = (id: string) => {
      const role = roles.get(id);
      return { character: role?.character || '', jobs: role?.jobs || [], episodes: role?.episodes || 0 };
    };
    const titles = [
      ...movies.filter((row) => roles.has(row.id)).map((row) => ({
        kind: 'movie' as const,
        id: row.id,
        title: row.title,
        year: row.year,
        posterUrl: this.imageUrl(row.posterPath),
        ...roleOf(row.id),
        watched: row.watched,
        progress: row.durationSeconds > 0 ? row.positionSeconds / row.durationSeconds : 0,
        unwatchedCount: 0,
      })),
      ...shows.filter((row) => roles.has(row.id)).map((row) => {
        const card = this.seriesListCard(row);
        return {
          kind: 'show' as const,
          id: card.id,
          title: card.title,
          year: card.year,
          posterUrl: card.posterUrl,
          ...roleOf(row.id),
          watched: false,
          progress: 0,
          unwatchedCount: card.unwatchedCount,
        };
      }),
    ];
    return titles.sort((a, b) => (b.year || 0) - (a.year || 0) || a.title.localeCompare(b.title));
  }

  /**
   * A movie that isn't in the library, straight from TMDB (person filmography links here). Shaped
   * like the library movie page; returns only { libraryId } when we do have it.
   */
  async tmdbMovieGet(rawId: string, scope: IAccessScope) {
    const tmdbId = Number(rawId);
    if (!Number.isInteger(tmdbId) || tmdbId <= 0) throw new BadRequestException('Bad TMDB id');
    const existing = await this.movies.findOne({ where: { tmdbId }, select: ['id'] });
    // Hidden from this user: the TMDB page, as if the library didn't have it.
    if (existing && accessSees(scope, 'movies', existing.id)) return { libraryId: existing.id };
    const hit = this.tmdbMovieCache.get(tmdbId);
    if (hit) return hit;
    const detail = await this.tmdbDetail('movie', tmdbId);
    const tmdbImage = (pathname: string | null, size: string) => (pathname ? `https://image.tmdb.org/t/p/${size}${pathname}` : null);
    const movie = {
      libraryId: null,
      id: `tmdb-${tmdbId}`,
      tmdbId,
      title: detail.title,
      year: detail.year,
      overview: detail.overview,
      posterUrl: tmdbImage(detail.posterPath, 'w500'),
      backdropUrl: tmdbImage(detail.backdropPath, 'w1280'),
      collection: relatedFieldsFromRaw(detail.raw as Record<string, any>).collection,
      ...this.providerPublic(JSON.stringify(detail.raw), { remoteImages: true }),
    };
    this.tmdbMovieCache.set(tmdbId, movie);
    return movie;
  }

  /** A title's full TMDB detail (TMDB pages, and ranking their related titles), kept for a while. */
  private async tmdbDetail(kind: RelatedKind, tmdbId: number) {
    const key = `${kind}:${tmdbId}`;
    const hit = this.tmdbDetailCache.get(key);
    if (hit) return hit;
    let detail: Awaited<ReturnType<TmdbService['movieGet']>>;
    try {
      detail = kind === 'movie' ? await this.tmdb.movieGet(tmdbId) : await this.tmdb.seriesGet(tmdbId);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      if (message.startsWith('TMDB 404')) throw new NotFoundException(kind === 'movie' ? 'Movie not found on TMDB' : 'Show not found on TMDB');
      throw new ServiceUnavailableException(`TMDB couldn't be reached: ${message}`);
    }
    this.tmdbDetailCache.set(key, detail);
    return detail;
  }

  private readonly tmdbDetailCache = new TtlCache<string, Awaited<ReturnType<TmdbService['movieGet']>>>(TMDB_CACHE_MS, TMDB_CACHE_MAX);

  private tmdbIdParse(rawId: string) {
    const tmdbId = Number(rawId);
    if (!Number.isInteger(tmdbId) || tmdbId <= 0) throw new BadRequestException('Bad TMDB id');
    return tmdbId;
  }

  /**
   * "More like this" on a TMDB page (a title that isn't in the library): TMDB's recommendations (or
   * similar titles), leaving out what the library has, so every card opens another TMDB page. A
   * movie's collection is left out too (the collection row shows it). Empty when TMDB can't be reached.
   */
  async tmdbMoreLike(kind: RelatedKind, rawId: string): Promise<ITmdbMoreLike[]> {
    const tmdbId = this.tmdbIdParse(rawId);
    const key = `${kind}:${tmdbId}`;
    let list = this.tmdbMoreLikeCache.get(key);
    if (!list) {
      try {
        list = await this.tmdb.moreLikeGet(kind, tmdbId);
      } catch {
        return [];
      }
      this.tmdbMoreLikeCache.set(key, list);
    }
    const table = kind === 'movie' ? 'movies' : 'series';
    const owned = new Set((await this.movies.query(`SELECT tmdbId FROM ${table} WHERE tmdbId IS NOT NULL`) as Array<{ tmdbId: number }>)
      .map((row) => Number(row.tmdbId)));
    const skip = new Set<number>([tmdbId]);
    if (kind === 'movie') {
      try {
        const collection = relatedFieldsFromRaw((await this.tmdbDetail('movie', tmdbId)).raw as Record<string, any>).collection;
        const parts = collection ? await this.collectionParts(collection.id) : null;
        for (const part of parts?.parts || []) if (part.tmdbId) skip.add(part.tmdbId);
      } catch {
        // No collection to leave out.
      }
    }
    return list
      .filter((row) => !owned.has(row.tmdbId) && !skip.has(row.tmdbId))
      .slice(0, TMDB_MORE_LIKE_LIMIT)
      .map((row) => ({
        tmdbId: row.tmdbId,
        title: row.title,
        year: row.year,
        posterUrl: row.posterPath ? `https://image.tmdb.org/t/p/w342${row.posterPath}` : null,
      }));
  }

  private readonly tmdbMoreLikeCache = new TtlCache<string, ITmdbTitleCard[]>(TMDB_CACHE_MS, TMDB_CACHE_MAX);

  /** The collection of a movie that isn't in the library, this film outlined; null when it has none. */
  async tmdbMovieCollection(rawId: string, userId: string, scope: IAccessScope) {
    const tmdbId = this.tmdbIdParse(rawId);
    let raw: Record<string, any>;
    try { raw = (await this.tmdbDetail('movie', tmdbId)).raw as Record<string, any>; } catch { return null; }
    const collection = relatedFieldsFromRaw(raw).collection;
    return collection ? this.collectionBuild(collection, userId, { tmdbId }, scope) : null;
  }

  private readonly tmdbMovieCache = new TtlCache<number, Record<string, unknown>>(TMDB_CACHE_MS, TMDB_CACHE_MAX);

  /**
   * A show that isn't in the library, straight from TMDB (person filmography links here). Shaped
   * like the library show page without seasons; returns only { libraryId } when we do have it.
   */
  async tmdbSeriesGet(rawId: string, scope: IAccessScope) {
    const tmdbId = Number(rawId);
    if (!Number.isInteger(tmdbId) || tmdbId <= 0) throw new BadRequestException('Bad TMDB id');
    const existing = await this.series.findOne({ where: { tmdbId }, select: ['id'] });
    if (existing && accessSees(scope, 'series', existing.id)) return { libraryId: existing.id };
    const hit = this.tmdbSeriesCache.get(tmdbId);
    if (hit) return hit;
    const detail = await this.tmdbDetail('tv', tmdbId);
    const raw = detail.raw as { number_of_seasons?: number; number_of_episodes?: number };
    const tmdbImage = (pathname: string | null, size: string) => (pathname ? `https://image.tmdb.org/t/p/${size}${pathname}` : null);
    const show = {
      libraryId: null,
      id: `tmdb-${tmdbId}`,
      tmdbId,
      title: detail.title,
      year: detail.year,
      overview: detail.overview,
      posterUrl: tmdbImage(detail.posterPath, 'w500'),
      backdropUrl: tmdbImage(detail.backdropPath, 'w1280'),
      seasonCount: raw.number_of_seasons || 0,
      episodeCount: raw.number_of_episodes || 0,
      ...this.providerPublic(JSON.stringify(detail.raw), { remoteImages: true }),
    };
    this.tmdbSeriesCache.set(tmdbId, show);
    return show;
  }

  private readonly tmdbSeriesCache = new TtlCache<number, Record<string, unknown>>(TMDB_CACHE_MS, TMDB_CACHE_MAX);

  async moviesList(userId: string, unwatched: boolean, scope: IAccessScope) {
    const movies = accessFilter(scope, 'movies', await this.movies.find({ relations: ['files'], order: { title: 'ASC' } }), (movie) => movie.id);
    const states = await this.states.find({ where: { userId, itemKind: ItemKind.MOVIE } });
    const map = new Map(states.map((row) => [row.itemId, row]));
    let cards = movies.map((movie) => this.movieCard(movie, map.get(movie.id)));
    if (unwatched) cards = cards.filter((card) => !card.watched);
    return cards;
  }

  async movieGet(id: string, userId: string, scope: IAccessScope) {
    const movie = await this.movies.findOne({ where: { id }, relations: ['files'] });
    if (!movie || !accessSees(scope, 'movies', id)) throw new NotFoundException('Movie not found');
    // Versions in a library this user can't see aren't offered.
    movie.files = accessFilter(scope, 'files', movie.files || [], (file) => file.id);
    await this.tmdbDetailsEnsure(movie, 'movie');
    this.ratingsRefreshLater('movie', movie.id);
    const state = await this.states.findOne({ where: { userId, itemKind: ItemKind.MOVIE, itemId: id } });
    return {
      ...this.movieCard(movie, state || undefined),
      tmdbId: movie.tmdbId,
      overview: movie.overview,
      backdropUrl: this.imageUrl(movie.backdropPath),
      files: (movie.files || []).map((file) => this.filePublic(file, true)),
      ...this.providerPublic(movie.providerJson),
      soundtracks: await this.movieSoundtracks(movie, scope),
      // Lets the page hold the collection row's place while /collection loads.
      collection: relatedFieldsParse(movie.listRelated).collection,
    };
  }

  /** A soundtrack album's movies in the library (the reverse of movieSoundtracks), for its page. */
  private async albumMovies(album: Album, scope: IAccessScope) {
    if (this.albumKindOf(album, album.artist?.name || '') !== 'soundtrack') return [];
    const allMovies: Array<{ id: string; title: string; year: number | null; posterPath: string | null }> = await this.movies.query(
      'SELECT id, title, year, posterPath FROM movies',
    );
    const movies = accessFilter(scope, 'movies', allMovies, (movie) => movie.id);
    return soundtrackMoviesFor({ id: album.id, title: album.title, year: album.year }, movies)
      .slice(0, 3)
      .map((movie) => ({ id: movie.id, title: movie.title, year: movie.year, posterUrl: this.imageUrl(movie.posterPath) }));
  }

  /**
   * Soundtrack albums whose title names this movie (music/soundtrack-link.ts). With a remake in
   * the library under the same title, each album goes to the movie nearest its year. Albums in
   * the result are the ones whose page links back here (albumMovies).
   */
  private async movieSoundtracks(movie: Movie, scope: IAccessScope) {
    const allRows: ISoundtrackCandidate[] = await this.albums.query(
      `SELECT id, title, year FROM albums WHERE COALESCE(kindOverride, kind) = 'soundtrack'`,
    );
    const rows = accessFilter(scope, 'albums', allRows, (album) => album.id);
    const fits = rows
      .map((album) => ({ album, fit: soundtrackFit(album, movie.title, movie.year) }))
      .filter((row) => row.fit > 0);
    if (!fits.length) return [];
    // Same rule as the album page's link back (remakes: the movie nearest the album's year).
    const all: Array<{ id: string; title: string; year: number | null }> = await this.movies.query(
      'SELECT id, title, year FROM movies',
    );
    const mine = fits
      .filter(({ album }) => soundtrackMoviesFor(album, all).some((row) => row.id === movie.id))
      .sort((a, b) => b.fit - a.fit || yearGap(a.album.year, movie.year) - yearGap(b.album.year, movie.year))
      .slice(0, 12);
    if (!mine.length) return [];
    const ids = mine.map((row) => row.album.id);
    const albums = await this.albums.find({ where: { id: In(ids) }, relations: ['artist'] });
    const counts = await this.albumTrackCounts(ids, scope);
    const byId = new Map(albums.map((album) => [album.id, album]));
    const cards = ids
      .map((albumId) => byId.get(albumId))
      .filter((album): album is Album => Boolean(album))
      .map((album) => this.albumCard(album, counts.get(album.id) || 0));
    // "… CD1" / "… CD2" stored as separate albums show as one soundtrack.
    return soundtrackDiscGroups(cards).slice(0, 4);
  }

  /**
   * The movie's soundtrack suggestion found online (soundtrack-lookup.service). Null when the
   * music library already has its soundtrack (the page shows that one: movieSoundtracks) or the
   * lookup failed.
   */
  async movieSoundtracksOnline(id: string, scope: IAccessScope): Promise<IOnlineSoundtrackResult | null> {
    const movie = await this.movies.findOne({ where: { id } });
    if (!movie) throw new NotFoundException('Movie not found');
    if (!movie.tmdbId) return null;
    if ((await this.movieSoundtracks(movie, scope)).length) return null;
    let raw: Record<string, any> = {};
    try { raw = movie.providerJson ? JSON.parse(movie.providerJson) : {}; } catch { /* no credits */ }
    return this.soundtrackLookup.result(this.soundtrackQuery(movie.tmdbId, movie.title, movie.year, raw)).catch(() => null);
  }

  /** A movie not in the library: its soundtrack suggestion found online. */
  async tmdbMovieSoundtracks(rawId: string): Promise<IOnlineSoundtrackResult | null> {
    const tmdbId = this.tmdbIdParse(rawId);
    const detail = await this.tmdbDetail('movie', tmdbId).catch(() => null);
    if (!detail) return null;
    return this.soundtrackLookup.result(this.soundtrackQuery(tmdbId, detail.title, detail.year, detail.raw as Record<string, any>)).catch(() => null);
  }

  /** Admins: pick another album for a movie's soundtrack, confirm the shown one, or hide it. */
  async soundtrackDecide(rawId: string, body: { choiceId?: unknown; albumLink?: unknown; confirmed?: unknown; hidden?: unknown }) {
    const tmdbId = this.tmdbIdParse(rawId);
    const change: { choiceId?: string | null; albumLink?: string; confirmed?: boolean; hidden?: boolean } = {};
    if (body.choiceId === null || typeof body.choiceId === 'string') change.choiceId = body.choiceId;
    if (typeof body.albumLink === 'string') change.albumLink = body.albumLink.slice(0, 500);
    if (typeof body.confirmed === 'boolean') change.confirmed = body.confirmed;
    if (typeof body.hidden === 'boolean') change.hidden = body.hidden;
    if (!Object.keys(change).length) throw new BadRequestException('Nothing to change');
    await this.soundtrackLookup.decide(tmdbId, change);
    return { ok: true };
  }

  /** A Deezer track's 30 s preview (a fresh signed URL each time). */
  soundtrackPreviewUrl(rawId: string) {
    const trackId = Number(rawId);
    if (!Number.isInteger(trackId) || trackId <= 0) throw new BadRequestException('Bad track id');
    return this.soundtrackLookup.previewUrl(trackId);
  }

  private soundtrackQuery(tmdbId: number, title: string, year: number | null, raw: Record<string, any>) {
    return {
      tmdbId,
      title,
      year,
      composers: titleCrewLinks(raw).composers.map((row) => row.name),
      musicians: musicCrewNames(raw),
    };
  }

  /** GET /api/series: every show as a lean card (see seriesIndex). */
  async seriesList(userId: string, scope: IAccessScope) {
    return (await this.seriesIndex(userId, scope)).map((row) => this.seriesListCard(row));
  }

  async seriesGet(id: string, userId: string, scope: IAccessScope) {
    const row = await this.series.findOne({ where: { id } });
    if (!row || !accessSees(scope, 'series', id)) throw new NotFoundException('Series not found');
    await this.tmdbDetailsEnsure(row, 'tv');
    this.ratingsRefreshLater('tv', row.id);
    // A show split across libraries: only the episodes (and versions) this user can see, and no
    // season left empty by that.
    const episodes = accessFilter(
      scope, 'episodes',
      await this.episodes.find({ where: { seriesId: id }, relations: ['files'], order: { episodeNumber: 'ASC' } }),
      (episode) => episode.id,
    );
    for (const episode of episodes) episode.files = accessFilter(scope, 'files', episode.files || [], (file) => file.id);
    const seasons = (await this.seasons.find({ where: { seriesId: id }, order: { seasonNumber: 'ASC' } }))
      .filter((season) => scope.all || episodes.some((episode) => episode.seasonId === season.id));
    const states = await this.states.find({ where: { userId, itemKind: ItemKind.EPISODE } });
    const map = new Map(states.map((s) => [s.itemId, s]));
    return {
      ...this.seriesCard(row, {
        episodeCount: episodes.length,
        unwatchedCount: episodes.filter((episode) => !map.get(episode.id)?.watched).length,
        seasonCount: seasons.length,
      }),
      tmdbId: row.tmdbId,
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

  /**
   * Episode page: the episode with its files and progress, TMDB's guest stars / director / writers
   * (skipped when TMDB can't be reached), and the rest of its season for the strip below.
   */
  async episodeDetailGet(id: string, userId: string, scope: IAccessScope) {
    const episode = await this.episodes.findOne({ where: { id }, relations: ['files', 'season', 'series'] });
    if (!episode || !accessSees(scope, 'episodes', id)) throw new NotFoundException('Episode not found');
    episode.files = accessFilter(scope, 'files', episode.files || [], (file) => file.id);
    const { season, series } = episode;
    const siblings = accessFilter(
      scope, 'episodes',
      await this.episodes.find({ where: { seasonId: episode.seasonId }, relations: ['files'], order: { episodeNumber: 'ASC' } }),
      (row) => row.id,
    );
    for (const row of siblings) row.files = accessFilter(scope, 'files', row.files || [], (file) => file.id);
    const states = await this.states.find({ where: { userId, itemKind: ItemKind.EPISODE, itemId: In(siblings.map((row) => row.id)) } });
    const stateById = new Map(states.map((row) => [row.itemId, row]));

    let extra: ITmdbEpisodeCredits | null = null;
    if (series.tmdbId) {
      const key = `${series.tmdbId}:${season.seasonNumber}:${episode.episodeNumber}`;
      try {
        extra = await this.tmdbEpisodeCache.through(key, () => this.tmdb.episodeCreditsGet(series.tmdbId as number, season.seasonNumber, episode.episodeNumber));
      } catch (err) {
        this.logger.warn(`Episode ${key} from TMDB failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    const fileMinutes = (files: MediaFile[] | undefined) => {
      const seconds = Math.max(0, ...(files || []).map((file) => file.duration || 0));
      return seconds ? Math.max(1, Math.round(seconds / 60)) : null;
    };
    const seriesMeta = this.providerPublic(series.providerJson);

    return {
      id: episode.id,
      seriesId: series.id,
      seriesTitle: series.title,
      seasonId: season.id,
      seasonNumber: season.seasonNumber,
      seasonTitle: season.title,
      episodeNumber: episode.episodeNumber,
      title: episode.title,
      overview: episode.overview || extra?.overview || null,
      airDate: episode.airDate,
      stillUrl: this.imageUrl(episode.stillPath),
      rating: seriesMeta.rating,
      runtime: extra?.runtime || fileMinutes(episode.files),
      score: extra?.score ?? null,
      directors: extra?.directors || [],
      writers: extra?.writers || [],
      guestStars: (extra?.guestStars || []).map((row) => ({
        id: row.id,
        name: row.name,
        role: row.character,
        photoUrl: (row.id ? this.imageUrlIfExists(this.tmdb.castImagePath(row.id)) : null)
          || (row.profilePath ? `https://image.tmdb.org/t/p/w185${row.profilePath}` : null),
      })),
      files: (episode.files || []).map((file) => this.filePublic(file)),
      playback: this.playbackPublic(stateById.get(episode.id)),
      seasonEpisodes: siblings.map((row) => ({
        id: row.id,
        episodeNumber: row.episodeNumber,
        title: row.title,
        stillUrl: this.imageUrl(row.stillPath),
        runtime: fileMinutes(row.files),
        // Same pick as the web's filesByQuality: tallest picture, then biggest file.
        fileId: [...(row.files || [])].sort((a, b) => (b.height || 0) - (a.height || 0) || Number(b.size) - Number(a.size))[0]?.id || null,
        playback: this.playbackPublic(stateById.get(row.id)),
      })),
    };
  }

  private readonly tmdbEpisodeCache = new TtlCache<string, ITmdbEpisodeCredits>(TMDB_CACHE_MS, TMDB_CACHE_MAX);

  async albumsList(scope: IAccessScope) {
    const rows = accessFilter(scope, 'albums', await this.albums.find({ relations: ['artist'], order: { title: 'ASC' } }), (row) => row.id);
    const countMap = await this.albumTrackCounts(rows.map((row) => row.id), scope);
    return rows.map((album) => this.albumCard(album, countMap.get(album.id) || 0));
  }

  /** Paged album cards (mobile app library). */
  async musicAlbumsBrowse(query: IMusicAlbumsQuery, scope: IAccessScope) {
    // Filtered in SQL (by the hidden libraries), so paging and the total stay right.
    const sql = musicAlbumsSql(query, [...scope.roots]);
    const [rows, countRows] = await Promise.all([
      this.albums.query(sql.page, sql.pageParams) as Promise<IMusicAlbumRow[]>,
      this.albums.query(sql.count, sql.countParams) as Promise<Array<{ n: number }>>,
    ]);
    const items = rows.map((row) => this.albumCard({
      id: row.id,
      title: row.title,
      year: row.year,
      coverPath: row.coverPath,
      coverColor: row.coverColor,
      kind: row.kind,
      kindOverride: row.kindOverride,
      artistId: row.artistId,
      createdAt: sqliteDate(row.createdAt),
      artist: { name: row.artistName },
    } as unknown as Album, Number(row.trackCount) || 0));
    return { items, total: Number(countRows[0]?.n) || 0, offset: query.offset, limit: query.limit };
  }

  async albumGet(id: string, userId: string, scope: IAccessScope) {
    const album = await this.albums.findOne({
      where: { id },
      relations: ['artist', 'tracks', 'tracks.files', 'tracks.artist'],
    });
    if (!album || !accessSees(scope, 'albums', id)) throw new NotFoundException('Album not found');
    // Tracks (and copies) only in a library this user can't see aren't listed.
    album.tracks = accessFilter(scope, 'tracks', album.tracks || [], (track) => track.id);
    for (const track of album.tracks) track.files = accessFilter(scope, 'files', track.files || [], (file) => file.id);
    const states = await this.states.find({ where: { userId, itemKind: ItemKind.TRACK } });
    const map = new Map(states.map((s) => [s.itemId, s]));
    const tracks = [...(album.tracks || [])].sort((a, b) => (a.discNumber || 0) - (b.discNumber || 0) || (a.trackNumber || 0) - (b.trackNumber || 0));
    const siblings = accessFilter(scope, 'albums', await this.albums.find({
      where: { artistId: album.artistId, id: Not(id) },
      relations: ['artist'],
      order: { year: 'DESC' },
      take: scope.all ? 12 : undefined,
    }), (row) => row.id).slice(0, 12);
    const firstFile = tracks.find((track) => track.files?.length)?.files?.[0];
    const siblingCounts = await this.albumTrackCounts(siblings.map((row) => row.id), scope);
    album.coverColor = await this.music.coverColorEnsure(album.id, album.coverPath, album.coverColor);
    return {
      ...this.albumCard(album, tracks.length),
      albumKindDetected: this.albumKindDetected(album, album.artist?.name || ''),
      albumKindOverride: isAlbumKind(album.kindOverride) ? album.kindOverride : null,
      movies: await this.albumMovies(album, scope),
      audioSummary: this.albumAudioSummary(firstFile),
      moreBy: siblings.map((row) => this.albumCard(row, siblingCounts.get(row.id) || 0)),
      tracks: tracks.map((track) => ({
        id: track.id,
        title: track.title,
        trackNumber: track.trackNumber,
        discNumber: track.discNumber,
        duration: track.duration,
        artistName: track.artist?.name || album.artist?.name || '',
        artistId: album.artistId,
        albumId: album.id,
        genre: track.genre || null,
        // The track's own embedded art when it has one, else the album cover.
        coverUrl: track.coverPath ? this.imageUrl(track.coverPath) : this.imageUrl(album.coverPath),
        coverColor: track.coverPath ? track.coverColor || null : album.coverColor || null,
        loudness: track.loudness ?? null,
        peak: track.truePeak ?? null,
        files: (track.files || []).map((file) => this.filePublic(file)),
        playback: this.playbackPublic(map.get(track.id)),
      })),
    };
  }

  async history(userId: string, scope: IAccessScope) {
    const rows = await this.states.find({ where: { userId }, order: { updatedAt: 'DESC' }, take: 200 });
    const items: Array<Record<string, unknown>> = [];
    for (const row of rows) {
      if (!this.stateVisible(row, scope)) continue;
      const hydrated = await this.historyItemHydrate(row, scope);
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
    const audio = body.itemKind === ItemKind.AUDIO;
    // Spoken audio: played at 95% or the last 30 s (radio shows end with a sign-off and silence).
    const watched = body.watched ?? (duration > 0 && (audio
      ? position / duration >= 0.95 || duration - position < 30
      : position / duration >= 0.9 || duration - position < 12));
    // A peek at something new (under MIN_PROGRESS_SECONDS, not finished) isn't kept: it would land
    // in Continue watching. Progress that already exists keeps updating. Audio: where you stopped
    // always counts (Continue listening is per collection).
    if (!row && !watched && body.itemKind !== ItemKind.TRACK && !audio && position < MIN_PROGRESS_SECONDS) return null;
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
      where: { movieId: IsNull(), episodeId: IsNull(), trackId: IsNull(), audioPartId: IsNull(), damageError: IsNull() },
      relations: ['libraryRoot'],
      order: { path: 'ASC' },
    });
    return files
      // Audio library files are indexed from their folders, not matched; recordings aren't a library.
      .filter((file) => file.libraryRoot?.kind !== LibraryKind.AUDIO && file.libraryRoot?.kind !== LibraryKind.RECORDINGS)
      .filter((file) => !kind || this.fileMatchKind(file) === kind)
      .map((file) => ({
        ...this.filePublic(file, true),
        libraryKind: file.libraryRoot?.kind || null,
        matchHint: this.matchHint(file),
      }));
  }

  async damagedList() {
    const unmarked = await this.files.find({
      where: { damageError: IsNull(), ffprobeJson: IsNull(), duration: IsNull(), videoCodec: IsNull() },
    });
    if (unmarked.length) {
      const now = new Date();
      for (const file of unmarked) {
        file.damageKind = 'probe';
        file.damageError = 'ffprobe could not read this file';
        file.damagedAt = now;
      }
      await this.files.save(unmarked);
    }
    const files = await this.files.find({
      where: { damageError: Not(IsNull()) },
      relations: ['libraryRoot'],
      order: { path: 'ASC' },
    });
    const coverRetryCount = await this.match.coverRetryCount();
    return {
      files: files.map((file) => ({
        ...this.filePublic(file, true),
        libraryKind: file.libraryRoot?.kind || null,
      })),
      coverRetryCount,
      /** Where deleted files go on the server: "Recycle Bin" (Windows) or "Trash". */
      trash: trashName(),
    };
  }

  /**
   * Damaged files only: moves each to the Recycle Bin / Trash and drops it from the library (with its
   * segments, and any title left without files). A file already gone from disk is just dropped;
   * one the OS won't move stays in both places and is reported back.
   */
  async damagedDelete(ids: string[]) {
    const wanted = [...new Set((Array.isArray(ids) ? ids : []).filter((id) => typeof id === 'string'))];
    if (!wanted.length) throw new BadRequestException('Pick the files to delete');
    const rows: MediaFile[] = [];
    for (let i = 0; i < wanted.length; i += 400) {
      rows.push(...await this.files.find({ where: { id: In(wanted.slice(i, i + 400)), damageError: Not(IsNull()) } }));
    }
    const onDisk = rows.filter((file) => fs.existsSync(file.path));
    const recycled = await trashSend(onDisk.map((file) => file.path));
    const failedById = new Map<string, string>();
    onDisk.forEach((file, index) => {
      const result = recycled[index];
      if (!result?.ok) failedById.set(file.id, result?.error || `Could not move to the ${trashName()}`);
    });
    const removed = rows.filter((file) => !failedById.has(file.id)).map((file) => file.id);
    await this.fileExtrasClear(removed);
    for (let i = 0; i < removed.length; i += 400) {
      await this.files.delete({ id: In(removed.slice(i, i + 400)) });
    }
    if (removed.length) {
      await this.emptyTitlesSweep();
      this.logger.log(`Deleted ${removed.length} damaged file(s): ${rows.filter((file) => removed.includes(file.id)).slice(0, 5).map((file) => path.basename(file.path)).join(', ')}${removed.length > 5 ? ', …' : ''}`);
    }
    return {
      removed,
      failed: rows
        .filter((file) => failedById.has(file.id))
        .map((file) => ({ id: file.id, basename: path.basename(file.path), error: failedById.get(file.id) as string })),
    };
  }

  /**
   * What deleting a movie from disk takes, for the confirm dialog and the delete itself: the
   * movie's own folder when it has one (subtitles, .nfo, artwork go with it), else just its video
   * files and their same-name sidecars (a library root or a folder shared with other titles).
   */
  async movieDeletePlan(id: string) {
    const movie = await this.movies.findOne({ where: { id }, relations: ['files'] });
    if (!movie) throw new NotFoundException('Movie not found');
    const files = movie.files || [];
    const roots = (await this.roots.find()).map((root) => path.resolve(root.path).toLowerCase());
    const byDir = new Map<string, MediaFile[]>();
    for (const file of files) byDir.set(path.dirname(file.path), [...(byDir.get(path.dirname(file.path)) || []), file]);

    const items: IMovieDeleteItem[] = [];
    /** Files already gone from disk: only their library rows go. */
    const missing: string[] = [];
    for (const [dir, list] of byDir) {
      const present = list.filter((file) => fs.existsSync(file.path));
      missing.push(...list.filter((file) => !present.includes(file)).map((file) => file.id));
      if (!present.length) continue;
      const key = path.resolve(dir).toLowerCase();
      // Never a library folder itself, or a folder holding one (a library nested in another).
      const insideRoot = roots.some((root) => key.startsWith(`${root}${path.sep}`))
        && !roots.some((root) => root === key || root.startsWith(`${key}${path.sep}`));
      // Anything else of the library in this folder (or below it): another title, an unmatched file.
      const [{ n: others }]: Array<{ n: number }> = insideRoot
        ? await this.files.query(
          `SELECT COUNT(*) AS n FROM media_files WHERE (path LIKE ? OR path LIKE ?) AND (movieId IS NULL OR movieId != ?)`,
          [`${dir}${path.sep}%`, `${dir}/%`, id],
        )
        : [{ n: 1 }];
      if (insideRoot && !Number(others)) {
        const inside = folderContents(dir, new Set(list.map((file) => file.path.toLowerCase())));
        items.push({
          path: dir,
          kind: 'folder',
          bytes: inside.bytes,
          fileCount: inside.files,
          fileIds: list.map((file) => file.id),
          contents: inside.list,
          otherCount: inside.others,
        });
        continue;
      }
      for (const file of present) {
        items.push({ path: file.path, kind: 'file', bytes: fs.statSync(file.path).size, fileCount: 1, fileIds: [file.id] });
        for (const sidecar of sidecarsOf(file.path)) {
          if (items.some((item) => item.path === sidecar)) continue;
          items.push({ path: sidecar, kind: 'file', bytes: fs.statSync(sidecar).size, fileCount: 1, fileIds: [] });
        }
      }
    }
    return {
      id: movie.id,
      title: movie.title,
      year: movie.year,
      items,
      missing,
      totalBytes: items.reduce((sum, item) => sum + item.bytes, 0),
      /** Where the files go on the server: "Recycle Bin" (Windows) or "Trash". */
      trash: trashName(),
    };
  }

  /**
   * Moves the movie's files (movieDeletePlan) to the Recycle Bin / Trash and removes the movie from
   * the library. Whatever it refuses stays, in the library too, and is reported.
   */
  async movieDelete(id: string) {
    const plan = await this.movieDeletePlan(id);
    const recycled = await trashSend(plan.items.map((item) => item.path));
    const failed: Array<{ path: string; error: string }> = [];
    const removed = new Set(plan.missing);
    plan.items.forEach((item, index) => {
      const result = recycled[index];
      if (result?.ok) item.fileIds.forEach((fileId) => removed.add(fileId));
      else failed.push({ path: item.path, error: result?.error || `Could not move to the ${trashName()}` });
    });
    const ids = [...removed];
    await this.fileExtrasClear(ids);
    for (let i = 0; i < ids.length; i += 400) await this.files.delete({ id: In(ids.slice(i, i + 400)) });
    // A movie with no files left goes, with its watch history and artwork.
    if (ids.length) await this.emptyTitlesSweep();
    const gone = !(await this.movies.findOne({ where: { id }, select: ['id'] }));
    this.logger.log(`Deleted ${plan.title} from disk: ${plan.items.filter((_, index) => recycled[index]?.ok).map((item) => item.path).join(', ') || 'nothing'}${failed.length ? ` (${failed.length} failed)` : ''}`);
    return { removed: gone, failed };
  }

  /** "File info": each version of a movie (that this user can see), as ffprobe described it at scan. */
  async movieFilesInfo(id: string, scope: IAccessScope) {
    const movie = await this.movies.findOne({ where: { id }, relations: ['files', 'files.libraryRoot'] });
    if (!movie || !accessSees(scope, 'movies', id)) throw new NotFoundException('Movie not found');
    return accessFilter(scope, 'files', movie.files || [], (file) => file.id)
      .sort((a, b) => (b.height || 0) - (a.height || 0) || Number(b.size) - Number(a.size))
      .map((file) => fileInfoOf(file));
  }

  async fileDiagnose(id: string) {
    const file = await this.files.findOne({ where: { id } });
    if (!file) throw new NotFoundException('File not found');
    const exists = fs.existsSync(file.path);
    const result = exists
      ? await this.ffmpeg.probeDiagnose(file.path)
      : { ok: false, command: '', stdout: '', stderr: '', parsed: null, error: 'File is missing on disk' };
    const format = result.parsed && typeof result.parsed === 'object' && 'format' in result.parsed
      ? (result.parsed as { format?: Record<string, unknown> }).format
      : undefined;
    return {
      ...this.filePublic(file, true),
      exists,
      ...result,
      formatName: typeof format?.format_name === 'string' ? format.format_name : null,
      formatDuration: format?.duration != null ? String(format.duration) : null,
    };
  }

  async fileOpen(id: string) {
    const file = await this.files.findOne({ where: { id } });
    if (!file) throw new NotFoundException('File not found');
    if (!fs.existsSync(file.path)) throw new NotFoundException('File is missing on disk');
    const [command, args] = openCommand(file.path);
    spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    return { ok: true };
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
    const linked = await this.fileLink(file, body);
    // The title the file was on before may have no files left now: remove it, or it stays empty.
    await this.emptyTitlesSweep();
    return linked;
  }

  private fileLink(file: MediaFile, body: { type: 'movie' | 'episode' | 'track'; tmdbId?: number; season?: number; episode?: number; releaseId?: string; title?: string }) {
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
    // Its movie / episode / track may have no files left now: remove it, or it stays in the library empty.
    await this.emptyTitlesSweep();
    return { ok: true };
  }

  // ---------- Fix match / Unmatch (title page ⋯ menu) ----------

  /**
   * Points a movie or show at another TMDB title. Same type: the title is repointed in place, or
   * merged into the library title that already has that TMDB id, so watch history, ratings and
   * intro / credits markers stay. Movie ↔ TV: its files are filed as the other type (history can't
   * carry over: a movie and an episode aren't the same thing). Returns where the title now lives.
   */
  async titleRematch(kind: 'movie' | 'series', id: string, body: { tmdbId?: number; as?: 'movie' | 'tv' }) {
    const tmdbId = Number(body?.tmdbId);
    if (!Number.isInteger(tmdbId) || tmdbId <= 0) throw new BadRequestException('Pick a title to match');
    const target = body?.as === 'tv' ? 'series' : body?.as === 'movie' ? 'movie' : kind;
    if (kind === 'movie') {
      const movie = await this.movies.findOne({ where: { id } });
      if (!movie) throw new NotFoundException('Movie not found');
      return target === 'movie' ? this.movieRepoint(movie, tmdbId) : this.movieToSeries(movie, tmdbId);
    }
    const show = await this.series.findOne({ where: { id } });
    if (!show) throw new NotFoundException('Show not found');
    return target === 'series' ? this.seriesRepoint(show, tmdbId) : this.seriesToMovie(show, tmdbId);
  }

  /** Every file of the title goes back to Unmatched; the title (and its watch history) is removed. */
  async titleUnmatch(kind: 'movie' | 'series', id: string) {
    if (kind === 'movie') {
      const movie = await this.movies.findOne({ where: { id } });
      if (!movie) throw new NotFoundException('Movie not found');
      const result = await this.files.update({ movieId: id }, { movieId: null });
      await this.states.delete({ itemKind: ItemKind.MOVIE, itemId: id });
      await this.movies.delete({ id });
      return { files: result.affected || 0 };
    }
    const show = await this.series.findOne({ where: { id } });
    if (!show) throw new NotFoundException('Show not found');
    const episodeIds = (await this.episodes.find({ where: { seriesId: id }, select: ['id'] })).map((row) => row.id);
    let files = 0;
    for (let i = 0; i < episodeIds.length; i += 400) {
      const chunk = episodeIds.slice(i, i + 400);
      files += (await this.files.update({ episodeId: In(chunk) }, { episodeId: null })).affected || 0;
      await this.states.delete({ itemKind: ItemKind.EPISODE, itemId: In(chunk) });
    }
    await this.titleSeriesDelete(id);
    return { files };
  }

  private titleDone(kind: 'movie' | 'series', row: { id: string; title: string; year?: number | null }) {
    return { kind, id: row.id, title: row.title, year: row.year ?? null };
  }

  private async movieRepoint(movie: Movie, tmdbId: number) {
    if (movie.tmdbId !== tmdbId) {
      const other = await this.movies.findOne({ where: { tmdbId } });
      if (other) {
        await this.files.update({ movieId: movie.id }, { movieId: other.id });
        await this.statesMove(ItemKind.MOVIE, movie.id, other.id);
        await this.movies.delete({ id: movie.id });
        return this.titleDone('movie', other);
      }
      movie.tmdbId = tmdbId;
    }
    // Saved only if TMDB answers, so a failed lookup leaves the old match in place.
    return this.titleDone('movie', await this.match.movieRefresh(movie));
  }

  private async seriesRepoint(show: Series, tmdbId: number) {
    if (show.tmdbId === tmdbId) return this.titleDone('series', await this.match.seriesRefresh(show));
    const other = await this.series.findOne({ where: { tmdbId } });
    if (other) {
      // Every episode moves to the same season / episode number of the show already in the library.
      const seasons = await this.seasons.find({ where: { seriesId: show.id }, relations: ['episodes', 'episodes.files'] });
      for (const season of seasons) {
        for (const episode of season.episodes || []) {
          let moved: Episode | null = null;
          for (const file of episode.files || []) moved = await this.match.episodeLink(file, tmdbId, season.seasonNumber, episode.episodeNumber);
          if (!moved) continue;
          await this.statesMove(ItemKind.EPISODE, episode.id, moved.id);
          await this.files.query('UPDATE media_segments SET episodeId = ? WHERE episodeId = ?', [moved.id, episode.id]);
        }
      }
      await this.titleSeriesDelete(show.id);
      return this.titleDone('series', other);
    }
    show.tmdbId = tmdbId;
    const saved = await this.match.seriesRefresh(show);
    await this.match.seriesEpisodesRefresh(saved);
    return this.titleDone('series', saved);
  }

  private async movieToSeries(movie: Movie, tmdbId: number) {
    const files = await this.files.find({ where: { movieId: movie.id } });
    const numbered = files.map((file) => ({ file, parsed: mediaPathParse(file.path) }));
    const unknown = numbered.find((row) => row.parsed?.kind !== 'episode');
    if (unknown) {
      throw new BadRequestException(`Can't tell the season and episode from "${path.basename(unknown.file.path)}". Unmatch it and match the episode from Unmatched instead.`);
    }
    let episode: Episode | null = null;
    for (const row of numbered) {
      if (row.parsed?.kind !== 'episode') continue;
      episode = await this.match.episodeLink(row.file, tmdbId, row.parsed.season, row.parsed.episode);
    }
    await this.states.delete({ itemKind: ItemKind.MOVIE, itemId: movie.id });
    await this.movies.delete({ id: movie.id });
    const show = episode ? await this.series.findOne({ where: { id: episode.seriesId } }) : null;
    if (!show) throw new BadRequestException('This movie has no files to match');
    return this.titleDone('series', show);
  }

  private async seriesToMovie(show: Series, tmdbId: number) {
    const episodes = await this.episodes.find({ where: { seriesId: show.id }, relations: ['files'] });
    let movie: Movie | null = null;
    for (const episode of episodes) {
      for (const file of episode.files || []) movie = await this.match.movieLink(file, tmdbId);
    }
    if (!movie) throw new BadRequestException('This show has no files to match');
    const ids = episodes.map((row) => row.id);
    for (let i = 0; i < ids.length; i += 400) {
      await this.states.delete({ itemKind: ItemKind.EPISODE, itemId: In(ids.slice(i, i + 400)) });
    }
    await this.titleSeriesDelete(show.id);
    return this.titleDone('movie', movie);
  }

  /** Removes a show with its seasons and episodes (explicitly: SQLite may not enforce cascades). */
  private async titleSeriesDelete(seriesId: string) {
    await this.episodes.delete({ seriesId });
    await this.seasons.delete({ seriesId });
    await this.series.delete({ id: seriesId });
  }

  /** Moves watch history from one title to another; where both exist, keeps "watched" and the newer position. */
  private async statesMove(kind: ItemKind, fromId: string, toId: string) {
    if (fromId === toId) return;
    const rows = await this.states.find({ where: { itemKind: kind, itemId: fromId } });
    for (const row of rows) {
      const there = await this.states.findOne({ where: { userId: row.userId, itemKind: kind, itemId: toId } });
      if (!there) {
        await this.states.update({ id: row.id }, { itemId: toId });
        continue;
      }
      const newer = new Date(row.updatedAt).getTime() > new Date(there.updatedAt).getTime();
      await this.states.update({ id: there.id }, {
        watched: there.watched || row.watched,
        ...(newer ? { positionSeconds: row.positionSeconds, durationSeconds: row.durationSeconds, updatedAt: row.updatedAt } : {}),
      });
      await this.states.delete({ id: row.id });
    }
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
    /** Albums: a type set by hand; null goes back to the detected one. */
    albumKind?: AlbumKind | null;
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
    if (body.albumKind !== undefined) {
      if (body.albumKind !== null && !isAlbumKind(body.albumKind)) throw new BadRequestException('Unknown album type');
      album.kindOverride = body.albumKind;
    }
    const saved = await this.albums.save(album);
    // A new title or artist can change the detected type.
    await albumKindsRefresh(this.albums, [album.id]);
    return saved;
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
    if (body.tmdbPath) {
      saved = body.slot === 'backdrop' ? await this.tmdb.backdropDownload(body.tmdbPath, dest) : await this.tmdb.imageDownload(body.tmdbPath, dest);
    }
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

  async search(query: string, userId: string, scope: IAccessScope) {
    const q = `%${query.trim().toLowerCase()}%`;
    if (!query.trim()) return { movies: [], series: [], albums: [] };
    // With hidden libraries: the first 24 visible matches, not the first 24 minus hidden ones.
    const take = scope.all ? 24 : 500;
    const movies = accessFilter(scope, 'movies', await this.movies.createQueryBuilder('m')
      .where('lower(m.title) like :q', { q })
      .orderBy('m.title', 'ASC')
      .take(take)
      .getMany(), (row) => row.id).slice(0, 24);
    const series = accessFilter(scope, 'series', await this.series.createQueryBuilder('s')
      .where('lower(s.title) like :q', { q })
      .orderBy('s.title', 'ASC')
      .take(take)
      .getMany(), (row) => row.id).slice(0, 24);
    const albums = accessFilter(scope, 'albums', await this.albums.createQueryBuilder('a')
      .leftJoinAndSelect('a.artist', 'artist')
      .where('lower(a.title) like :q OR lower(artist.name) like :q', { q })
      .orderBy('a.title', 'ASC')
      .take(take)
      .getMany(), (row) => row.id).slice(0, 24);
    const states = await this.states.find({ where: { userId, itemKind: ItemKind.MOVIE } });
    const map = new Map(states.map((row) => [row.itemId, row]));
    const albumCounts = await this.albumTrackCounts(albums.map((album) => album.id), scope);
    return {
      movies: movies.map((movie) => this.movieCard(movie, map.get(movie.id))),
      series: series.map((row) => this.seriesCard(row)),
      albums: albums.map((album) => this.albumCard(album, albumCounts.get(album.id) || 0)),
    };
  }

  /** `<data>/images/<kind>/<id>/<file>`; 404 for anything that isn't a cached image (including `..` tricks). */
  imagePath(kind: string, id: string, file: string): string {
    const dest = imagePathResolve(path.join(dataDirEnsure(), 'images'), kind, id, file);
    if (!dest || !fs.existsSync(dest) || !fs.statSync(dest).isFile()) throw new NotFoundException('Image not found');
    return dest;
  }

  /** A playback state's title is one this user can see. */
  private stateVisible(row: PlaybackState, scope: IAccessScope) {
    if (row.itemKind === ItemKind.MOVIE) return accessSees(scope, 'movies', row.itemId);
    if (row.itemKind === ItemKind.EPISODE) return accessSees(scope, 'episodes', row.itemId);
    if (row.itemKind === ItemKind.TRACK) return accessSees(scope, 'tracks', row.itemId);
    return true;
  }

  private async continueWatching(userId: string, scope: IAccessScope) {
    const rows = await this.states.find({
      where: { userId, watched: false, itemKind: Not(In([ItemKind.TRACK, ItemKind.AUDIO, ItemKind.RECORDING])) },
      order: { updatedAt: 'DESC' },
      take: 24,
    });
    const items: Array<Record<string, unknown>> = [];
    for (const row of rows) {
      if (row.itemKind === ItemKind.TRACK || row.positionSeconds < MIN_PROGRESS_SECONDS) continue;
      if (!this.stateVisible(row, scope)) continue;
      const hydrated = await this.historyItemHydrate(row, scope);
      if (hydrated) items.push(hydrated);
    }
    return items;
  }

  private async historyItemHydrate(row: PlaybackState, scope: IAccessScope) {
    // Resume / play a copy this user may stream (a title can have one in a hidden library).
    const visibleFiles = (files?: MediaFile[]) => accessFilter(scope, 'files', files || [], (file) => file.id);
    if (row.itemKind === ItemKind.MOVIE) {
      const movie = await this.movies.findOne({ where: { id: row.itemId }, relations: ['files'] });
      if (!movie) return null;
      movie.files = visibleFiles(movie.files);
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
        rating: movie.listRating,
        runtime: movie.listRuntime,
        overview: movie.overview,
      };
    }
    if (row.itemKind === ItemKind.EPISODE) {
      const episode = await this.episodes.findOne({
        where: { id: row.itemId },
        relations: ['series', 'season', 'files'],
      });
      if (!episode) return null;
      episode.files = visibleFiles(episode.files);
      const runtime = episode.files?.[0]?.duration ? Math.round(episode.files[0].duration / 60) : episode.series?.listRuntime ?? null;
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
        rating: episode.series?.listRating ?? null,
        runtime,
        overview: episode.overview,
        seasonNumber: episode.season?.seasonNumber || 0,
        episodeNumber: episode.episodeNumber,
        episodeTitle: episode.title,
      };
    }
    if (row.itemKind !== ItemKind.TRACK) return null;
    const track = await this.tracks.findOne({ where: { id: row.itemId }, relations: ['album', 'artist', 'files'] });
    if (!track) return null;
    track.files = visibleFiles(track.files);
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
      if (raw.mnScoresCheckedAt) next.mnScoresCheckedAt = raw.mnScoresCheckedAt;
      row.providerJson = JSON.stringify(next);
      if (detail.overview && !row.overview) row.overview = detail.overview;
      if (kind === 'movie') await this.movies.save(row as Movie);
      else await this.series.save(row as Series);
    } catch {
      /* keep the stored JSON if TMDB is unavailable */
    }
  }

  /**
   * Looks up missing ratings in the background, so a detail page never waits on the rating sites:
   * it answers with the stored scores, and new ones show on the next visit. Re-reads the row so a
   * stale copy is never saved; one lookup per title at a time.
   */
  private ratingsRefreshLater(kind: 'movie' | 'tv', id: string): Promise<boolean> {
    const key = `${kind}:${id}`;
    const running = this.ratingsInflight.get(key);
    if (running) return running;
    const job = (async () => {
      try {
        const row = kind === 'movie'
          ? await this.movies.findOne({ where: { id } })
          : await this.series.findOne({ where: { id } });
        if (row) await this.ratingsEnsure(row, kind);
        return true;
      } catch (err) {
        // Not stored: the title is looked up again on the next visit / backfill round.
        this.logger.debug(`Ratings refresh ${key} failed: ${err instanceof Error ? err.message : err}`);
        return !(err instanceof RatingsUnavailableError);
      }
    })().finally(() => this.ratingsInflight.delete(key));
    this.ratingsInflight.set(key, job);
    return job;
  }

  /**
   * One-time: re-downloads backdrops saved at TMDB's w780 at full size (see
   * TmdbService.backdropDownload). Only files exactly 780 px wide are replaced, so uploads and
   * images picked from a URL stay. A file that fails is retried on the next startup; once all are
   * done a marker in the data folder stops the pass for good.
   */
  private async backdropsUpgrade() {
    const marker = path.join(dataDirEnsure(), BACKDROPS_UPGRADE_DONE);
    if (this.destroyed || fs.existsSync(marker)) return;
    const started = Date.now();
    let upgraded = 0;
    let failed = 0;
    try {
      const pick = (table: 'movies' | 'series') => `
        SELECT backdropPath, json_extract(providerJson, '$.backdrop_path') AS tmdbPath FROM ${table}
         WHERE backdropPath IS NOT NULL AND json_valid(providerJson) AND json_extract(providerJson, '$.backdrop_path') IS NOT NULL`;
      const rows: Array<{ backdropPath: string; tmdbPath: string }> = [
        ...(await this.movies.query(pick('movies'))),
        ...(await this.series.query(pick('series'))),
      ];
      const needs: typeof rows = [];
      for (const row of rows) {
        const file = path.join(dataDirEnsure(), 'images', row.backdropPath);
        if (!fs.existsSync(file)) continue;
        try {
          if ((await sharp(file).metadata()).width === BACKDROP_OLD_WIDTH) needs.push(row);
        } catch {
          /* unreadable: leave it */
        }
      }
      if (needs.length) this.logger.log(`Backdrops: downloading ${needs.length} at full size`);
      for (let at = 0; at < needs.length; at += BACKDROPS_UPGRADE_BATCH) {
        if (this.destroyed) return;
        const saved = await Promise.all(
          needs.slice(at, at + BACKDROPS_UPGRADE_BATCH).map((row) => this.tmdb.backdropDownload(row.tmdbPath, row.backdropPath)),
        );
        for (const ok of saved) ok ? upgraded++ : failed++;
      }
      if (needs.length) this.logger.log(`Backdrops: ${upgraded} at full size, ${failed} failed (${Math.round((Date.now() - started) / 1000)}s)`);
      if (!failed) fs.writeFileSync(marker, new Date().toISOString());
    } catch (err) {
      this.logger.warn(`Backdrop upgrade stopped after ${upgraded}: ${err instanceof Error ? err.message : err}`);
    }
  }

  /**
   * Fills in ratings for every show and movie that has none yet (no IMDb score, not checked in the
   * last 30 days), slowly, so first visits are fast too. Runs after startup, then daily.
   */
  private async ratingsBackfill() {
    if (this.ratingsBackfillRunning || this.destroyed) return;
    this.ratingsBackfillRunning = true;
    let done = 0;
    let retrySoon = false;
    try {
      const since = Date.now() - RATINGS_RECHECK_MS;
      const needs = (table: 'movies' | 'series') => `
        SELECT id FROM ${table}
         WHERE tmdbId IS NOT NULL
           AND CASE WHEN json_valid(providerJson) THEN
                 NOT EXISTS (SELECT 1 FROM json_each(providerJson, '$.mnScores') j WHERE json_extract(j.value, '$.src') = 'IMDb')
                 AND COALESCE(json_extract(providerJson, '$.mnScoresCheckedAt'), 0) < ?
               ELSE 0 END`;
      const shows: Array<{ id: string }> = await this.series.query(needs('series'), [since]);
      const films: Array<{ id: string }> = await this.movies.query(needs('movies'), [since]);
      const queue = [
        ...shows.map((row) => ({ kind: 'tv' as const, id: row.id })),
        ...films.map((row) => ({ kind: 'movie' as const, id: row.id })),
      ];
      for (const item of queue) {
        if (this.destroyed) return;
        if (!(await this.ratingsRefreshLater(item.kind, item.id))) {
          // Rating sites unreachable: stop and try again in an hour rather than burn the list.
          this.logger.warn(`Ratings backfill paused after ${done}: rating sites not reachable`);
          retrySoon = true;
          return;
        }
        done += 1;
        await new Promise((resolve) => setTimeout(resolve, RATINGS_BACKFILL_STEP_MS));
      }
      if (queue.length) this.logger.log(`Ratings backfill: looked up ${done} title(s) (${shows.length} shows, ${films.length} movies)`);
    } catch (err) {
      this.logger.warn(`Ratings backfill stopped after ${done}: ${err instanceof Error ? err.message : err}`);
    } finally {
      this.ratingsBackfillRunning = false;
      if (!this.destroyed) {
        this.ratingsTimer = setTimeout(() => void this.ratingsBackfill(), retrySoon ? RATINGS_BACKFILL_RETRY_MS : RATINGS_BACKFILL_EVERY_MS);
      }
    }
  }

  private async ratingsEnsure(row: Movie | Series, kind: 'movie' | 'tv') {
    let raw: Record<string, any> = {};
    try { raw = row.providerJson ? JSON.parse(row.providerJson) : {}; } catch { raw = {}; }
    const tmdbScore = Number(raw.vote_average) || null;
    const cached = this.ratings.parseCached(row.providerJson);
    if (!this.ratings.needsRefresh(cached, tmdbScore)) return;
    // Looked up recently and still incomplete (e.g. no IMDb rating exists): don't make every visit
    // wait on the rating sites again; the stored result is used until the next recheck.
    const checkedAt = Number(raw.mnScoresCheckedAt) || 0;
    if (Date.now() - checkedAt < RATINGS_RECHECK_MS) return;
    let imdbId = this.ratings.imdbIdFrom(row.providerJson);
    if (!imdbId && row.tmdbId) {
      try {
        const ids = await this.tmdb.externalIds(kind, row.tmdbId);
        imdbId = ids?.imdb_id || null;
      } catch (err) {
        // TMDB doesn't know the title: no IMDb id. Anything else (offline, no key): don't store.
        if (!(err instanceof Error && /^TMDB 404\b/.test(err.message))) {
          throw new RatingsUnavailableError(err instanceof Error ? err.message : String(err));
        }
        imdbId = null;
      }
    }
    const scores = await this.ratings.scoresGet({ imdbId, kind, tmdbScore, cached });
    // Stored even when nothing was found, with the check time, so the next visit is instant.
    row.providerJson = this.ratings.mergeInto(row.providerJson, scores.length ? scores : cached, Date.now());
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

  /** remoteImages: cast photos as TMDB URLs (a title we haven't downloaded art for). */
  private providerPublic(json: string | null | undefined, { remoteImages = false } = {}) {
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
      creatorLinks: [] as Array<{ id: number | null; name: string }>,
      directorLinks: [] as Array<{ id: number | null; name: string }>,
      composers: [] as Array<{ id: number | null; name: string }>,
      cast: [] as Array<{ id: number | null; name: string; role: string; photoUrl: string | null }>,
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
          id: personId || null,
          name: row.name || '',
          role: row.character || row.roles?.[0]?.character || '',
          photoUrl: remoteImages
            ? (row.profile_path ? `https://image.tmdb.org/t/p/w185${row.profile_path}` : null)
            : personId ? this.imageUrlIfExists(this.tmdb.castImagePath(personId)) : null,
        };
      }).filter((row: { name: string }) => row.name);
      const unique = (rows: string[]) => [...new Set(rows.filter(Boolean))];
      const directors = unique(crew.filter((row: { job?: string }) => row.job === 'Director').map((row: { name?: string }) => row.name || ''));
      const creators = unique([
        ...(Array.isArray(raw.created_by) ? raw.created_by.map((row: { name?: string }) => row.name || '') : []),
        ...crew.filter((row: { job?: string }) => row.job === 'Creator').map((row: { name?: string }) => row.name || ''),
      ]);
      const writers = unique(crew.filter((row: { job?: string }) => row.job === 'Writer' || row.job === 'Screenplay').map((row: { name?: string }) => row.name || ''));
      const { creatorLinks, directorLinks, composers } = titleCrewLinks(raw);
      const trailer = (raw.videos?.results as Array<{ site?: string; type?: string; key?: string }> | undefined)
        ?.find((row) => row.site === 'YouTube' && (row.type === 'Trailer' || row.type === 'Teaser') && row.key);
      const cachedScores = Array.isArray(raw.mnScores) ? raw.mnScores : [];
      const scores = cachedScores.length
        ? cachedScores
        : (score ? [{ src: 'TMDB', value: `${Math.round(score * 10)}%`, tip: 'TMDB user score' }] : []);
      return {
        genres, runtime, rating, score, scores, studios, releaseDate, directors, directorLinks, creators, creatorLinks, writers, composers, cast,
        trailerKey: trailer?.key || null,
        status: raw.status || null,
        endYear: Number.isFinite(lastAir) ? lastAir : null,
      };
    } catch {
      return empty;
    }
  }

  /** Tracks per album; with hidden libraries, only the tracks this user can see. */
  private async albumTrackCounts(albumIds: string[], scope: IAccessScope) {
    if (!albumIds.length) return new Map<string, number>();
    if (!scope.all) {
      const rows = await this.tracks.createQueryBuilder('t')
        .select('t.id', 'id')
        .addSelect('t.albumId', 'albumId')
        .where('t.albumId IN (:...ids)', { ids: albumIds })
        .getRawMany<{ id: string; albumId: string }>();
      const seen = new Map<string, number>();
      for (const row of accessFilter(scope, 'tracks', rows, (track) => track.id)) seen.set(row.albumId, (seen.get(row.albumId) || 0) + 1);
      return seen;
    }
    const counts = await this.tracks.createQueryBuilder('t')
      .select('t.albumId', 'albumId')
      .addSelect('COUNT(*)', 'n')
      .where('t.albumId IN (:...ids)', { ids: albumIds })
      .groupBy('t.albumId')
      .getRawMany<{ albumId: string; n: string }>();
    return new Map(counts.map((row) => [row.albumId, Number(row.n)]));
  }

  private albumCard(album: Album, trackCount = 0) {
    const artistName = album.artist?.name || '';
    return {
      id: album.id,
      title: album.title,
      year: album.year,
      artistName,
      artistId: album.artistId,
      coverUrl: this.imageUrl(album.coverPath),
      coverColor: album.coverColor || null,
      trackCount,
      albumKind: this.albumKindOf(album, artistName),
      createdAt: album.createdAt ? new Date(album.createdAt).toISOString() : undefined,
    };
  }

  /** Detected type (albums.kind), falling back to title / artist rules until the refresh has run. */
  private albumKindDetected(album: Album, artistName: string): AlbumKind {
    return isAlbumKind(album.kind) ? album.kind : albumKindInfer({ title: album.title, artistName });
  }

  private albumKindOf(album: Album, artistName: string): AlbumKind {
    return isAlbumKind(album.kindOverride) ? album.kindOverride : this.albumKindDetected(album, artistName);
  }

  private albumAudioSummary(file?: MediaFile | null) {
    if (!file) return null;
    let codecs: string[] = [];
    try { codecs = file.audioCodecs ? JSON.parse(file.audioCodecs) : []; } catch { codecs = []; }
    const codec = (codecs[0] || path.extname(file.path).replace('.', '') || 'audio').toUpperCase();
    const mb = file.size ? Math.max(1, Math.round(file.size / (1024 * 1024))) : null;
    return mb ? `${codec} · ${mb} MB` : codec;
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
      damageKind: file.damageKind,
      damageError: file.damageError,
      damagedAt: file.damagedAt,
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
    if (kind !== 'music' && isGenericFile(file.path)) {
      // "C.O.P.S/Volume 1/DISC 1.mp4": search by the show / movie folder instead of "DISC 1".
      const folder = showContextFromAncestors(file.path);
      return {
        type: kind,
        title: folder.title || path.parse(file.path).name,
        year: folder.year,
        season: null as number | null,
        episode: null as number | null,
        generic: true,
      };
    }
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
    // Fingerprint and audio caches are kept (named by content): a re-added file reuses them, and
    // segment detection prunes caches of content gone for a month.
  }

  /** Titles with no files left (shared with the scanner, see TitleSweepService). */
  private emptyTitlesSweep() {
    return this.sweep.run();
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


/** API types shared by web/, kageamp/ and kage-mobile/. Keep this file free of DOM and React Native specifics. */
export type UserRole = 'admin' | 'member';
/** `recording`: a Live TV recording's file (itemId is the file id). */
export type ItemKind = 'movie' | 'episode' | 'track' | 'audio' | 'recording';
export type LibraryKind = 'movie' | 'tv' | 'music' | 'mixed' | 'audio';

export interface IUser {
  id: string;
  username: string;
  role: UserRole;
}

export interface IPlayback {
  positionSeconds: number;
  durationSeconds: number;
  watched: boolean;
  updatedAt: string | null;
}

export interface IMatchHint {
  type: 'movie' | 'tv' | 'music';
  title: string;
  year: number | null;
  season: number | null;
  episode: number | null;
  /** The file's own name holds no title ("DISC 1.mp4"): never auto-matched; `title` is its folder's. */
  generic?: boolean;
}

export interface IAudioTrack {
  index: number;
  streamIndex: number;
  language: string | null;
  title: string | null;
  codec: string;
  channels: number | null;
  channelLayout: string | null;
  isDefault: boolean;
}

export interface IMediaFile {
  id: string;
  basename: string;
  folder: string;
  path?: string;
  size: number;
  duration: number | null;
  videoCodec: string | null;
  audioCodecs: string[];
  audioTracks?: IAudioTrack[];
  width: number | null;
  height: number | null;
  hdrKind: string;
  movieId: string | null;
  episodeId: string | null;
  trackId: string | null;
  damageKind?: string | null;
  damageError?: string | null;
  damagedAt?: string | null;
  libraryKind?: LibraryKind | null;
  matchHint?: IMatchHint;
}

export interface IPlayVersion {
  id: string;
  name: string;
  short: string;
  edition?: string;
  detail: string;
  size: string;
  direct: boolean;
}

export interface ICastMember {
  /** TMDB person id: links to the person page (/people/:id). */
  id?: number | null;
  name: string;
  role: string;
  photoUrl?: string | null;
}

/** A crew credit that links to the person page (/people/:id) when TMDB gave an id. */
export interface IPersonLink {
  id: number | null;
  name: string;
}

/** /api/tmdb/movies/:id: a movie page from TMDB, or where it is when it's in the library. */
export type ITmdbMovieDetail = { libraryId: string } | (IMovieCard & { libraryId: null });

/** /api/tmdb/tv/:id: a show page from TMDB (no seasons), or where it is when it's in the library. */
export type ITmdbSeriesDetail = { libraryId: string } | (ISeriesCard & { libraryId: null });

/** A TMDB page's "More like this" card (not in the library): opens that title's TMDB page. */
export interface ITmdbTitleCard {
  tmdbId: number;
  title: string;
  year: number | null;
  posterUrl: string | null;
}

/** What one person did in one title. */
export interface IPersonRole {
  /** Character name(s), e.g. "Neo" or "Maya / Mentor"; '' for crew-only or unnamed parts. */
  character: string;
  /** Crew jobs, e.g. ["Director", "Writer"]. */
  jobs: string[];
  /** TV: episodes they're credited in (0 = unknown / movie). */
  episodes: number;
}

/** A library title one person worked on. */
export interface IPersonLibraryTitle extends IPersonRole {
  kind: 'movie' | 'show';
  id: string;
  title: string;
  year: number | null;
  posterUrl: string | null;
  watched: boolean;
  progress: number;
  unwatchedCount: number;
}

/** One title of the person's TMDB filmography; libraryId is set when it's in the library. */
export interface IPersonCredit extends IPersonRole {
  kind: 'movie' | 'show';
  tmdbId: number;
  title: string;
  year: number | null;
  /** Our poster when in the library, else a TMDB URL. */
  posterUrl: string | null;
  libraryId: string | null;
}

/** Person page: TMDB profile, their titles in the library, and their full filmography. */
export interface IPersonDetail {
  tmdbId: number;
  name: string;
  photoUrl: string | null;
  knownFor: string | null;
  alsoKnownAs: string[];
  biography: string;
  birthday: string | null;
  deathday: string | null;
  placeOfBirth: string | null;
  imdbId: string | null;
  /** In the library, newest first. */
  titles: IPersonLibraryTitle[];
  /** Every credit (talk-show style appearances left out), newest first. */
  filmography: IPersonCredit[];
  /** TMDB was unreachable: built from the library's stored credits only. */
  offline?: boolean;
}

export interface ITitleScore {
  src: string;
  value: string;
  tip: string;
}

export type SearchKind = 'movie' | 'show' | 'episode' | 'album' | 'artist' | 'track' | 'person';

export interface ISearchItem {
  kind: SearchKind;
  id: string;
  title: string;
  meta: string;
  imageUrl: string | null;
  href: string;
}

export interface ISearchGroup {
  total: number;
  items: ISearchItem[];
}

/** GET /api/search/quick: top-bar search, ranked and grouped (≤12 items per group). */
export interface ISearchQuickResult {
  q: string;
  movies: ISearchGroup;
  shows: ISearchGroup;
  episodes: ISearchGroup;
  music: ISearchGroup;
  people: ISearchGroup;
}

export interface IFacetCount {
  value: string;
  n: number;
}

export type MovieBrowseStatus = 'all' | 'unwatched' | 'progress' | 'watched';

export interface IMovieBrowseFacets {
  status: Record<MovieBrowseStatus, number>;
  genres: IFacetCount[];
  decades: IFacetCount[];
  ratings: IFacetCount[];
  quality: IFacetCount[];
  letters: IFacetCount[];
}

/** GET /api/movies/browse: one page of small cards; facets only when requested (facets=1). */
export interface IMovieBrowsePage {
  items: IMovieCard[];
  total: number;
  libraryTotal: number;
  offset: number;
  limit: number;
  facets?: IMovieBrowseFacets;
}

export interface IMovieCard {
  id: string;
  title: string;
  year: number | null;
  /** Detail page only: the TMDB title it's matched to (Fix match). */
  tmdbId?: number | null;
  posterUrl: string | null;
  playback?: IPlayback;
  watched?: boolean;
  overview?: string;
  backdropUrl?: string | null;
  files?: IMediaFile[];
  createdAt?: string;
  genres?: string[];
  runtime?: number | null;
  rating?: string | null;
  score?: number | null;
  scores?: ITitleScore[];
  quality?: string | null;
  hdr?: string | null;
  studios?: string[];
  releaseDate?: string | null;
  directors?: string[];
  /** Detail pages: the directors with their TMDB person ids, for links. */
  directorLinks?: IPersonLink[];
  creators?: string[];
  writers?: string[];
  /** Score composer(s), from TMDB's crew. */
  composers?: IPersonLink[];
  cast?: ICastMember[];
  trailerKey?: string | null;
  /** Movie detail only: soundtracks in the music library that name this movie. */
  soundtracks?: IMovieSoundtrack[];
  /** Movie detail only: its TMDB collection (the row itself comes from /collection). */
  collection?: { id: number; name: string } | null;
  /** "More like this" only: why it was picked ("Recommended", "Same director", "Desert · Epic"). */
  reason?: string;
}

/** One film of a movie's collection; `id` is null for a film that isn't in the library. */
export interface IMovieCollectionItem {
  id: string | null;
  tmdbId: number | null;
  title: string;
  year: number | null;
  /** YYYY-MM-DD; '' when TMDB has no date yet. */
  releaseDate: string;
  /** Library art, or TMDB's poster for a film that isn't in the library. */
  posterUrl: string | null;
  owned: boolean;
  /** The movie whose page this is. */
  current: boolean;
  watched: boolean;
  /** 0-1 for a film part-way watched. */
  progress: number;
}

/** GET /api/movies/:id/collection: the TMDB collection in release order (null when none). */
export interface IMovieCollection {
  id: number;
  name: string;
  ownedCount: number;
  items: IMovieCollectionItem[];
}

/**
 * How well an online soundtrack album fits the movie. match: its album (by its music crew, or a
 * compilation named for it and out that year); other: by its composer, for another film; weak:
 * names the film, nothing else fits.
 */
export type SoundtrackGrade = 'match' | 'other' | 'weak';

/** A soundtrack album found online (Deezer, a YouTube playlist, or only named by Wikidata), not in the library. */
export interface IOnlineSoundtrack {
  /** "dz:<deezer id>", "yt:<playlist id>", or "wd:<n>" for an album only Wikidata names. */
  id: string;
  source: 'deezer' | 'youtube' | 'wikidata';
  /** Null: not a Deezer album (YouTube playlist, or a name only). */
  deezerId: number | null;
  /** YouTube source: the playlist, and who uploaded it. */
  youtubePlaylistId: string | null;
  uploader: string | null;
  /** A fan's upload, not the label's / artist's own release. */
  unofficial: boolean;
  title: string;
  artist: string;
  year: number | null;
  coverUrl: string | null;
  trackCount: number;
  /** Seconds. */
  duration: number;
  /** id: Deezer track id, for its 30 s preview (/api/soundtracks/preview/:id); youtubeId: its YouTube video. */
  tracks: Array<{ id: number | null; youtubeId: string | null; title: string; artist: string; duration: number }>;
  /** The album on Deezer / the playlist on YouTube Music. */
  url: string | null;
  grade: SoundtrackGrade;
  /** By the film's composer / music crew. */
  byComposer: boolean;
  /** Why it may be the wrong album ("Artist is Koti, the composer is Graeme Revell"). */
  reasons: string[];
}

/** One track of a music download from YouTube (music-download.service). */
export interface IMusicDownloadItem {
  id: string;
  status: 'queued' | 'searching' | 'downloading' | 'done' | 'failed';
  title: string;
  artist: string;
  trackNumber: number;
  discNumber: number;
  /** Seconds. */
  duration: number;
  youtubeId: string | null;
  youtubeTitle: string | null;
  error: string | null;
}

/** An album (or track) requested from YouTube, with its tracks. */
export interface IMusicDownloadGroup {
  /** "dz-album:<deezer id>". */
  groupId: string;
  title: string;
  artist: string;
  coverUrl: string | null;
  target: 'soundtrack' | 'music';
  /** Where the files go. */
  folder: string;
  total: number;
  done: number;
  failed: number;
  /** Queued or in progress. */
  pending: number;
  active: boolean;
  createdAt: string;
  items: IMusicDownloadItem[];
}

/**
 * Why the music download queue stopped (tracks stay queued): unreachable = the downloader isn't
 * running (resumes by itself when it's back); outdated = YouTube refuses its yt-dlp (rebuild the
 * container); blocked = bot check / rate limit; storage = the library drive can't be written.
 */
export interface IMusicDownloadPause {
  kind: 'unreachable' | 'outdated' | 'blocked' | 'storage';
  message: string;
  /** ISO time. */
  since: string;
  autoResume: boolean;
}

/** GET /api/music-downloads. */
export interface IMusicDownloads {
  paused: IMusicDownloadPause | null;
  /** The youtube-downloader service answers. */
  downloaderOk: boolean;
  downloaderUrl: string;
  groups: IMusicDownloadGroup[];
}

/** GET /api/movies/:id/soundtracks/online, /api/tmdb/movies/:id/soundtracks (null: none / library has it). */
export interface IOnlineSoundtrackResult {
  /** The album shown; null when nothing fits well enough to show. */
  chosen: IOnlineSoundtrack | null;
  /** Everything found, best first ("Choose a different album"). */
  candidates: IOnlineSoundtrack[];
  /** The film it's for (searches when nothing was found). */
  film: { title: string; year: number | null };
  /** The film's (first) composer, for "Matches composer · …". */
  composer: string | null;
  /** Picked by a person rather than automatically. */
  picked: boolean;
  /** A person said the shown album is right: no mismatch warning. */
  confirmed: boolean;
  /** Hidden for this title. */
  hidden: boolean;
}

/** One soundtrack on a movie page; a multi-disc one stored as "… CD1" / "… CD2" albums is one entry. */
export interface IMovieSoundtrack {
  /** Album title, without the disc marker when discs were combined. */
  title: string;
  /** Its albums, in disc order (usually one). */
  albums: IAlbumCard[];
}

export interface ISeriesCard {
  id: string;
  title: string;
  year: number | null;
  /** Detail page only: the TMDB title it's matched to (Fix match). */
  tmdbId?: number | null;
  posterUrl: string | null;
  overview?: string;
  backdropUrl?: string | null;
  seasons?: ISeason[];
  genres?: string[];
  rating?: string | null;
  score?: number | null;
  scores?: ITitleScore[];
  quality?: string | null;
  unwatchedCount?: number;
  episodeCount?: number;
  seasonCount?: number;
  cast?: ICastMember[];
  directors?: string[];
  creators?: string[];
  /** Detail pages: creators, main directors and composers with TMDB person ids, for links. */
  creatorLinks?: IPersonLink[];
  directorLinks?: IPersonLink[];
  composers?: IPersonLink[];
  studios?: string[];
  trailerKey?: string | null;
  status?: string | null;
  endYear?: number | null;
  runtime?: number | null;
  createdAt?: string;
  /** "More like this" only: why it was picked ("Recommended", "Crime · Heist"). */
  reason?: string;
}

export interface ISeason {
  id: string;
  seasonNumber: number;
  title: string | null;
  posterUrl: string | null;
  episodes: IEpisode[];
}

export interface IEpisode {
  id: string;
  episodeNumber: number;
  title: string;
  overview: string | null;
  airDate: string | null;
  stillUrl: string | null;
  files: IMediaFile[];
  playback: IPlayback;
}

/** One episode of the season strip on the episode page. */
export interface IEpisodeStripItem {
  id: string;
  episodeNumber: number;
  title: string;
  stillUrl: string | null;
  /** Minutes, from the file. */
  runtime: number | null;
  /** The file the ▶ plays (best quality); null when the episode has no file. */
  fileId: string | null;
  playback: IPlayback;
}

/** GET /api/episodes/:id: the episode page. */
export interface IEpisodeDetail {
  id: string;
  seriesId: string;
  seriesTitle: string;
  seasonId: string;
  seasonNumber: number;
  seasonTitle: string | null;
  episodeNumber: number;
  title: string;
  overview: string | null;
  airDate: string | null;
  stillUrl: string | null;
  /** The show's content rating (TV-MA…). */
  rating: string | null;
  /** Minutes: TMDB's, else the file's. */
  runtime: number | null;
  /** TMDB vote average 0-10 (null when TMDB had too few votes or couldn't be reached). */
  score: number | null;
  directors: string[];
  writers: string[];
  guestStars: ICastMember[];
  files: IMediaFile[];
  playback: IPlayback;
  /** Every episode of this season in the library, including this one. */
  seasonEpisodes: IEpisodeStripItem[];
}

export type AlbumKind = 'album' | 'single' | 'compilation' | 'soundtrack';

export interface IAlbumCard {
  id: string;
  title: string;
  year: number | null;
  artistName: string;
  artistId?: string;
  coverUrl: string | null;
  /** Dominant cover colour (#rrggbb), used to tint the app's Now Playing. */
  coverColor?: string | null;
  trackCount?: number;
  albumKind?: AlbumKind;
  /** Album detail only: the detected type, and the one set by hand (null = use detected). */
  albumKindDetected?: AlbumKind;
  albumKindOverride?: AlbumKind | null;
  /** Album detail only: for a soundtrack, the movies in the library it belongs to. */
  movies?: Array<{ id: string; title: string; year: number | null; posterUrl: string | null }>;
  createdAt?: string;
  audioSummary?: string | null;
  moreBy?: IAlbumCard[];
  tracks?: ITrack[];
  /** App only: how many of its tracks are downloaded, and whether all of them are. */
  downloadedCount?: number;
  downloaded?: boolean;
}

export interface ITrack {
  id: string;
  title: string;
  trackNumber: number | null;
  discNumber: number | null;
  duration: number | null;
  artistName?: string;
  artistId?: string;
  albumId?: string;
  genre?: string | null;
  /** The track's own embedded art when it has one, else the album cover. */
  coverUrl?: string | null;
  coverColor?: string | null;
  loudness?: number | null;
  peak?: number | null;
  files: IMediaFile[];
  playback: IPlayback;
}

/** GET /api/albums/:id */
export interface IAlbumDetail extends IAlbumCard {
  audioSummary: string | null;
  moreBy: IAlbumCard[];
  tracks: ITrack[];
}

export type MusicAlbumSort = 'added' | 'title' | 'artist' | 'year';

/** GET /api/music/albums?offset&limit&q&sort&artistId */
export interface IMusicAlbumsPage {
  items: IAlbumCard[];
  total: number;
  offset: number;
  limit: number;
}

// ---- Music app (/api/music/*) ----

/** A playable track with enough album/artist context to queue it from any list. */
export interface IMusicTrack {
  id: string;
  title: string;
  duration: number | null;
  trackNumber: number | null;
  discNumber: number | null;
  genre: string | null;
  albumId: string;
  albumTitle: string;
  artistId: string;
  artistName: string;
  coverUrl: string | null;
  coverColor: string | null;
  /** App only: the file is on the phone (from its library copy). */
  downloaded?: boolean;
  /** App only (library copy): this profile's stars (1–5), null when unrated. */
  rating?: number | null;
  /** App only (library copy): how often this profile played it. */
  plays?: number;
  /** Integrated loudness (LUFS) and true peak (dBTP), for loudness leveling. */
  loudness?: number | null;
  peak?: number | null;
  /** Present on GET /api/music/library-tracks (web Tracks table). */
  albumYear?: number | null;
  createdAt?: string;
  /** Parent folder of the file, relative to the library root when it sits under one. */
  folder?: string | null;
}

export interface IMusicArtist {
  id: string;
  name: string;
  /** Most common genre across the artist's tracks. */
  genre: string | null;
  albumCount: number;
  trackCount: number;
  /** App only: tracks downloaded to the phone. */
  downloadedCount?: number;
  /** Home mixes: up to two similar artists in the library ("With A and B"). */
  similarNames?: string[];
  /** Artist photo (from Deezer), or null: show initials. */
  imageUrl?: string | null;
}

export interface IMusicPage<T> {
  items: T[];
  total: number;
  offset: number;
  limit: number;
}

/** Album page data in the app (from the server's album detail or the phone's library copy). */
export interface IMusicAlbumDetail extends Omit<IAlbumCard, 'tracks' | 'moreBy' | 'audioSummary'> {
  audioSummary: string | null;
  moreBy: IAlbumCard[];
  tracks: IMusicTrack[];
}

/** GET /api/music/artists/:id */
export interface IMusicArtistDetail extends IMusicArtist {
  albums: IAlbumCard[];
  /** Most played by this user; falls back to opening tracks. */
  popular: IMusicTrack[];
  /** Similar artists in the library (Deezer's related artists). */
  similar?: IMusicArtist[];
}

export type MusicRadioType = 'track' | 'album' | 'artist' | 'playlist' | 'mix' | 'mood';

/** GET /api/music/radio?type&id */
export interface IMusicRadio {
  name: string;
  /** "Track radio", "Mood", "Mix"… (the "Playing from" kind). */
  kind: string;
  tracks: IMusicTrack[];
}

/** GET /api/music/tracks/:id/lyrics; `t` is seconds. */
export interface IMusicLyrics {
  lines: { t: number; text: string }[];
  plain: string | null;
  instrumental: boolean;
  source: 'tags' | 'lrclib' | '';
}

/** GET /api/music/search?q= (matches names, titles and genres) */
export interface IMusicSearchResult {
  artists: IMusicArtist[];
  albums: IAlbumCard[];
  tracks: IMusicTrack[];
}

export interface IMusicGenre {
  name: string;
  trackCount: number;
}

export type MusicStationKey = 'library' | 'deep-cuts' | 'rediscover' | 'sonic-journey';

export interface IMusicStation {
  key: MusicStationKey;
  name: string;
  sub: string;
  /** False while there's nothing to play yet (or the feature isn't built yet). */
  available: boolean;
  unavailableReason?: string;
}

/** GET /api/music/home */
export interface IMusicHome {
  /** Albums by most recent listen (this user). */
  recentlyPlayed: IAlbumCard[];
  recentlyAdded: IAlbumCard[];
  /** For the mixes row: most played artists, or the biggest ones before there's history. */
  topArtists: IMusicArtist[];
  stations: IMusicStation[];
}

/** GET /api/music/stations/:key */
export interface IMusicStationTracks {
  key: MusicStationKey;
  name: string;
  tracks: IMusicTrack[];
}

/** GET /api/music/ratings: one 1–5 star score per track for the current profile. */
export interface ITrackRating {
  trackId: string;
  stars: number;
}

export type MusicPlaylistKind = 'liked' | 'user';

export interface IMusicPlaylist {
  /** 'liked' for the built-in Liked tracks playlist. */
  id: string;
  kind: MusicPlaylistKind;
  name: string;
  description: string | null;
  trackCount: number;
  durationSeconds: number;
  /** Track ids in playlist order (web library + add-to-playlist dialog). */
  trackIds?: string[];
}

export interface IMusicPlaylistDetail extends IMusicPlaylist {
  tracks: IMusicTrack[];
}

/** POST /api/music/plays: one listen, sent by the app's audio engine. */
export interface IMusicPlayReport {
  trackId: string;
  /** ISO time the listen started. */
  playedAt: string;
  playedSeconds: number;
  completed: boolean;
}

/** POST /api/auth/login with `client: 'app'` returns the session token for a Bearer header. */
export interface IAppLoginResponse {
  user: IUser;
  token: string;
}

export interface IHistoryItem {
  id: string;
  itemKind: ItemKind;
  itemId: string;
  title: string;
  subtitle: string;
  posterUrl: string | null;
  backdropUrl?: string | null;
  stillUrl?: string | null;
  fileId: string | null;
  seriesId?: string | null;
  playback: IPlayback;
  quality?: string | null;
  hdr?: string | null;
  year?: number | null;
  rating?: string | null;
  runtime?: number | null;
  overview?: string | null;
  seasonNumber?: number;
  episodeNumber?: number;
  episodeTitle?: string;
}

export interface ILibraryRoot {
  id: string;
  path: string;
  kind: LibraryKind;
  /** Audio libraries: look up book covers on Open Library. */
  lookupCovers?: boolean;
  /** Everyone, or (restricted) admins plus `userIds`. */
  access?: 'all' | 'restricted';
  /** Members a restricted library is shared with. */
  userIds?: string[];
  itemCount?: number;
  fileCount?: number;
  unmatchedCount?: number;
  damagedCount?: number;
  lastScanAt?: string | null;
}

export interface IScanProgress {
  running: boolean;
  stage: string;
  current: number;
  total: number;
  percent: number;
  message: string;
  rootId?: string | null;
  cancelled?: boolean;
}

export interface IMediaSegment {
  /** recap: clips of earlier episodes before the intro; preview: clips of this episode. */
  kind: 'intro' | 'credits' | 'recap' | 'preview';
  startSeconds: number;
  endSeconds: number;
}

export interface IScheduledTask {
  id: string;
  name: string;
  desc: string;
  enabled: boolean;
  cadence: string;
  implemented: boolean;
  lastRunAt: string | null;
  lastDurationMs: number | null;
  lastMessage: string | null;
  /** Latest finished runs, oldest first (up to 10). */
  runs?: ITaskRun[];
  /** The run in progress, counts live. */
  current?: ITaskRun | null;
  /** Library-wide progress for tasks that work through files; null for the others. */
  library?: ITaskLibrary | null;
}

/**
 * finished: went through its files. stopped: the maintenance window ended first.
 * cancelled: stopped from Settings. failed: an error ended it. interrupted: the server stopped.
 */
export type TaskRunStatus = 'running' | 'finished' | 'stopped' | 'cancelled' | 'failed' | 'interrupted';

export interface ITaskRun {
  id: number;
  status: TaskRunStatus;
  trigger: 'scheduled' | 'manual';
  startedAt: string;
  endedAt: string | null;
  /** Files the run set out to process (0 for tasks without files). */
  total: number;
  processed: number;
  failed: number;
  message: string | null;
}

export interface ITaskLibrary {
  processed: number;
  failed: number;
  /** Not processed yet. */
  pending: number;
}

export type IActivityLevel = 'debug' | 'info' | 'warn' | 'error';

export interface IActivityEntry {
  id: number;
  at: string;
  level: IActivityLevel;
  source: string;
  message: string;
}

export interface IActivityLog {
  entries: IActivityEntry[];
  total: number;
}

export interface ITasksConfig {
  windowStart: number;
  windowEnd: number;
  pauseOnStream: boolean;
  chromaprint: boolean;
  blackframe: boolean;
  running: boolean;
  progress: IScanProgress;
  tasks: IScheduledTask[];
}

export type DownloadSource = 'paste' | 'clipboard';

export type DownloadPackageStatus =
  | 'checking'
  | 'incomplete'
  | 'collected'
  | 'queued'
  | 'downloading'
  | 'extract_waiting'
  | 'extracting'
  | 'extracted'
  | 'needs_password'
  | 'failed';

export type DownloadPartAvailability = 'checking' | 'online' | 'offline' | 'unsupported' | 'unchecked';

export type DownloadPartStatus = 'queued' | 'downloading' | 'done' | 'failed';

export type DownloadIntakeStatus = 'pending' | 'review' | 'moving' | 'copied' | 'unmatched' | 'skipped' | 'failed';

export type DownloadIntakeKind = 'movie' | 'episode' | 'music' | 'other';

export interface IHostUrl {
  url: string;
  hostId: string | null;
  fileId: string | null;
}

export interface IDownloadPart {
  id: string;
  packageId: string;
  url: string;
  hostId: string | null;
  hostLabel: string;
  hostFileId: string | null;
  fileName: string | null;
  size: number | null;
  availability: DownloadPartAvailability;
  availabilityError: string | null;
  bytesDone: number;
  bytesTotal: number;
  status: DownloadPartStatus;
  percent: number;
}

export interface IDownloadPackage {
  id: string;
  name: string;
  source: DownloadSource;
  status: DownloadPackageStatus;
  destDir: string | null;
  error: string | null;
  extractPercent: number;
  /** Place in the extraction line (1 = next up); null unless the package waits in it. */
  extractPosition: number | null;
  archivePasswordSet: boolean;
  passwordTriedCount: number;
  onlineCount: number;
  offlineCount: number;
  unsupportedCount: number;
  checkingCount: number;
  uncheckedCount: number;
  parts: IDownloadPart[];
  createdAt: string;
}

export interface IDownloadOverall {
  bytesDone: number;
  bytesTotal: number;
  percent: number;
  bytesPerSecond: number;
  waitingChunks: number;
  etaSeconds: number | null;
  activePackages: number;
  activeChunks: number;
  packageLimit: number;
  chunkLimit: number;
}

export interface IDownloadProgress {
  overall: IDownloadOverall;
  packages: IDownloadPackage[];
  intake?: IDownloadIntake[];
}

export interface IDownloadHostInfo {
  id: string;
  label: string;
}

export interface IDownloadHostAccount {
  hostId: string;
  label: string;
  username: string;
  passwordMasked: string | null;
  configured: boolean;
}

export interface IDownloadAccountTest {
  ok: boolean;
  message: string;
  needsCode?: boolean;
  premium?: boolean;
  premiumUntil?: string | null;
  trafficLeft?: number | null;
}

export interface IDownloadArchivePassword {
  password: string;
  lastUsedAt: string | null;
  openCount: number;
}

export interface IDownloadSettings {
  downloadDir: string;
  defaultDownloadDir: string;
  moviesDir: string;
  tvDir: string;
  musicDir: string;
  packageLimit: number;
  chunkLimit: number;
  sevenZipPath: string;
  sevenZipFound: boolean;
  sevenZipVersion: string | null;
  accounts: IDownloadHostAccount[];
  archivePasswords: IDownloadArchivePassword[];
  hosts: IDownloadHostInfo[];
}

/** What a search site is used for: the detail pages offer it for movies, shows or both. */
export type SearchSourceKind = 'movie' | 'tv';

/**
 * A site the detail page's "Find download" opens in the browser, searched for the title. `url` is
 * the site's search address with {title} (and optionally {year}) where the search words go.
 */
export interface ISearchSource {
  id: string;
  name: string;
  url: string;
  kinds: SearchSourceKind[];
}

export interface IDownloadIntake {
  id: string;
  sourcePath: string;
  destPath: string | null;
  proposedPath: string | null;
  status: DownloadIntakeStatus;
  kind: DownloadIntakeKind | null;
  title: string | null;
  tmdbId: number | null;
  seasonNumber: number | null;
  episodeNumber: number | null;
  episodeTitle: string | null;
  groupKey: string | null;
  error: string | null;
  filePercent: number;
  packageId: string | null;
  size: number;
  createdAt: string;
}

export interface IDownloadSnapshot {
  packages: IDownloadPackage[];
  progress: IDownloadProgress;
  intake: IDownloadIntake[];
}

/** Audio libraries (audiobooks, old-time radio, comedy): one profile's progress in a collection. */
export interface IAudioProgress {
  playedCount: number;
  /** Seconds left in unplayed parts. */
  remaining: number;
  lastPlayedAt: string | null;
  /** Where Continue picks up; null when every part is played. */
  resume: { partId: string; position: number } | null;
  started: boolean;
  finished: boolean;
}

/** A folder of spoken audio: a book, a radio show or serial, a comedy album. */
export interface IAudioCollection {
  id: string;
  libraryRootId: string;
  title: string;
  author: string | null;
  year: number | null;
  /** Folders between the library and this one ("George Carlin - Discography"). */
  groupTitle: string | null;
  coverUrl: string | null;
  coverColor: string | null;
  partCount: number;
  /** Seconds. */
  duration: number;
  createdAt: string;
  progress: IAudioProgress;
}

export interface IAudioPart {
  id: string;
  title: string;
  index: number;
  /** YYYY-MM-DD broadcast date (radio). */
  airDate: string | null;
  episodeNumber: number | null;
  duration: number | null;
  /** File size in bytes (download progress). */
  size?: number | null;
  playback: { positionSeconds: number; watched: boolean; updatedAt: string } | null;
}

export interface IAudioCollectionDetail extends IAudioCollection {
  /** folder | embedded | openlibrary | upload */
  coverSource: string | null;
  lookupCovers: boolean;
  folder: string;
  parts: IAudioPart[];
}

export interface IAudioLibrary {
  collections: IAudioCollection[];
  /** Started, unfinished collections, last played first. */
  continueIds: string[];
}

// ---- Video (movies, shows): kage-mobile ----

/**
 * GET /api/home `newThisWeek` ("New episodes you're missing"): a show in the library with an episode
 * that aired in the last 90 days and is not in the library yet. The card opens the show. The file,
 * once scanned, leaves this row.
 */
export interface INewThisWeek {
  seriesId: string;
  seriesTitle: string;
  posterUrl: string | null;
  backdropUrl: string | null;
  seasonNumber: number;
  episodeNumber: number;
  episodeTitle: string;
  /** YYYY-MM-DD. */
  airDate: string;
  /** "Aired today", "Aired yesterday", "Aired Mon", "Aired last Mon" or "Aired Nov 12". */
  label: string;
}

/** GET /api/home: Continue watching and recently added (the web and phone home pages). */
export interface IVideoHome {
  continueWatching: IHistoryItem[];
  newThisWeek: INewThisWeek[];
  recentlyAdded: { movies: IMovieCard[]; series: ISeriesCard[]; albums: IAlbumCard[] };
}

/** GET /api/playback/:fileId?profile=native: always the original file (`mode: 'direct'`). */
export interface IVideoPlayback {
  mode: 'direct' | 'hls';
  /** Server-relative: /api/stream/<fileId> (HTTP range requests). */
  url: string;
  duration: number | null;
  startSeconds: number;
  file: IMediaFile;
  title: string | null;
  subtitle: string | null;
  seriesId: string | null;
  seasonNumber: number | null;
  episodeNumber: number | null;
  nextFileId: string | null;
  nextTitle: string | null;
  audioTracks: IAudioTrack[];
  /** Intro / credits / recap / preview, from the nightly detection. */
  segments: IMediaSegment[];
  /** HLS: the transcode session. */
  sessionId?: string;
  /** Mobile profile: the device decodes the original itself (Original = direct play). */
  canDirect?: boolean;
  /** Quality choices (Original, 1080p, …) and the one this answer plays. */
  qualities?: IVideoQualityOption[];
  quality?: string;
  /** HLS: the audio track (IAudioTrack.index) the server put in the stream. */
  audioIndex?: number;
}

export interface IVideoQualityOption {
  id: string;
  label: string;
  /** "1080p · direct play", "8 Mbps", … */
  sub: string;
}

/**
 * What a phone or tablet decodes (mobile profile): ffprobe codec name → largest picture and 10-bit,
 * plus the HDR kinds (hdr10, hlg, dolby_vision) its screen shows.
 */
export interface IDeviceVideoCaps {
  decoders: { codec: string; width: number; height: number; tenBit: boolean }[];
  hdr: string[];
}

export interface IVideoPlaybackRequest {
  startSeconds?: number;
  /** Without it the answer is always the original file (direct), and nothing is transcoded. */
  caps?: IDeviceVideoCaps;
  /** 'original' | '1080' | '720' | '480'. */
  quality?: string;
  /**
   * The device's streaming ceiling ('1080' | '720'), sent with quality 'original': the server
   * converts only files taller than it. Leave it out for a quality the viewer picked.
   */
  maxQuality?: string;
  /** IAudioTrack.index, for a transcode. */
  audioIndex?: number;
  /**
   * A browser's <video> (kage-tv): the server's `browser` profile, direct play when the browser
   * takes the file (`hevc`: it decodes HEVC), else H.264 HLS from `startSeconds`. Wins over `caps`.
   */
  browser?: { hevc: boolean };
}

/** Live TV (server/src/livetv): a channel list and its guide, from a playlist or a built-in service. */
export interface ILiveTvSource {
  id: string;
  name: string;
  /** M3U playlist; null for a built-in service, whose channels come from its guide. */
  playlistUrl: string | null;
  /** XMLTV guide (.xml or .xml.gz); null uses the playlist's own x-tvg-url. */
  guideUrl: string | null;
  /** Built-in services: the stream address of a guide channel, with {id} for its guide id. */
  streamTemplate: string | null;
  enabled: boolean;
  channelCount: number;
  programCount: number;
  /** ISO time of the last good refresh. */
  refreshedAt: string | null;
  error: string | null;
  refreshing: boolean;
}

export interface ILiveTvPreset {
  id: string;
  name: string;
  regions: Array<{ id: string; label: string }>;
}

export type LiveTvStreamKind = 'hls' | 'ts';

export interface ILiveTvChannel {
  id: string;
  sourceId: string;
  name: string;
  number: string | null;
  /** Our cropped copy once the server has it (else the original address). */
  logo: string | null;
  /** The logo is too dark for the guide's dark tiles: show it on a light one. */
  logoDark: boolean;
  group: string | null;
  hidden: boolean;
  /** What's on as the list was made (search, and rows whose programs aren't loaded yet). */
  now: { title: string; headline: string; muted: boolean; start: number; stop: number } | null;
  /** Starred by the signed-in user. */
  favorite: boolean;
  /** How it streams: an HLS playlist (stream.m3u8), or one endless MPEG-TS stream (stream.ts). */
  stream: LiveTvStreamKind;
}

export interface ILiveTvProgram {
  /** Epoch ms. */
  start: number;
  stop: number;
  title: string;
  subtitle: string | null;
  desc: string | null;
  category: string | null;
  image: string | null;
  episode: string | null;
  /**
   * What a guide cell shows: the most specific name there is (the episode, when the title only
   * names the channel). The fields above are as the guide sent them.
   */
  headline: string;
  /** Episode code / name when the headline is the series; null when it would repeat something. */
  secondary: string | null;
  /** Nothing to tell (the channel's own name, a bare "Episode 198"): shown dimmed. */
  muted: boolean;
}

export type LiveTvRecordingStatus = 'scheduled' | 'recording' | 'done' | 'failed';
/** What the guide says it is: where the organize task would try to put it. */
export type LiveTvRecordingKind = 'tv' | 'movie' | 'other';

export interface ILiveTvRecording {
  id: string;
  channelId: string;
  channelName: string;
  /** The program's epoch-ms times (stop: when a stopped recording stopped). */
  start: number;
  stop: number;
  title: string;
  subtitle: string | null;
  description: string | null;
  image: string | null;
  episode: string | null;
  kind: LiveTvRecordingKind;
  status: LiveTvRecordingStatus;
  /** The series rule that scheduled it. */
  seriesId: string | null;
  /** Plays at /play/<fileId> once finished (null once moved into a library). */
  fileId: string | null;
  size: number;
  /** Seconds recorded. */
  duration: number;
  /** Epoch ms recording began (later than `start` for a program already on). */
  recordedAt: number | null;
  error: string | null;
  /** Moved into the TV or movie library by the organize task. */
  movedKind: 'tv' | 'movie' | null;
  /** Its title page there, once the library scan has picked it up. */
  link: { kind: 'movie' | 'series'; id: string } | null;
  /** 0–1 watched, for the signed-in user, and where they stopped (s; 0 when finished). */
  progress: number;
  position: number;
  /** More recordings than the limit overlap it: how many, and when the clash starts. */
  conflict: { count: number; at: number } | null;
}

export interface ILiveTvSeriesRule {
  id: string;
  channelId: string;
  channelName: string;
  title: string;
  image: string | null;
  /** Airings scheduled from the guide. */
  upcoming: number;
}

/** GET /api/livetv/recordings */
export interface ILiveTvRecordings {
  /** Recordings at once. */
  limit: number;
  /** Newest first. */
  recordings: ILiveTvRecording[];
  /** Series airings the user skipped (not scheduled). */
  skipped: Array<{ channelId: string; start: number }>;
  series: ILiveTvSeriesRule[];
}

/** GET /api/livetv/recordings/storage */
export interface ILiveTvStorage {
  dir: string;
  /** Bytes; null when the drive can't be read. */
  free: number | null;
  total: number | null;
  /** Bytes the recordings still in the Recordings folder take. */
  recordings: number;
  hoursLeft: number | null;
}

/** GET/PUT /api/livetv/recording-settings (admin) */
/** GET /api/library/folders: the server's folders, for the in-app folder browser (any device). */
export interface IServerFolders {
  /** null: the top level (drives, home, volumes). */
  path: string | null;
  /** null at a drive's root. */
  parent: string | null;
  folders: Array<{ name: string; path: string }>;
  /** Drives / volumes and the home folder. */
  places: Array<{ name: string; path: string }>;
}

export interface ILiveTvRecordingSettings {
  recordingsDir: string;
  recordingsDirDefault: string;
  recordingLimit: number;
}

/** GET /api/livetv/channels; programs come from /api/livetv/programs, a screenful at a time. */
export interface ILiveTvChannels {
  sources: Array<{ id: string; name: string }>;
  channels: ILiveTvChannel[];
  /** Changes whenever the stored guide does: drop programs loaded before. */
  guideVersion: string;
}

/**
 * The newest release's apps, as the server hands them out (GET /api/updates/apps, no sign-in;
 * server/src/updates). `url` is on the server, which keeps a copy of each file.
 */
export interface IAppRelease {
  app: 'desktop' | 'kage-mobile' | 'kageamp';
  name: string;
  /** "0.1.7"; Android: "1.1.0 (29937830)". */
  version: string;
  /** Android: compared with the installed app's versionCode. */
  versionCode: number | null;
  sha256: string | null;
  size: number | null;
  url: string;
  /** The server has the file (it fetches each new release's files as soon as it sees them). Older servers leave it out. */
  ready?: boolean;
}

export interface IAppReleases {
  server: { version: string | null };
  checkedAt: number | null;
  apps: IAppRelease[];
}

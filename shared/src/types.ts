/** API types shared by web/ and mobile/. Keep this file free of DOM and React Native specifics. */
export type UserRole = 'admin' | 'member';
export type ItemKind = 'movie' | 'episode' | 'track';
export type LibraryKind = 'movie' | 'tv' | 'music' | 'mixed';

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
  name: string;
  role: string;
  photoUrl?: string | null;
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
  creators?: string[];
  writers?: string[];
  cast?: ICastMember[];
  trailerKey?: string | null;
}

export interface ISeriesCard {
  id: string;
  title: string;
  year: number | null;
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
  studios?: string[];
  trailerKey?: string | null;
  status?: string | null;
  endYear?: number | null;
  runtime?: number | null;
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

export type AlbumKind = 'album' | 'single' | 'compilation';

export interface IAlbumCard {
  id: string;
  title: string;
  year: number | null;
  artistName: string;
  artistId?: string;
  coverUrl: string | null;
  trackCount?: number;
  albumKind?: AlbumKind;
  createdAt?: string;
  audioSummary?: string | null;
  moreBy?: IAlbumCard[];
  tracks?: ITrack[];
}

export interface ITrack {
  id: string;
  title: string;
  trackNumber: number | null;
  discNumber: number | null;
  duration: number | null;
  artistName?: string;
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
  kind: 'intro' | 'credits';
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

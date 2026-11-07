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
  width: number | null;
  height: number | null;
  hdrKind: string;
  movieId: string | null;
  episodeId: string | null;
  trackId: string | null;
  libraryKind?: LibraryKind | null;
  matchHint?: IMatchHint;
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

export interface IAlbumCard {
  id: string;
  title: string;
  year: number | null;
  artistName: string;
  coverUrl: string | null;
  tracks?: ITrack[];
}

export interface ITrack {
  id: string;
  title: string;
  trackNumber: number | null;
  discNumber: number | null;
  duration: number | null;
  files: IMediaFile[];
  playback: IPlayback;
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

export type IDesktopPlayerState = {
  time: number;
  duration: number;
  paused: boolean;
  eof: boolean;
  volume: number;
  muted: boolean;
  buffering: boolean;
  ready: boolean;
};

declare global {
  interface Window {
    mediaNinja?: {
      isDesktop: true;
      pickFolder: () => Promise<string | null>;
      player: {
        available: () => Promise<boolean>;
        load: (opts: { path: string; startSeconds?: number; audioIndex?: number }) => Promise<void>;
        pause: () => Promise<void>;
        resume: () => Promise<void>;
        toggle: () => Promise<void>;
        seek: (seconds: number) => Promise<void>;
        setVolume: (volume: number) => Promise<void>;
        setMuted: (muted: boolean) => Promise<void>;
        setSpeed: (speed: number) => Promise<void>;
        setAudio: (index: number) => Promise<void>;
        stop: () => Promise<void>;
        setFullscreen: (on?: boolean) => Promise<boolean>;
        onState: (cb: (state: IDesktopPlayerState) => void) => () => void;
        onFullscreen: (cb: (on: boolean) => void) => () => void;
      };
    };
  }
}

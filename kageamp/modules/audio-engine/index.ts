import { NativeModule, requireNativeModule } from 'expo';

/**
 * Native audio engine (Kotlin, AndroidX Media3). Playback, the queue, the notification, the
 * lock-screen player and Android Auto all live in the native PlaybackService; this is only a
 * remote control. The queue survives the app being killed (it's saved by the service).
 */
export type EngineStatus = 'idle' | 'buffering' | 'ready' | 'ended';
export type EngineRepeat = 'off' | 'all' | 'one';
/** Streaming quality: the original file, or an MP3 transcode at that bitrate. */
export type EngineQuality = 'original' | '320' | '128' | 'aac128';
/**
 * 'track' = music. 'audio' = a part of an Audio library collection (audiobook chapter, radio
 * episode): its own stream, resume position saved, audiobook speed, no music play reports. For
 * these, albumId / album are the collection's id / title.
 */
export type EngineItemKind = 'track' | 'audio';

export interface IEngineQueueItem {
  /** Track id; the engine builds the stream URL (server address + quality) itself. */
  id: string;
  title: string;
  artist?: string | null;
  album?: string | null;
  albumId?: string | null;
  artistId?: string | null;
  /** Server-relative cover URL (IMusicTrack.coverUrl). */
  coverPath?: string | null;
  durationMs?: number | null;
  /** UI only: the file is on the phone (offline filtering). */
  downloaded?: boolean;
  /** Loudness (LUFS) and true peak (dBTP) for leveling. */
  loudness?: number | null;
  peak?: number | null;
  kind?: EngineItemKind;
}

export interface IEngineTrack {
  id: string;
  title: string | null;
  artist: string | null;
  album: string | null;
  albumId: string | null;
  artistId: string | null;
  coverPath: string | null;
  durationMs: number | null;
  kind?: EngineItemKind;
}

export interface IEngineProgress {
  positionMs: number;
  bufferedMs: number;
  durationMs: number | null;
}

export interface IEngineState extends IEngineProgress {
  isPlaying: boolean;
  playWhenReady: boolean;
  status: EngineStatus;
  index: number;
  queueLength: number;
  shuffle: boolean;
  repeat: EngineRepeat;
  /** JSON set with the queue (what it's "playing from"). */
  source: string | null;
  track: IEngineTrack | null;
  /** Sleep timer: when it pauses (epoch ms), or null. */
  sleepAt?: number | null;
  /** Sleep timer set to the end of the current part. */
  sleepEndOfPart?: boolean;
  /** Current playback speed (audiobook speed while an Audio library part plays). */
  speed?: number;
}

/** A part's position saved on the phone (merged over the server's when newer). */
export interface IAudioLocalProgress {
  positionSeconds: number;
  durationSeconds: number;
  watched: boolean;
  /** When it was saved (epoch ms). */
  at: number;
  /** Not yet accepted by the server. */
  pending: boolean;
}

/** A downloaded album or playlist, with live progress. */
export type DownloadState = 'queued' | 'downloading' | 'paused' | 'failed' | 'done' | 'waitingWifi' | 'waitingNetwork';

export interface IDownload {
  /** 'album:<id>' | 'playlist:<id>' | 'audio:<collectionId>' */
  key: string;
  kind: 'album' | 'playlist' | 'audio';
  refId: string;
  title: string;
  coverUrl: string | null;
  state: DownloadState;
  error: string | null;
  addedAt: number;
  trackCount: number;
  doneCount: number;
  bytesTotal: number;
  bytesDone: number;
}

export interface IDownloadStorage {
  usedBytes: number;
  freeBytes: number;
  totalBytes: number;
}

export interface ILibraryStatus {
  version: string | null;
  syncedAt: number;
  artists: number;
  albums: number;
  tracks: number;
}

export interface ILibQuery {
  offset?: number;
  limit?: number;
  q?: string;
  sort?: string;
  /** Reverse the sort's main key; omitted = its natural direction. */
  desc?: boolean;
  downloadedOnly?: boolean;
  artistId?: string;
  /** Tracks only: liked, one genre, star counts to keep (0 = unrated). */
  liked?: boolean;
  genre?: string;
  ratings?: number[];
}

/** libTrackFacets: tracks per star count ("0" = unrated) and the genres. */
export interface ITrackFacets {
  ratings: Record<string, number>;
  genres: { name: string; trackCount: number }[];
}

export interface INetworkState {
  connected: boolean;
  unmetered: boolean;
}

export interface IEngineError {
  code: string;
  message: string;
}

type AudioEngineEvents = {
  onState(state: IEngineState): void;
  onTrack(state: IEngineState): void;
  onProgress(progress: IEngineProgress): void;
  onError(error: IEngineError): void;
  onQueue(info: { length: number }): void;
  /** A like changed from Android Auto or the notification. */
  onLike(info: { trackId: string; liked: boolean }): void;
  /** "Keep playing similar music" kicked in: playback moved on past the end of the queue. */
  onAutoplay(info: { started: boolean }): void;
  /** The library copy changed after a sync. */
  onLibrary(info: { changed: boolean }): void;
  /** Download list or progress changed (throttled). */
  onDownloads(info: { changed: boolean }): void;
  /** The phone's network changed (airplane mode, Wi-Fi lost or back…). */
  onNetwork(info: INetworkState): void;
  /** Visualizer bands (30 values, 0–1), ~30/s while setSpectrum(true). */
  onSpectrum(info: { bands: number[] }): void;
};

declare class AudioEngineModule extends NativeModule<AudioEngineEvents> {
  configure(serverUrl: string | null, token: string | null): Promise<void>;
  setQuality(quality: EngineQuality): Promise<void>;
  getQuality(): Promise<EngineQuality>;
  /** startIndex -1 with shuffle = random first track. */
  setQueue(
    items: IEngineQueueItem[], startIndex: number, startPositionMs: number, play: boolean, shuffle: boolean, source: string | null,
  ): Promise<void>;
  setLiked(trackId: string, liked: boolean): Promise<void>;
  insertNext(items: IEngineQueueItem[]): Promise<void>;
  addToQueue(items: IEngineQueueItem[]): Promise<void>;
  removeAt(index: number): Promise<void>;
  move(from: number, to: number): Promise<void>;
  clearUpcoming(): Promise<void>;
  /** Stop (notification goes) but keep the queue, for Undo. */
  stop(): Promise<void>;
  resumeAfterStop(play: boolean): Promise<void>;
  /** Forget the queue entirely. */
  clearQueue(): Promise<void>;
  setShuffle(on: boolean): Promise<void>;
  setRepeat(mode: EngineRepeat): Promise<void>;
  play(): Promise<void>;
  pause(): Promise<void>;
  seekTo(positionMs: number): Promise<void>;
  skipToIndex(index: number): Promise<void>;
  next(): Promise<void>;
  previous(): Promise<void>;
  getState(): Promise<IEngineState>;
  getQueue(): Promise<IEngineTrack[]>;

  // The phone's library copy (rows have the server API's shapes plus `downloaded`).
  libSync(): Promise<{ changed: boolean; version: string | null; error: string | null }>;
  libStatus(): Promise<ILibraryStatus>;
  libAlbums(query: ILibQuery): Promise<unknown>;
  libArtists(query: ILibQuery): Promise<unknown>;
  libTracks(query: ILibQuery): Promise<unknown>;
  libTrackFacets(query: ILibQuery): Promise<ITrackFacets>;
  libAlbum(id: string): Promise<unknown | null>;
  libArtist(id: string): Promise<unknown | null>;
  libPlaylists(): Promise<unknown>;
  libPlaylist(id: string): Promise<unknown | null>;
  libSearch(q: string, downloadedOnly: boolean): Promise<unknown>;
  libGenres(): Promise<unknown>;
  libLikes(): Promise<string[]>;
  /** Mirror a playlist the server just changed (create, add, remove, rename) into the copy. */
  libPlaylistPut(id: string, name: string, description: string | null, trackIds: string[]): Promise<void>;
  /** Drop a deleted playlist from the copy, with its download. */
  libPlaylistDelete(id: string): Promise<void>;

  // Downloads
  dlEnqueue(kind: 'album' | 'playlist', refId: string, title: string, coverUrl: string | null): Promise<void>;
  /** Download an Audio library collection: its parts (ids, sizes in bytes) and its JSON for offline browsing. */
  dlEnqueueAudio(collectionId: string, title: string, coverUrl: string | null, partIds: string[], sizes: number[], json: string): Promise<void>;
  /** A downloaded collection's JSON (IAudioCollectionDetail as saved), or null. */
  dlAudioCollection(id: string): Promise<string | null>;
  dlAudioCollections(): Promise<string[]>;
  dlPause(key: string): Promise<void>;
  dlResume(key: string): Promise<void>;
  dlRetry(key: string): Promise<void>;
  dlRemove(key: string): Promise<void>;
  dlPauseAll(): Promise<void>;
  dlResumeAll(): Promise<void>;
  dlAllowCellular(): Promise<void>;
  dlList(): Promise<IDownload[]>;
  dlStorage(): Promise<IDownloadStorage>;

  getNetwork(): Promise<INetworkState>;
  getAudioSettings(): Promise<{ leveling: boolean; eqOn: boolean; eqGains: number[]; eqPreset: string; autoplay: boolean }>;
  /** "Keep playing similar music" when the queue runs out (default on). */
  setAutoplay(on: boolean): Promise<void>;
  setLeveling(on: boolean): Promise<void>;
  getAudioSpeed(): Promise<number>;
  /** Audiobook / radio speed (music stays at 1×). */
  setAudioSpeed(speed: number): Promise<void>;
  /** minutes > 0: pause after that long; -1: at the end of this part; 0: off. */
  setSleepTimer(minutes: number): Promise<void>;
  audioProgress(ids: string[]): Promise<Record<string, IAudioLocalProgress>>;
  /** Send progress saved while offline. */
  audioFlush(): Promise<void>;
  setEq(on: boolean, gains: number[], preset: string): Promise<void>;
  setSpectrum(on: boolean): Promise<void>;
  getOfflineSettings(): Promise<{ offlineMode: boolean; wifiOnly: boolean }>;
  setOfflineMode(on: boolean): Promise<void>;
  setWifiOnly(on: boolean): Promise<void>;
}

export const AudioEngine = requireNativeModule<AudioEngineModule>('AudioEngine');

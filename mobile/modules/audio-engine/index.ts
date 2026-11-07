import { NativeModule, requireNativeModule } from 'expo';

/**
 * Native audio engine (Kotlin, AndroidX Media3). Playback, the queue, the notification, the
 * lock-screen player and Android Auto all live in the native PlaybackService; this is only a
 * remote control. The queue survives the app being killed (it's saved by the service).
 */
export type EngineStatus = 'idle' | 'buffering' | 'ready' | 'ended';
export type EngineRepeat = 'off' | 'all' | 'one';
/** Streaming quality: the original file, or an MP3 transcode at that bitrate. */
export type EngineQuality = 'original' | '320' | '128';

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
}

export const AudioEngine = requireNativeModule<AudioEngineModule>('AudioEngine');

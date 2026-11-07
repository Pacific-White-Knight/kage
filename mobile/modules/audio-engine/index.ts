import { NativeModule, requireNativeModule } from 'expo';

/**
 * Native audio engine (Kotlin, AndroidX Media3). Playback, the queue, the notification and the
 * lock-screen player all live in the native PlaybackService; this is only a remote control.
 */
export type EngineStatus = 'idle' | 'buffering' | 'ready' | 'ended';

export interface IEngineQueueItem {
  id: string;
  /** Absolute stream URL; the service adds the Bearer token. */
  url: string;
  title: string;
  artist?: string | null;
  album?: string | null;
  albumId?: string | null;
  artworkUrl?: string | null;
  durationMs?: number | null;
}

export interface IEngineTrack {
  id: string;
  title: string | null;
  artist: string | null;
  album: string | null;
  albumId: string | null;
  artworkUrl: string | null;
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
};

declare class AudioEngineModule extends NativeModule<AudioEngineEvents> {
  configure(serverUrl: string | null, token: string | null): Promise<void>;
  setQueue(items: IEngineQueueItem[], startIndex: number, startPositionMs: number, play: boolean): Promise<void>;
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

import { requireNativeView } from 'expo';
import type { ComponentType, Ref } from 'react';
import type { ViewProps } from 'react-native';

/**
 * Native player view (Android only for now: Media3 ExoPlayer). Use it through
 * src/player/VideoSurface, which picks the implementation per platform; this file mirrors the
 * Kotlin view (KagePlayerModule.kt / KagePlayerView.kt) one to one.
 */
export interface INativeSource {
  uri: string;
  headers?: Record<string, string>;
  startSeconds?: number;
  hls?: boolean;
}

export interface INativeTrack {
  type: 'video' | 'audio' | 'text';
  mimeType: string | null;
  codecs: string | null;
  language: string | null;
  label: string | null;
  channels: number | null;
  width: number | null;
  height: number | null;
  /** False when the phone has no decoder for it (often DTS / TrueHD audio). */
  supported: boolean;
  selected: boolean;
}

type NativeEvent<T> = { nativeEvent: T };

export interface INativeHandle {
  seekTo(seconds: number): Promise<void>;
}

export interface INativeProps extends ViewProps {
  ref?: Ref<INativeHandle>;
  source: INativeSource | null;
  paused: boolean;
  onPlaybackState?: (event: NativeEvent<{ state: 'idle' | 'buffering' | 'ready' | 'ended'; isPlaying: boolean }>) => void;
  onProgress?: (event: NativeEvent<{ positionSeconds: number; durationSeconds: number; bufferedSeconds: number }>) => void;
  onTracks?: (event: NativeEvent<{ tracks: INativeTrack[] }>) => void;
  onPlaybackError?: (event: NativeEvent<{ code: string; message: string }>) => void;
}

export const KagePlayerNativeView: ComponentType<INativeProps> = requireNativeView('KagePlayer');

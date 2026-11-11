import type { Ref } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';

/**
 * The player contract the screens use. Each platform implements it in its own file:
 * VideoSurface.tsx (Android, Media3 ExoPlayer via modules/kage-player) and VideoSurface.ios.tsx
 * (not built yet; mpv via MPVKit, or AVPlayer with server remuxing). Screens never import a
 * native module directly, so adding iOS doesn't touch them.
 */
export interface IVideoSource {
  /** Absolute URL of the direct stream (or an HLS playlist with `hls`). */
  uri: string;
  headers?: Record<string, string>;
  startSeconds?: number;
  hls?: boolean;
}

export type VideoStatus = 'idle' | 'buffering' | 'ready' | 'ended';

export interface IVideoTrack {
  type: 'video' | 'audio' | 'text';
  mimeType: string | null;
  codecs: string | null;
  language: string | null;
  label: string | null;
  channels: number | null;
  width: number | null;
  height: number | null;
  /** False when this device can't decode it (e.g. DTS audio on most phones). */
  supported: boolean;
  selected: boolean;
}

export interface IVideoProgress {
  positionSeconds: number;
  durationSeconds: number;
  bufferedSeconds: number;
}

export interface IVideoSurfaceHandle {
  seekTo(seconds: number): Promise<void>;
}

export interface IVideoSurfaceProps {
  ref?: Ref<IVideoSurfaceHandle>;
  source: IVideoSource | null;
  paused: boolean;
  style?: StyleProp<ViewStyle>;
  onStatus?: (status: VideoStatus, isPlaying: boolean) => void;
  /** About once a second while loaded. */
  onProgress?: (progress: IVideoProgress) => void;
  onTracks?: (tracks: IVideoTrack[]) => void;
  onError?: (message: string, code: string) => void;
}

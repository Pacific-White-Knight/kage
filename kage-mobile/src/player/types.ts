import type { Ref } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';

/**
 * The player contract the screens use. Each platform implements it in its own file:
 * VideoSurface.tsx (Android, Media3 ExoPlayer via modules/kage-player) and VideoSurface.ios.tsx
 * (not built yet; mpv via MPVKit, or AVPlayer with server remuxing). The surface draws only the
 * picture and subtitles: every control is the app's overlay, so adding iOS doesn't touch it.
 */
export interface IVideoSource {
  /** Absolute URL of the direct stream (or an HLS playlist with `hls`). */
  uri: string;
  headers?: Record<string, string>;
  startSeconds?: number;
  hls?: boolean;
  /** The file id: when that file is downloaded, it plays from the device (no network). */
  cacheKey?: string;
}

export type VideoStatus = 'idle' | 'buffering' | 'ready' | 'ended';

export interface IVideoTrack {
  /** Opaque id for selectAudio / selectText; valid until the next onTracks. */
  id: string;
  type: 'video' | 'audio' | 'text';
  mimeType: string | null;
  codecs: string | null;
  language: string | null;
  languageName: string | null;
  label: string | null;
  channels: number | null;
  width: number | null;
  height: number | null;
  forced: boolean;
  /** False when this device can't decode it (rare: FFmpeg covers DTS / TrueHD; an unusual codec). */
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
  /** A live stream: to its live edge. */
  seekToLive(): Promise<void>;
  selectAudio(id: string): Promise<void>;
  /** null: subtitles off. */
  selectText(id: string | null): Promise<void>;
}

export interface IVideoSurfaceProps {
  ref?: Ref<IVideoSurfaceHandle>;
  source: IVideoSource | null;
  paused: boolean;
  speed?: number;
  /** 0..0.6 of the height: keeps subtitles above the controls while they show. */
  subtitleLift?: number;
  style?: StyleProp<ViewStyle>;
  /** `systemPaused`: Android paused it (audio focus lost, headphones unplugged), not the app. */
  onStatus?: (status: VideoStatus, isPlaying: boolean, systemPaused: boolean) => void;
  /** About twice a second while loaded, and right after a seek. */
  onProgress?: (progress: IVideoProgress) => void;
  onTracks?: (tracks: IVideoTrack[]) => void;
  /** `httpStatus`: the server's answer, when a request is what failed. */
  onError?: (message: string, code: string, httpStatus?: number) => void;
  /** The source's first video frame is on screen (never, when the picture can't be decoded). */
  onFirstFrame?: () => void;
}

import { type EventSubscription, NativeModule, requireNativeView, requireOptionalNativeModule } from 'expo';
import type { ComponentType, Ref } from 'react';
import type { ViewProps } from 'react-native';

/**
 * The kage-player native module (Android only for now), mirroring the Kotlin one to one
 * (KagePlayerModule.kt, KagePlayerView.kt, KageDownloads.kt):
 * - the player view (Media3 ExoPlayer, no built-in controls); use it through src/player/VideoSurface;
 * - downloads (Media3 DownloadManager into a cache the player reads) and the device's connectivity,
 *   through `KageNative`. Where the module doesn't exist (iOS for now) those calls do nothing.
 */
export interface INativeSource {
  uri: string;
  headers?: Record<string, string>;
  startSeconds?: number;
  hls?: boolean;
  /** The file id: when that file is downloaded, it plays from the device. */
  cacheKey?: string;
}

export interface INativeTrack {
  /** "<group>:<track>": pass to selectAudio / selectText. Valid until the next onTracks. */
  id: string;
  type: 'video' | 'audio' | 'text';
  mimeType: string | null;
  codecs: string | null;
  language: string | null;
  /** English name of the language ("Japanese"). */
  languageName: string | null;
  label: string | null;
  channels: number | null;
  width: number | null;
  height: number | null;
  forced: boolean;
  /** False when the phone has no decoder for it (rare: the FFmpeg decoder covers DTS / TrueHD). */
  supported: boolean;
  selected: boolean;
}

type NativeEvent<T> = { nativeEvent: T };

export interface INativeHandle {
  seekTo(seconds: number): Promise<void>;
  /** A live stream: to its live edge. */
  seekToLive(): Promise<void>;
  selectAudio(id: string): Promise<void>;
  selectText(id: string | null): Promise<void>;
}

export interface INativeProps extends ViewProps {
  ref?: Ref<INativeHandle>;
  source: INativeSource | null;
  paused: boolean;
  speed?: number;
  subtitleLift?: number;
  onPlaybackState?: (event: NativeEvent<{ state: 'idle' | 'buffering' | 'ready' | 'ended'; isPlaying: boolean; playWhenReady: boolean; systemPaused: boolean }>) => void;
  onProgress?: (event: NativeEvent<{ positionSeconds: number; durationSeconds: number; bufferedSeconds: number }>) => void;
  onTracks?: (event: NativeEvent<{ tracks: INativeTrack[] }>) => void;
  onPlaybackError?: (event: NativeEvent<{ code: string; message: string; httpStatus?: number }>) => void;
  /** The first video frame of the source is on screen. */
  onFirstFrame?: (event: NativeEvent<Record<string, never>>) => void;
}

export const KagePlayerNativeView: ComponentType<INativeProps> = requireNativeView('KagePlayer');

/**
 * - waitingWifi / waitingNetwork: the device's connection doesn't meet the Wi-Fi-only setting, or
 *   the app is offline;
 * - waitingSignIn: signed out (downloads are kept, and continue after signing in).
 */
export type NativeDownloadState =
  | 'queued' | 'downloading' | 'paused' | 'waitingWifi' | 'waitingNetwork' | 'waitingSignIn' | 'done' | 'failed' | 'removing';

export interface INativeDownload {
  /** The file id. */
  id: string;
  state: NativeDownloadState;
  bytesDownloaded: number;
  /** 0 until the server has sent the file's length. */
  totalBytes: number;
  percent: number;
}

export interface IStorageInfo {
  /** Bytes in Kage's downloads. */
  usedBytes: number;
  freeBytes: number;
  totalBytes: number;
}

/** The video codecs this device decodes (ffprobe names) and the HDR its screen shows. */
export interface INativeVideoCaps {
  decoders: { codec: string; width: number; height: number; tenBit: boolean }[];
  hdr: string[];
}

export interface INetworkState {
  connected: boolean;
  unmetered: boolean;
}

type KagePlayerEvents = {
  /** A download changed state, was removed, or the requirements (Wi-Fi) changed. Progress isn't evented: poll. */
  onDownloadsChanged: (event: { id: string | null }) => void;
  onNetworkChanged: (event: INetworkState) => void;
};

declare class KagePlayerModule extends NativeModule<KagePlayerEvents> {
  configure(serverUrl: string | null, token: string | null): Promise<void>;
  downloadStart(fileId: string, uri: string, title: string): Promise<void>;
  downloadRemove(ids: string[]): Promise<void>;
  downloadPause(ids: string[]): Promise<void>;
  downloadResume(ids: string[]): Promise<void>;
  downloadRetry(ids: string[]): Promise<void>;
  downloadsPause(): Promise<void>;
  downloadsResume(): Promise<void>;
  setOfflineHold(on: boolean): Promise<void>;
  downloadsKick(): Promise<void>;
  downloadsList(): Promise<INativeDownload[]>;
  storageInfo(): Promise<IStorageInfo>;
  setWifiOnly(on: boolean): Promise<void>;
  networkState(): Promise<INetworkState>;
  videoCapabilities(): Promise<INativeVideoCaps>;
}

const native = requireOptionalNativeModule<KagePlayerModule>('KagePlayer');
const none = () => Promise.resolve();
const quiet = (call: Promise<void> | undefined) => (call ? call.catch(() => {}) : none());

/** Downloads, storage and connectivity. Calls never throw; without the module they do nothing. */
export const KageNative = {
  available: Boolean(native),
  /** Server and token for the download service (null when signed out: downloads wait). */
  configure: (serverUrl: string | null, token: string | null) => quiet(native?.configure(serverUrl, token)),
  /** `uri`: the absolute /api/stream/<fileId> URL. `title` shows in the notification. */
  downloadStart: (fileId: string, uri: string, title: string) => quiet(native?.downloadStart(fileId, uri, title)),
  downloadRemove: (ids: string[]) => quiet(native?.downloadRemove(ids)),
  downloadPause: (ids: string[]) => quiet(native?.downloadPause(ids)),
  downloadResume: (ids: string[]) => quiet(native?.downloadResume(ids)),
  downloadRetry: (ids: string[]) => quiet(native?.downloadRetry(ids)),
  downloadsPause: () => quiet(native?.downloadsPause()),
  downloadsResume: () => quiet(native?.downloadsResume()),
  setOfflineHold: (on: boolean) => quiet(native?.setOfflineHold(on)),
  downloadsKick: () => quiet(native?.downloadsKick()),
  downloadsList: (): Promise<INativeDownload[]> => (native ? native.downloadsList().catch(() => []) : Promise.resolve([])),
  storageInfo: (): Promise<IStorageInfo | null> => (native ? native.storageInfo().catch(() => null) : Promise.resolve(null)),
  setWifiOnly: (on: boolean) => quiet(native?.setWifiOnly(on)),
  networkState: (): Promise<INetworkState | null> => (native ? native.networkState().catch(() => null) : Promise.resolve(null)),
  /** null without the module (iOS for now). */
  videoCapabilities: (): Promise<INativeVideoCaps | null> => (native ? native.videoCapabilities().catch(() => null) : Promise.resolve(null)),
  onDownloadsChanged: (listener: KagePlayerEvents['onDownloadsChanged']): EventSubscription | null =>
    native?.addListener('onDownloadsChanged', listener) ?? null,
  onNetworkChanged: (listener: KagePlayerEvents['onNetworkChanged']): EventSubscription | null =>
    native?.addListener('onNetworkChanged', listener) ?? null,
};

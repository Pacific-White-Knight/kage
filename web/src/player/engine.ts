import { IAudioTrack, IMediaFile, IMediaSegment } from '../types';

/** GET /api/playback/:fileId */
export interface IPlaybackSession {
  mode: 'direct' | 'hls';
  url: string;
  duration?: number | null;
  startSeconds?: number;
  file: IMediaFile;
  segments?: IMediaSegment[];
  title?: string | null;
  subtitle?: string | null;
  seriesId?: string | null;
  seasonNumber?: number | null;
  episodeNumber?: number | null;
  nextFileId?: string | null;
  nextTitle?: string | null;
  quality?: string;
  qualities?: { id: string; label: string; sub: string }[];
  audioTracks?: IAudioTrack[];
  audioIndex?: number;
  sessionId?: string;
  /** A Live TV recording (progress is saved per file). */
  recording?: boolean;
}

export interface IDisplayState {
  hdrOn?: boolean;
  hdrSupported?: boolean;
  refreshHz?: number;
  refreshSwitched?: boolean;
}

export interface ISubtitleTrack {
  id: number;
  label: string;
  sub: string;
}

/** What the engine tells the player page. Times are on the engine's own timeline (see timelineStart). */
export interface IEngineHandlers {
  /** Playback can be shown: hide the loader. */
  onReady(): void;
  onError(message: string): void;
  onPlayState(paused: boolean): void;
  /** Ran out of data mid-playback (true) / playing again (false). */
  onStall(stalled: boolean): void;
  onTime(local: number, readyLocal: number): void;
  onEnded(): void;
  onVolume(volume: number, muted: boolean): void;
  onSubtitles(tracks: ISubtitleTrack[], selected: number | null): void;
  /** Native only: the display's state as the shell switches it (HDR on/off, refresh rate). */
  onDisplay(info: IDisplayState): void;
  /** Whether the page is showing the loader (playback not revealed yet). */
  isWaiting(): boolean;
}

export interface ILoadOptions {
  rate: number;
  muted: () => boolean;
  volume: number;
}

/**
 * The thing that actually plays video, so VideoPlayerPage doesn't care whether it's a <video>
 * element (browser, Electron) or mpv in the desktop app.
 */
export interface IPlayerEngine {
  /** mpv: plays every format directly, switches audio in place, no quality ladder, video drawn under the page. */
  readonly native: boolean;
  /** Ref for the page's <video> element (HTML engine only). */
  readonly videoRef?: (el: HTMLVideoElement | null) => void;
  /** Extra /api/playback query parameters. */
  sessionQuery(): Record<string, string>;
  /** Where this engine's clock starts in the file for a session (HLS sessions start mid-file). */
  timelineStart(session: IPlaybackSession): number;
  load(session: IPlaybackSession, options: ILoadOptions): void;
  unload(): void;
  readonly paused: boolean;
  readonly muted: boolean;
  play(): void;
  pause(): void;
  /** Can `local` be reached in the current session, or does the server need a new one? */
  canSeekInSession(session: IPlaybackSession, local: number): boolean;
  seek(playhead: number): void;
  /** Stop pending seeks and pause, before the page asks the server for a new session. */
  stopForRestart(): void;
  setVolume(volume: number): void;
  setMuted(muted: boolean): void;
  setRate(rate: number): void;
  /** true if the audio track changed in place; false if the page must start a new session. */
  setAudioTrack(index: number): boolean;
  setSubtitle(id: number | null): void;
  /** Copies the current frame into the canvas (shown while re-buffering); false if it can't. */
  freezeFrame(canvas: HTMLCanvasElement): boolean;
  /**
   * Hook up to the player (subscriptions, page classes). The page calls start() on mount and
   * destroy() on unmount; React StrictMode (dev builds) does mount, unmount, mount, so start()
   * must work again after destroy().
   */
  start(): void;
  destroy(): void;
}

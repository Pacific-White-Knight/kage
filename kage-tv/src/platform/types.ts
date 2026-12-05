/** What the rest of the app may ask of the device it runs on. One implementation per platform. */

export type Action =
  | 'up' | 'down' | 'left' | 'right'
  | 'ok' | 'back'
  | 'playPause' | 'play' | 'pause' | 'stop' | 'rewind' | 'forward' | 'next' | 'previous'
  | 'record' | 'tabPrev' | 'tabNext' | 'info'
  /** The quick menu (ui/QuickMenu). */
  | 'menu';

/** The desktop app's mpv (window.kage.player in desktop-electron's preload). */
export interface INativePlayerBridge {
  load(opts: { path?: string; url: string; startSeconds?: number }): Promise<unknown>;
  play(): Promise<unknown>;
  pause(): Promise<unknown>;
  seek(seconds: number): Promise<unknown>;
  stop(): Promise<unknown>;
  setVolume(volume: number): Promise<unknown>;
  setMuted(muted: boolean): Promise<unknown>;
  setAudioTrack(id: number): Promise<unknown>;
  setSubtitleTrack(id: number | null): Promise<unknown>;
  setSubtitleLift?(share: number): Promise<unknown>;
  /** Draw the video only in part of the window (margins as shares of its width / height); null: all of it. */
  setDock?(margins: { left: number; top: number; right: number; bottom: number } | null): Promise<unknown>;
  state(): Promise<{ paused?: boolean; muted?: boolean; volume?: number; time?: number; duration?: number }>;
  on(name: string, cb: (value: unknown) => void): () => void;
}

export interface IPlatform {
  id: 'browser' | 'electron' | 'webos' | 'tizen';
  /** "Kage for Windows", shown in Settings. */
  label: string;
  /** Extra key codes this device's remote sends (KeyboardEvent.keyCode → action). */
  keyCodes: Record<number, Action>;
  /** Video through mpv under the page (desktop app), else a <video> element. */
  nativePlayer: INativePlayerBridge | null;
  /** Leaving the app (Back on Home): null when there's nowhere to go (a browser tab). */
  exit: (() => void) | null;
  /** "Exit Big Picture" in the desktop app: back to the normal window and UI. */
  exitLabel: string;
  /** Fullscreen on / off where the page controls it (browser). */
  toggleFullscreen: (() => void) | null;
  /** One-time setup (registering remote keys on Tizen, etc.). */
  init(): void;
}

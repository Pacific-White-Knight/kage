export * from '@kage/shared';

/**
 * Desktop app's playback settings (desktop-electron playback.json; desktop-qt-legacy
 * Bridge::displaySettings). The display ones are left out by shells that don't switch HDR or the
 * refresh rate (desktop-electron, whose Settings page then hides them).
 */
export interface IDesktopPlaybackSettings {
  autoHdr?: boolean;
  hdrMetadata?: boolean;
  matchRefresh?: boolean;
  passthrough: boolean;
  subtitleScale: number;
  /** Where subtitles sit in a widescreen film: in the picture, or in the black bars below it. */
  subtitlePosition?: 'picture' | 'bars';
}

/** Qt desktop app's drawing mode (desktop-qt-legacy Bridge::graphicsSettings); applies after a restart. */
export interface IDesktopGraphics {
  /** Saved mode: standard | opengl | vulkan */
  mode: string;
  /** Mode the running app started with. */
  active: string;
  /** The saved mode didn't start last time, so the app went back to standard. */
  reverted: boolean;
  /** Saved: the web view's 60 fps cap lifted. */
  unlimitedFps: boolean;
  /** Whether the running app started with it. */
  unlimitedFpsActive: boolean;
}

declare global {
  interface Window {
    /** window.kage's name in desktop apps installed before the rename to Kage (see desktop-bridge.ts). */
    mediaNinja?: Window['kage'];
    /** Desktop shells: Electron (desktop-electron/src/preload.js; legacy desktop-electron-legacy/src/preload) or Qt (desktop-qt-legacy/resources/js/bridge-shim.js). */
    kage?: {
      isDesktop: true;
      shell?: 'electron' | 'qt';
      pickFolder: () => Promise<string | null>;
      onClipboardUrls?: (cb: (urls: string[]) => void) => () => void;
      /** Electron desktop app: which Kage server it shows (desktop-electron/src/servers.js). */
      server?: {
        current: () => Promise<{ url: string | null; fixed: boolean }>;
        change: () => Promise<void>;
      };
      /** Electron desktop app: the TV UI (kage-tv at /tv) fullscreen, for remote / gamepad / keyboard. */
      bigPicture?: {
        enter: () => Promise<void>;
        exit: () => Promise<void>;
        isOn: () => Promise<boolean>;
      };
      window?: {
        minimize: () => Promise<void>;
        maximize: () => Promise<void>;
        close: () => Promise<void>;
        startMove?: () => Promise<void>;
        setFullscreen?: (on: boolean) => Promise<void>;
        isFullscreen?: () => Promise<boolean>;
      };
      /** Qt: libmpv, drawn in a native window under the page. */
      player?: {
        load: (opts: { path?: string; url?: string; startSeconds?: number }) => Promise<void>;
        play: () => Promise<void>;
        pause: () => Promise<void>;
        seek: (seconds: number) => Promise<void>;
        stop: () => Promise<void>;
        setVolume: (volume: number) => Promise<void>;
        setMuted: (muted: boolean) => Promise<void>;
        setSpeed?: (speed: number) => Promise<void>;
        setAudioTrack: (id: number) => Promise<void>;
        setSubtitleTrack: (id: number | null) => Promise<void>;
        state: () => Promise<Record<string, unknown>>;
        /** Kage: share of the window height the controls cover, so subtitles stay above them. */
        setSubtitleLift?: (share: number) => Promise<void>;
        /** Kage: mini player. Video in that part of the window (margins as shares of it), subtitles off; null: whole window. */
        setDock?: (rect: { left: number; top: number; right: number; bottom: number } | null) => Promise<void>;
        on: (event: string, cb: (value: unknown) => void) => () => void;
      };
      display?: {
        info: () => Promise<Record<string, unknown>>;
        setHdr: (on: boolean) => Promise<boolean>;
        restoreHdr?: () => Promise<void>;
        /** Settings > Playback (this computer only). */
        settings?: {
          get: () => Promise<IDesktopPlaybackSettings>;
          set: (changes: Partial<IDesktopPlaybackSettings>) => Promise<IDesktopPlaybackSettings>;
        };
      };
      /** Qt: Settings > Playback > Graphics. */
      graphics?: {
        get: () => Promise<IDesktopGraphics>;
        setMode: (mode: string) => Promise<IDesktopGraphics>;
        setUnlimitedFps?: (on: boolean) => Promise<IDesktopGraphics>;
        restart: () => Promise<void>;
      };
    };
  }
}

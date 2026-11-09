export * from '@media-ninja/shared';

/** Qt desktop app's playback settings (desktop-qt Bridge::displaySettings). */
export interface IDesktopPlaybackSettings {
  autoHdr: boolean;
  hdrMetadata: boolean;
  matchRefresh: boolean;
  passthrough: boolean;
  subtitleScale: number;
}

declare global {
  interface Window {
    /** Desktop shells: Electron (desktop/src/preload) or Qt (desktop-qt/resources/js/bridge-shim.js). */
    mediaNinja?: {
      isDesktop: true;
      shell?: 'electron' | 'qt';
      pickFolder: () => Promise<string | null>;
      onClipboardUrls?: (cb: (urls: string[]) => void) => () => void;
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
    };
  }
}

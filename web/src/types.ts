export * from '@media-ninja/shared';

declare global {
  interface Window {
    mediaNinja?: {
      isDesktop: true;
      pickFolder: () => Promise<string | null>;
      onClipboardUrls?: (cb: (urls: string[]) => void) => () => void;
      window?: {
        minimize: () => Promise<void>;
        maximize: () => Promise<void>;
        close: () => Promise<void>;
      };
    };
  }
}

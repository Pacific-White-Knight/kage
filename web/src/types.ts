export * from '@media-ninja/shared';

declare global {
  interface Window {
    mediaNinja?: {
      isDesktop: true;
      pickFolder: () => Promise<string | null>;
      window?: {
        minimize: () => Promise<void>;
        maximize: () => Promise<void>;
        close: () => Promise<void>;
      };
    };
  }
}

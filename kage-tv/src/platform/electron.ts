import { INativePlayerBridge, IPlatform } from './types';

/** desktop-electron's preload (window.kage): only what the TV UI uses. */
interface IDesktopBridge {
  isDesktop?: boolean;
  shell?: string;
  player?: INativePlayerBridge;
  bigPicture?: { exit: () => Promise<unknown>; isOn: () => Promise<boolean> };
  window?: { close: () => Promise<unknown>; setFullscreen: (on: boolean) => Promise<unknown> };
}

declare global {
  interface Window {
    kage?: IDesktopBridge;
    /** window.kage's name in desktop apps installed before the rename to Kage. */
    mediaNinja?: IDesktopBridge;
  }
}

const bridgeGet = () => window.kage ?? window.mediaNinja;

export const isElectron = () => Boolean(bridgeGet()?.isDesktop);

/** The desktop app's Big Picture mode: mpv plays video under the page. */
export const electronPlatform = (): IPlatform => {
  const bridge = bridgeGet()!;
  const bigPicture = bridge.bigPicture;
  return {
    id: 'electron',
    label: 'Kage desktop · Big Picture',
    keyCodes: {},
    nativePlayer: bridge.player ?? null,
    exit: bigPicture ? () => { void bigPicture.exit(); } : null,
    exitLabel: 'Exit Big Picture',
    toggleFullscreen: null,
    init: () => undefined,
  };
};

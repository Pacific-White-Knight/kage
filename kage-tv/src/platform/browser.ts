import { IPlatform } from './types';

/** A browser tab at <server>/tv: keyboard, gamepad, and the page's own fullscreen. */
export const browserPlatform = (): IPlatform => ({
  id: 'browser',
  label: 'Kage in the browser',
  keyCodes: {},
  nativePlayer: null,
  exit: null,
  exitLabel: '',
  toggleFullscreen: () => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    else void document.documentElement.requestFullscreen().catch(() => undefined);
  },
  init: () => undefined,
});

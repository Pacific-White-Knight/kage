import { browserPlatform } from './browser';
import { electronPlatform, isElectron } from './electron';
import { IPlatform } from './types';

export type { Action, INativePlayerBridge, IPlatform } from './types';

/**
 * Which device this is. Packaged TV builds (webOS, Tizen) will add their own module here, picked
 * by their globals (`window.webOS`, `window.tizen`).
 */
const detect = (): IPlatform => {
  if (isElectron()) return electronPlatform();
  return browserPlatform();
};

export const platform: IPlatform = detect();

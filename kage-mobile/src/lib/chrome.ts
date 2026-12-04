import { useSyncExternalStore } from 'react';

let hidden = false;
const listeners = new Set<() => void>();

/**
 * A screen showing video full screen in place (Live TV) hides the app's chrome: the tab bar, the
 * offline banner and the room the pages keep for them. The video stays mounted, so it doesn't reload.
 */
export const chromeHide = (on: boolean) => {
  if (hidden === on) return;
  hidden = on;
  for (const listener of listeners) listener();
};

export const useChromeHidden = () => useSyncExternalStore(
  (listener) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
  () => hidden,
);

import { createApiClient } from '@media-ninja/shared';
import { createContext, ReactNode, useContext, useEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';

import { useSession } from '@/lib/session';
import { AudioEngine } from '@modules/audio-engine';

/** Health check every 20 s while online, every 5 s while offline (to notice it's back quickly). */
const ONLINE_EVERY_MS = 20_000;
const OFFLINE_EVERY_MS = 5_000;
/** One failure could be a blip: confirm after 3 s before calling it offline. */
const CONFIRM_AFTER_MS = 3_000;
/** A quiet server (e.g. its home address from mobile data) gives up after 4 s, not 15. */
const HEALTH_TIMEOUT_MS = 4_000;

const ConnectionContext = createContext<{ online: boolean }>({ online: true });

/**
 * Is the server reachable? Drives the offline toasts, the cloud icon and the dimming.
 * Android's network events make it instant when the phone loses or regains a network;
 * the health check covers the server itself being down or unreachable.
 */
export const ConnectionProvider = ({ children }: { children: ReactNode }) => {
  const { state } = useSession();
  const [online, setOnline] = useState(true);
  const serverUrl = state.status === 'signedIn' ? state.serverUrl : null;
  const token = state.status === 'signedIn' ? state.token : null;
  const health = useMemo(
    () => (serverUrl ? createApiClient({ baseUrl: serverUrl, token, timeoutMs: HEALTH_TIMEOUT_MS }) : null),
    [serverUrl, token],
  );

  useEffect(() => {
    if (!health) return undefined;
    let fails = 0;
    let stopped = false;
    let isOnline = true;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const set = (next: boolean) => {
      isOnline = next;
      if (!stopped) setOnline(next);
    };
    const schedule = (ms: number) => {
      if (timer) clearTimeout(timer);
      if (!stopped && AppState.currentState === 'active') timer = setTimeout(() => void check(), ms);
    };
    const check = async () => {
      try {
        await health.health();
        fails = 0;
        set(true);
        schedule(ONLINE_EVERY_MS);
      } catch {
        fails += 1;
        if (fails >= 2) set(false);
        schedule(isOnline ? CONFIRM_AFTER_MS : OFFLINE_EVERY_MS);
      }
    };

    void check();
    const subs = [
      AppState.addEventListener('change', (next) => { if (next === 'active') void check(); }),
      // No network at all: offline right away. A network came back: check the server now.
      AudioEngine.addListener('onNetwork', ({ connected }) => {
        if (!connected) {
          fails = 2;
          set(false);
          schedule(OFFLINE_EVERY_MS);
        } else {
          void check();
        }
      }),
    ];
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      subs.forEach((sub) => sub.remove());
    };
  }, [health]);

  return <ConnectionContext.Provider value={{ online }}>{children}</ConnectionContext.Provider>;
};

export const useConnection = () => useContext(ConnectionContext);

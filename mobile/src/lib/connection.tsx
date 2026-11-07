import { createContext, ReactNode, useContext, useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { useSession } from '@/lib/session';

const CHECK_MS = 20_000;
/** One failed check can be a blip; two in a row means the server is gone. */
const FAILS_TO_OFFLINE = 2;

const ConnectionContext = createContext<{ online: boolean }>({ online: true });

/** Pings /api/health while the app is open; drives the "No connection to your server" banner. */
export const ConnectionProvider = ({ children }: { children: ReactNode }) => {
  const { api } = useSession();
  const [online, setOnline] = useState(true);

  useEffect(() => {
    if (!api) return undefined;
    let fails = 0;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const check = async () => {
      if (timer) clearTimeout(timer);
      try {
        await api.health();
        fails = 0;
        if (!stopped) setOnline(true);
      } catch {
        fails += 1;
        if (!stopped && fails >= FAILS_TO_OFFLINE) setOnline(false);
      }
      if (!stopped && AppState.currentState === 'active') timer = setTimeout(check, fails ? CHECK_MS / 4 : CHECK_MS);
    };
    void check();
    const sub = AppState.addEventListener('change', (next) => { if (next === 'active') void check(); });
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      sub.remove();
    };
  }, [api]);

  return <ConnectionContext.Provider value={{ online }}>{children}</ConnectionContext.Provider>;
};

export const useConnection = () => useContext(ConnectionContext);

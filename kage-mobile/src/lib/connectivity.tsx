import { KageNative } from '@modules/kage-player';
import { ApiError, createApiClient } from '@media-ninja/shared';
import { onlineManager, useQueryClient } from '@tanstack/react-query';
import * as SecureStore from 'expo-secure-store';
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { pendingFlush } from './pending-sync';
import { useApi, useSession } from './session';

/**
 * Offline mode: automatic when the server can't be reached (a short health check on start, on
 * coming to the foreground, when the device's network changes, and every 15 s / 60 s), or forced
 * with "Go offline" (persisted). While offline:
 * - React Query is told it's offline, so screens don't fetch (they show what's on the device);
 * - downloads wait (native hold);
 * - resume points queue up (pending-sync) and are sent when the server answers again.
 */
const FORCED_KEY = 'mn.offline.forced.v1';
const CHECK_TIMEOUT_MS = 8000;
/** One failed check is tried again this soon; two in a row mean offline (a busy link can be slow). */
const CONFIRM_MS = 3000;
/** Network callbacks fire often (signal changes): at most one check per this long from them. */
const NETWORK_EVENT_GAP_MS = 5000;
const RECHECK_OFFLINE_MS = 15_000;
const RECHECK_ONLINE_MS = 60_000;

interface IConnectivity {
  /** Show only what's on this device. */
  offline: boolean;
  /** The server didn't answer the last check. */
  unreachable: boolean;
  /** "Go offline" is on. */
  forced: boolean;
  setForced: (on: boolean) => void;
  /** Checks the server again now. */
  check: () => void;
}

const ConnectivityContext = createContext<IConnectivity | null>(null);

export const ConnectivityProvider = ({ children }: { children: ReactNode }) => {
  const { state } = useSession();
  const api = useApi();
  const queryClient = useQueryClient();
  const serverUrl = state.status === 'signedIn' ? state.serverUrl : null;
  const [forced, setForcedState] = useState(false);
  const [reachable, setReachable] = useState<boolean | null>(null);
  const checking = useRef(false);
  const failures = useRef(0);
  /** Bumped by a first failed check: the effect below checks again shortly. */
  const [confirmTick, setConfirmTick] = useState(0);

  useEffect(() => {
    void SecureStore.getItemAsync(FORCED_KEY).then((raw) => { if (raw === '1') setForcedState(true); }).catch(() => {});
  }, []);

  const setForced = useCallback((on: boolean) => {
    setForcedState(on);
    void SecureStore.setItemAsync(FORCED_KEY, on ? '1' : '0').catch(() => {});
  }, []);

  const check = useCallback(async () => {
    if (!serverUrl || checking.current) return;
    checking.current = true;
    let ok = false;
    // No network at all: offline at once, no need to wait for a second check.
    const network = await KageNative.networkState();
    if (network && !network.connected) failures.current = 1;
    try {
      await createApiClient({ baseUrl: serverUrl, timeoutMs: CHECK_TIMEOUT_MS }).health();
      ok = true;
    } catch (err) {
      // Any HTTP answer means the server is there.
      ok = err instanceof ApiError && err.status > 0;
    } finally {
      checking.current = false;
    }
    if (ok) {
      failures.current = 0;
      setReachable(true);
      return;
    }
    failures.current += 1;
    if (failures.current >= 2) setReachable(false);
    else setConfirmTick((n) => n + 1);
  }, [serverUrl]);

  useEffect(() => {
    if (!confirmTick) return;
    const timer = setTimeout(() => { void check(); }, CONFIRM_MS);
    return () => clearTimeout(timer);
  }, [confirmTick, check]);

  useEffect(() => {
    const first = setTimeout(() => { void check(); }, 0);
    const app = AppState.addEventListener('change', (next) => {
      if (next !== 'active') return;
      void check();
      void KageNative.downloadsKick();
    });
    let lastEvent = 0;
    const network = KageNative.onNetworkChanged((state) => {
      const now = Date.now();
      if (state.connected && now - lastEvent < NETWORK_EVENT_GAP_MS) return;
      lastEvent = now;
      void check();
    });
    return () => {
      clearTimeout(first);
      app.remove();
      network?.remove();
    };
  }, [check]);

  useEffect(() => {
    const timer = setInterval(() => { void check(); }, reachable === false ? RECHECK_OFFLINE_MS : RECHECK_ONLINE_MS);
    return () => clearInterval(timer);
  }, [check, reachable]);

  const offline = forced || reachable === false;

  useEffect(() => {
    onlineManager.setOnline(!offline);
    void KageNative.setOfflineHold(offline);
    if (offline) return;
    void pendingFlush(api).then((sent) => {
      if (sent) void queryClient.invalidateQueries();
    });
  }, [offline, api, queryClient]);

  const value = useMemo<IConnectivity>(() => ({
    offline,
    unreachable: reachable === false,
    forced,
    setForced,
    check: () => { void check(); },
  }), [offline, reachable, forced, setForced, check]);

  return <ConnectivityContext.Provider value={value}>{children}</ConnectivityContext.Provider>;
};

export const useConnectivity = () => {
  const value = useContext(ConnectivityContext);
  if (!value) throw new Error('useConnectivity must be inside ConnectivityProvider');
  return value;
};

/** False outside the signed-in app (the connect screen). */
export const useOffline = () => useContext(ConnectivityContext)?.offline ?? false;

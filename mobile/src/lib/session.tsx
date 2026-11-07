import { ApiClient, ApiError, createApiClient, IUser, serverUrlNormalize } from '@media-ninja/shared';
import * as Device from 'expo-device';
import * as SecureStore from 'expo-secure-store';
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import { AudioEngine } from '@modules/audio-engine';

const SESSION_KEY = 'mn.session.v1';
const LAST_SERVER_KEY = 'mn.lastServer.v1';

interface IStoredSession {
  serverUrl: string;
  token: string;
  user: IUser;
}

export type SessionState =
  | { status: 'loading' }
  | { status: 'signedOut'; lastServerUrl: string | null }
  | ({ status: 'signedIn' } & IStoredSession);

interface ISessionContext {
  state: SessionState;
  /** Only set when signed in. */
  api: ApiClient | null;
  signIn: (serverUrl: string, username: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
}

const SessionContext = createContext<ISessionContext | null>(null);

const deviceName = () => [Device.manufacturer, Device.modelName].filter(Boolean).join(' ') || 'Android phone';

/** Hands credentials to the native engine so the playback service (and later Android Auto) can stream without JS. */
const engineConfigure = (serverUrl: string | null, token: string | null) => AudioEngine.configure(serverUrl, token).catch(() => {});

export const SessionProvider = ({ children }: { children: ReactNode }) => {
  const [state, setState] = useState<SessionState>({ status: 'loading' });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [raw, lastServerUrl] = await Promise.all([
        SecureStore.getItemAsync(SESSION_KEY).catch(() => null),
        SecureStore.getItemAsync(LAST_SERVER_KEY).catch(() => null),
      ]);
      let stored: IStoredSession | null = null;
      try {
        stored = raw ? JSON.parse(raw) as IStoredSession : null;
      } catch {
        stored = null;
      }
      if (cancelled) return;
      if (!stored?.token) {
        setState({ status: 'signedOut', lastServerUrl });
        return;
      }
      void engineConfigure(stored.serverUrl, stored.token);
      setState({ status: 'signedIn', ...stored });
      // Revalidate quietly: only a definite 401 signs out; being offline keeps the session.
      createApiClient({ baseUrl: stored.serverUrl, token: stored.token }).me().catch((err) => {
        if (!cancelled && err instanceof ApiError && err.status === 401) {
          void SecureStore.deleteItemAsync(SESSION_KEY);
          setState({ status: 'signedOut', lastServerUrl: stored.serverUrl });
        }
      });
    })();
    return () => { cancelled = true; };
  }, []);

  const signIn = useCallback(async (serverRaw: string, username: string, password: string) => {
    const serverUrl = serverUrlNormalize(serverRaw);
    if (!serverUrl) throw new Error('Enter the server address');
    const client = createApiClient({ baseUrl: serverUrl });
    const { user, token } = await client.login(username.trim(), password, deviceName());
    const stored: IStoredSession = { serverUrl, token, user };
    await Promise.all([
      SecureStore.setItemAsync(SESSION_KEY, JSON.stringify(stored)),
      SecureStore.setItemAsync(LAST_SERVER_KEY, serverUrl),
    ]);
    await engineConfigure(serverUrl, token);
    setState({ status: 'signedIn', ...stored });
  }, []);

  const signOut = useCallback(async () => {
    if (state.status !== 'signedIn') return;
    const { serverUrl, token } = state;
    await AudioEngine.pause().catch(() => {});
    void createApiClient({ baseUrl: serverUrl, token }).logout().catch(() => {});
    await SecureStore.deleteItemAsync(SESSION_KEY).catch(() => {});
    await engineConfigure(serverUrl, null);
    setState({ status: 'signedOut', lastServerUrl: serverUrl });
  }, [state]);

  const api = useMemo(
    () => (state.status === 'signedIn' ? createApiClient({ baseUrl: state.serverUrl, token: state.token }) : null),
    [state],
  );

  const value = useMemo(() => ({ state, api, signIn, signOut }), [state, api, signIn, signOut]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
};

export const useSession = () => {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession must be used inside SessionProvider');
  return value;
};

/** The API client for screens that only render while signed in. */
export const useApi = (): ApiClient => {
  const { api } = useSession();
  if (!api) throw new Error('useApi called while signed out');
  return api;
};

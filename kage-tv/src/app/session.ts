import { ApiError, createApiClient, IUser } from '@media-ninja/shared';
import { create } from 'zustand';

/**
 * The server and the sign-in. Served by the Kage server (/tv: desktop Big Picture, browsers), the
 * page uses the server's own cookie session, so the desktop app's sign-in carries over and
 * <video>, <img> and HLS requests are signed without tokens in URLs.
 *
 * Packaged TV apps (webOS, Tizen) run from their own origin and will need a server address and an
 * app token, plus the server's stream tickets for media URLs (kage-tv/PLAN.md, server work 2).
 */
export const api = createApiClient({ baseUrl: window.location.origin, timeoutMs: 20_000 });

const post = async <T>(path: string, body?: unknown): Promise<T> => {
  const res = await fetch(path, {
    method: 'POST',
    headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: 'same-origin',
  });
  const text = await res.text();
  let data: { message?: unknown } | null = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (!res.ok) {
    const raw = data?.message;
    throw new ApiError(Array.isArray(raw) ? raw.join(', ') : String(raw || res.statusText || `HTTP ${res.status}`), res.status);
  }
  return data as T;
};

const USERNAME_KEY = 'kage-tv.username';
const PROFILE_PICKED_KEY = 'kage-tv.profilePicked';

interface ISessionState {
  status: 'loading' | 'offline' | 'setup' | 'signedOut' | 'signedIn';
  user: IUser | null;
  users: IUser[];
  error: string;
  /** Whether "Who's watching" was answered this launch (the screen shows first when several profiles exist). */
  picked: boolean;
  hydrate: () => Promise<void>;
  signIn: (username: string, password: string) => Promise<void>;
  /** `password` only for an admin profile. */
  switchTo: (userId: string, password?: string) => Promise<IUser>;
  pick: () => void;
  signOut: () => Promise<void>;
}

export const rememberedUsername = () => {
  try { return localStorage.getItem(USERNAME_KEY) || ''; } catch { return ''; }
};

export const useSession = create<ISessionState>((set, get) => ({
  status: 'loading',
  user: null,
  users: [],
  error: '',
  picked: (() => { try { return sessionStorage.getItem(PROFILE_PICKED_KEY) === '1'; } catch { return false; } })(),
  hydrate: async () => {
    try {
      const status = await api.authStatus();
      if (status.setupRequired) {
        set({ status: 'setup', users: [] });
        return;
      }
      try {
        const { user } = await api.me();
        set({ status: 'signedIn', user, users: status.users, picked: get().picked || status.users.length <= 1 });
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) set({ status: 'signedOut', users: status.users });
        else throw err;
      }
    } catch (err) {
      set({ status: 'offline', error: err instanceof Error ? err.message : 'Could not reach the server' });
    }
  },
  signIn: async (username, password) => {
    const { user } = await post<{ user: IUser }>('/api/auth/login', { username: username.trim(), password });
    try { localStorage.setItem(USERNAME_KEY, user.username); } catch { /* ignore */ }
    set({ status: 'signedIn', user });
    get().pick();
  },
  switchTo: async (userId, password) => {
    const { user } = await post<{ user: IUser }>('/api/auth/switch', password ? { userId, password } : { userId });
    set({ user });
    return user;
  },
  pick: () => {
    try { sessionStorage.setItem(PROFILE_PICKED_KEY, '1'); } catch { /* ignore */ }
    set({ picked: true });
  },
  signOut: async () => {
    await post('/api/auth/logout').catch(() => undefined);
    set({ status: 'signedOut', user: null });
  },
}));

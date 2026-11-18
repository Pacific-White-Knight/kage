import { create } from 'zustand';
import { getJson, postJson } from '../api';
import { IUser } from '../types';

const profileKey = 'mn-profile-id';
const usernameKey = 'mn-username';

const storageGet = (key: string) => {
  try {
    return localStorage.getItem(key) || '';
  } catch {
    return '';
  }
};

const storageSet = (key: string, value: string) => {
  try {
    if (value) localStorage.setItem(key, value);
    else localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
};

export const rememberedUsername = () => storageGet(usernameKey);

const rememberUser = (user: IUser | null) => {
  if (!user) return;
  storageSet(profileKey, user.id);
  storageSet(usernameKey, user.username);
};

const profileMatches = (user: IUser, users: IUser[]) => (
  storageGet(profileKey) === user.id || users.length <= 1
);

interface IAuthState {
  ready: boolean;
  setupRequired: boolean;
  users: IUser[];
  user: IUser | null;
  profilePicked: boolean;
  hydrate: () => Promise<void>;
  setup: (username: string, password: string) => Promise<void>;
  login: (username: string, password: string) => Promise<void>;
  /** `password` is required when the target is an admin profile. */
  switchProfile: (userId: string, password?: string) => Promise<void>;
  pickProfile: () => void;
  clearProfile: () => void;
  logout: () => Promise<void>;
}

export const useAuth = create<IAuthState>((set, get) => ({
  ready: false,
  setupRequired: false,
  users: [],
  user: null,
  profilePicked: false,
  hydrate: async () => {
    try {
      const status = await getJson<{ setupRequired: boolean; users: IUser[] }>('/api/auth/status');
      let user: IUser | null = null;
      if (!status.setupRequired) {
        try {
          const me = await getJson<{ user: IUser }>('/api/auth/me');
          user = me.user;
        } catch {
          user = null;
        }
      }
      const profilePicked = Boolean(user);
      if (user) rememberUser(user);
      set({
        ready: true,
        setupRequired: status.setupRequired,
        users: status.users,
        user,
        profilePicked,
      });
    } catch {
      set({ ready: true, profilePicked: false });
    }
  },
  setup: async (username, password) => {
    const result = await postJson<{ user: IUser }>('/api/auth/setup', { username, password });
    rememberUser(result.user);
    set({ user: result.user, setupRequired: false, users: [result.user], profilePicked: true });
  },
  login: async (username, password) => {
    const result = await postJson<{ user: IUser }>('/api/auth/login', { username, password });
    storageSet(usernameKey, result.user.username);
    const users = get().users;
    const profilePicked = profileMatches(result.user, users);
    if (profilePicked) rememberUser(result.user);
    set({ user: result.user, profilePicked });
  },
  switchProfile: async (userId, password) => {
    const result = await postJson<{ user: IUser }>('/api/auth/switch', password ? { userId, password } : { userId });
    rememberUser(result.user);
    set({ user: result.user });
  },
  pickProfile: () => {
    rememberUser(get().user);
    set({ profilePicked: true });
  },
  clearProfile: () => set({ profilePicked: false }),
  logout: async () => {
    await postJson('/api/auth/logout');
    set({ user: null, profilePicked: false });
  },
}));

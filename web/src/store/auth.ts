import { create } from 'zustand';
import { getJson, postJson } from '../api';
import { IUser } from '../types';

interface IAuthState {
  ready: boolean;
  setupRequired: boolean;
  users: IUser[];
  user: IUser | null;
  hydrate: () => Promise<void>;
  setup: (username: string, password: string) => Promise<void>;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

export const useAuth = create<IAuthState>((set) => ({
  ready: false,
  setupRequired: false,
  users: [],
  user: null,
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
      set({
        ready: true,
        setupRequired: status.setupRequired,
        users: status.users,
        user,
      });
    } catch {
      set({ ready: true });
    }
  },
  setup: async (username, password) => {
    const result = await postJson<{ user: IUser }>('/api/auth/setup', { username, password });
    set({ user: result.user, setupRequired: false, users: [result.user] });
  },
  login: async (username, password) => {
    const result = await postJson<{ user: IUser }>('/api/auth/login', { username, password });
    set({ user: result.user });
  },
  logout: async () => {
    await postJson('/api/auth/logout');
    set({ user: null });
  },
}));

import { SetStateAction, useCallback, useRef } from 'react';
import { create } from 'zustand';
import { createJSONStorage, persist, StateStorage } from 'zustand/middleware';
import { useAuth } from './auth';

/**
 * Remembered view settings (sorts, filters) per signed-in user, saved in this browser / app so
 * they survive a refresh and coming back from a detail page. Search text is not kept.
 */
interface IViewsState {
  /** user id → setting key → value */
  views: Record<string, Record<string, unknown>>;
  put: (user: string, key: string, value: unknown) => void;
}

/** localStorage that never throws (private windows, blocked storage): settings just aren't kept. */
const safeStorage: StateStorage = {
  getItem: (name) => {
    try { return localStorage.getItem(name); } catch { return null; }
  },
  setItem: (name, value) => {
    try { localStorage.setItem(name, value); } catch { /* not kept */ }
  },
  removeItem: (name) => {
    try { localStorage.removeItem(name); } catch { /* ignore */ }
  },
};

export const useViews = create<IViewsState>()(persist(
  (set) => ({
    views: {},
    put: (user, key, value) => set((state) => ({
      views: { ...state.views, [user]: { ...state.views[user], [key]: value } },
    })),
  }),
  { name: 'mn-views', version: 1, storage: createJSONStorage(() => safeStorage) },
));

/**
 * Like useState, but the value is remembered (per user) under `key`. `valid` rejects stored values
 * that no longer make sense (e.g. a sort option that was removed), falling back to `initial`.
 */
export const useViewState = <T,>(key: string, initial: T, valid?: (value: unknown) => boolean) => {
  const user = useAuth((state) => state.user?.id) || 'guest';
  // Keep the first `initial` so a fresh [] each render doesn't look like a new value.
  const initialRef = useRef(initial);
  const validRef = useRef(valid);
  const stored = useViews((state) => state.views[user]?.[key]);
  const usable = stored !== undefined && (!validRef.current || validRef.current(stored));
  const value = (usable ? stored : initialRef.current) as T;
  const setValue = useCallback((next: SetStateAction<T>) => {
    const state = useViews.getState();
    const current = state.views[user]?.[key];
    const base = (current !== undefined && (!validRef.current || validRef.current(current)) ? current : initialRef.current) as T;
    const resolved = typeof next === 'function' ? (next as (prev: T) => T)(base) : next;
    state.put(user, key, resolved);
  }, [user, key]);
  return [value, setValue] as const;
};

/** Validators for stored values. */
export const oneOf = (allowed: readonly unknown[]) => (value: unknown) => allowed.includes(value);
export const stringList = (value: unknown) => Array.isArray(value) && value.every((item) => typeof item === 'string');
export const numberList = (value: unknown) => Array.isArray(value) && value.every((item) => typeof item === 'number');
export const isBoolean = (value: unknown) => typeof value === 'boolean';
export const isSign = (value: unknown) => value === 1 || value === -1;

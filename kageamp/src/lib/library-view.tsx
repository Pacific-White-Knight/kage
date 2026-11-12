import * as SecureStore from 'expo-secure-store';
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import { useSession } from '@/lib/session';

/**
 * The Library tab's sort per section and the Tracks filters (KageAmp design: sort sheet, Liked /
 * Rated / genre chips). Kept above the screens so the sort and rating sheets (rendered with the
 * other sheets) change them directly, and saved on the phone per profile.
 */
export type SortTab = 'albums' | 'artists' | 'tracks';
export type SortKey = 'name' | 'artist' | 'year' | 'added' | 'title' | 'album' | 'rating' | 'plays' | 'dur';

/** 1 ascending, -1 descending. */
export type SortDir = 1 | -1;

/** [key, label, default direction] per section, in the sheet's order. */
export const SORTS: Record<SortTab, [SortKey, string, SortDir][]> = {
  albums: [['name', 'Name', 1], ['artist', 'Artist', 1], ['year', 'Year', -1], ['added', 'Recently added', -1]],
  artists: [['name', 'Name', 1], ['added', 'Recently added', -1]],
  tracks: [
    ['title', 'Title', 1], ['artist', 'Artist', 1], ['album', 'Album', 1], ['added', 'Recently added', -1],
    ['rating', 'Rating', -1], ['plays', 'Most played', -1], ['dur', 'Duration', 1],
  ],
};

/** [ascending, descending] names, as the sheet shows them. */
export const SORT_DIRS: Record<SortKey, [string, string]> = {
  name: ['A–Z', 'Z–A'], title: ['A–Z', 'Z–A'], artist: ['A–Z', 'Z–A'], album: ['A–Z', 'Z–A'],
  year: ['OLDEST', 'NEWEST'], added: ['OLDEST', 'NEWEST'], plays: ['FEWEST', 'MOST'], rating: ['LOWEST', 'HIGHEST'],
  dur: ['SHORTEST', 'LONGEST'],
};

/** "A–Z" stays as it is; "NEWEST" → "Newest" (for the button under the tabs). */
export const dirWord = (key: SortKey, dir: SortDir) => {
  const word = SORT_DIRS[key][dir === 1 ? 0 : 1];
  return /^[A-Z]–[A-Z]$/.test(word) ? word : word[0] + word.slice(1).toLowerCase();
};

export const sortLabel = (tab: SortTab, sort: [SortKey, SortDir]) =>
  `${SORTS[tab].find(([key]) => key === sort[0])?.[1] ?? ''} · ${dirWord(sort[0], sort[1])}`;

/** The native library copy's sort names (its "album" means album order, so the title sort differs). */
export const NATIVE_SORT: Record<SortKey, string> = {
  name: 'title', title: 'title', artist: 'artist', album: 'albumTitle', year: 'year', added: 'added', rating: 'rating', plays: 'plays', dur: 'duration',
};

export interface ITrackFilters {
  liked: boolean;
  genre: string | null;
  /** Star counts to keep; 0 = no rating. */
  ratings: number[];
}

interface IView {
  sorts: Record<SortTab, [SortKey, SortDir]>;
  filters: ITrackFilters;
}

const DEFAULT_VIEW: IView = {
  sorts: { albums: ['name', 1], artists: ['name', 1], tracks: ['title', 1] },
  filters: { liked: false, genre: null, ratings: [] },
};

/** "5★", "4–5★", "No rating" or "3 ratings"; "Rated" when nothing is picked. */
export const ratedChipLabel = (ratings: number[]) => {
  const picked = [...ratings].sort((a, b) => b - a);
  if (!picked.length) return 'Rated';
  if (picked.length === 1) return picked[0] ? `${picked[0]}★` : 'No rating';
  const run = picked.every((n) => n > 0) && picked[0] - picked[picked.length - 1] === picked.length - 1;
  return run ? `${picked[picked.length - 1]}–${picked[0]}★` : `${picked.length} ratings`;
};

/** "Liked tracks · Jazz · 4–5★" for "Playing from" (`base` when nothing narrows it). */
export const filterName = (filters: ITrackFilters, base: string) => {
  const parts = [filters.liked ? 'Liked tracks' : '', filters.genre ?? '', filters.ratings.length ? ratedChipLabel(filters.ratings) : ''].filter(Boolean);
  return parts.length ? parts.join(' · ') : base;
};

const storeKey = (userId: string) => `kageamp.libraryView.v1.${userId.replace(/[^A-Za-z0-9._-]/g, '_')}`;

/** A stored view, with anything this version doesn't know put back to the default. */
const viewRead = (raw: unknown): IView => {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Partial<IView>;
  const sorts = { ...DEFAULT_VIEW.sorts };
  for (const tab of Object.keys(SORTS) as SortTab[]) {
    const pair = value.sorts?.[tab];
    if (Array.isArray(pair) && SORTS[tab].some(([key]) => key === pair[0]) && (pair[1] === 1 || pair[1] === -1)) sorts[tab] = [pair[0], pair[1]];
  }
  const f = (value.filters ?? {}) as Partial<ITrackFilters>;
  return {
    sorts,
    filters: {
      liked: f.liked === true,
      genre: typeof f.genre === 'string' && f.genre ? f.genre : null,
      ratings: Array.isArray(f.ratings) ? f.ratings.filter((n): n is number => Number.isInteger(n) && n >= 0 && n <= 5) : [],
    },
  };
};

interface ILibraryViewContext extends IView {
  /** Picks a sort; the current one again reverses it. */
  pickSort: (tab: SortTab, key: SortKey) => void;
  setFilters: (patch: Partial<ITrackFilters>) => void;
}

const LibraryViewContext = createContext<ILibraryViewContext | null>(null);

export const LibraryViewProvider = ({ children }: { children: ReactNode }) => {
  const { state } = useSession();
  const userId = state.status === 'signedIn' ? state.user.id : 'guest';
  const [saved, setSaved] = useState<{ userId: string; view: IView } | null>(null);
  const view = saved?.userId === userId ? saved.view : DEFAULT_VIEW;

  useEffect(() => {
    let live = true;
    void SecureStore.getItemAsync(storeKey(userId)).catch(() => null).then((raw) => {
      if (!live) return;
      let parsed: unknown = null;
      try { parsed = raw ? JSON.parse(raw) : null; } catch { parsed = null; }
      setSaved((before) => (before?.userId === userId ? before : { userId, view: viewRead(parsed) }));
    });
    return () => { live = false; };
  }, [userId]);

  const update = useCallback((change: (view: IView) => IView) => {
    setSaved((before) => {
      const next = change(before?.userId === userId ? before.view : DEFAULT_VIEW);
      void SecureStore.setItemAsync(storeKey(userId), JSON.stringify(next)).catch(() => {});
      return { userId, view: next };
    });
  }, [userId]);

  const pickSort = useCallback((tab: SortTab, key: SortKey) => update((v) => {
    const [current, dir] = v.sorts[tab];
    const fallback = SORTS[tab].find(([k]) => k === key)?.[2] ?? 1;
    return { ...v, sorts: { ...v.sorts, [tab]: [key, current === key ? (dir === 1 ? -1 : 1) : fallback] } };
  }), [update]);

  const setFilters = useCallback((patch: Partial<ITrackFilters>) => update((v) => ({ ...v, filters: { ...v.filters, ...patch } })), [update]);

  const value = useMemo(() => ({ ...view, pickSort, setFilters }), [view, pickSort, setFilters]);
  return <LibraryViewContext.Provider value={value}>{children}</LibraryViewContext.Provider>;
};

export const useLibraryView = () => {
  const value = useContext(LibraryViewContext);
  if (!value) throw new Error('useLibraryView must be used inside LibraryViewProvider');
  return value;
};

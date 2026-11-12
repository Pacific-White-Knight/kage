import * as SecureStore from 'expo-secure-store';
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useState } from 'react';

import { useSession } from './session';

/** Movies / TV tab filters and sort. Kept above the tabs so Home's "See all" can set the sort. */
export type LibraryStatus = 'all' | 'unwatched' | 'progress' | 'watched';
export type LibraryKind = 'movie' | 'tv';
export type MovieSort = 'added' | 'title' | 'year' | 'runtime' | 'score';
export type TvSort = 'added' | 'title' | 'year' | 'score';
export type FacetKey = 'genres' | 'decades' | 'quality' | 'ratings';

export interface ILibraryFilters {
  status: LibraryStatus;
  genres: string[];
  /** "2010", as the facets name them. */
  decades: string[];
  /** Movies only: 4K / 1080p / 720p / SD. */
  quality: string[];
  ratings: string[];
  sort: MovieSort;
  /** 1 ascending, -1 descending. */
  dir: 1 | -1;
}

export const LIBRARY_DEFAULT: ILibraryFilters = {
  status: 'all', genres: [], decades: [], quality: [], ratings: [], sort: 'added', dir: -1,
};

export const STATUS_OPTIONS: [LibraryStatus, string][] = [
  ['all', 'All'], ['unwatched', 'Unwatched'], ['progress', 'In progress'], ['watched', 'Watched'],
];

/** Key, label, default direction. The score is TMDB's user score (listScore on the server). */
export const SORTS: Record<LibraryKind, [MovieSort, string, 1 | -1][]> = {
  movie: [['added', 'Recently added', -1], ['title', 'Title', 1], ['year', 'Year', -1], ['runtime', 'Runtime', 1], ['score', 'TMDB score', -1]],
  tv: [['added', 'Recently added', -1], ['title', 'Title', 1], ['year', 'Year', -1], ['score', 'TMDB score', -1]],
};

/** [ascending, descending] labels per sort. */
export const SORT_DIRS: Record<MovieSort, [string, string]> = {
  added: ['Oldest', 'Newest'], title: ['A–Z', 'Z–A'], year: ['Oldest', 'Newest'], runtime: ['Shortest', 'Longest'], score: ['Lowest', 'Highest'],
};

type Patch = Partial<ILibraryFilters>;

interface ILibraryContext {
  movie: ILibraryFilters;
  tv: ILibraryFilters;
  patch: (kind: LibraryKind, patch: Patch) => void;
}

const LibraryContext = createContext<ILibraryContext | null>(null);

interface ISaved {
  movie: ILibraryFilters;
  tv: ILibraryFilters;
}

/** Saved per profile, like the web's remembered views (web/src/store/views.ts). */
const storeKey = (userId: string) => `mn.library.v1.${userId.replace(/[^A-Za-z0-9._-]/g, '_')}`;

const strings = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);

/** A stored value, with anything that no longer makes sense (a removed sort, say) put back to the default. */
const filtersRead = (kind: LibraryKind, raw: unknown): ILibraryFilters => {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const sort = SORTS[kind].find(([key]) => key === value.sort)?.[0];
  return {
    status: STATUS_OPTIONS.some(([key]) => key === value.status) ? (value.status as LibraryStatus) : 'all',
    genres: strings(value.genres),
    decades: strings(value.decades),
    quality: kind === 'movie' ? strings(value.quality) : [],
    ratings: strings(value.ratings),
    sort: sort ?? LIBRARY_DEFAULT.sort,
    dir: sort && (value.dir === 1 || value.dir === -1) ? value.dir : LIBRARY_DEFAULT.dir,
  };
};

const DEFAULTS: ISaved = { movie: LIBRARY_DEFAULT, tv: LIBRARY_DEFAULT };

/**
 * Filters and sort for both tabs, remembered on this device for each profile: they come back after
 * the app is closed, and switching profile switches to that profile's own.
 */
export const LibraryStateProvider = ({ children }: { children: ReactNode }) => {
  const { state } = useSession();
  const userId = state.status === 'signedIn' ? state.user.id : 'guest';
  const [saved, setSaved] = useState<{ userId: string; value: ISaved } | null>(null);
  const current = saved?.userId === userId ? saved.value : DEFAULTS;

  useEffect(() => {
    let live = true;
    void SecureStore.getItemAsync(storeKey(userId)).catch(() => null).then((raw) => {
      if (!live) return;
      let parsed: Record<string, unknown> = {};
      try { parsed = raw ? JSON.parse(raw) : {}; } catch { parsed = {}; }
      setSaved((before) => (before?.userId === userId ? before : {
        userId, value: { movie: filtersRead('movie', parsed.movie), tv: filtersRead('tv', parsed.tv) },
      }));
    });
    return () => { live = false; };
  }, [userId]);

  const patch = useCallback((kind: LibraryKind, next: Patch) => {
    setSaved((before) => {
      const base = before?.userId === userId ? before.value : DEFAULTS;
      const value = { ...base, [kind]: { ...base[kind], ...next } };
      void SecureStore.setItemAsync(storeKey(userId), JSON.stringify(value)).catch(() => {});
      return { userId, value };
    });
  }, [userId]);
  const value = useMemo(() => ({ movie: current.movie, tv: current.tv, patch }), [current, patch]);
  return <LibraryContext.Provider value={value}>{children}</LibraryContext.Provider>;
};

export const useLibraryFilters = (kind: LibraryKind) => {
  const value = useContext(LibraryContext);
  if (!value) throw new Error('useLibraryFilters must be inside LibraryStateProvider');
  const { patch } = value;
  const set = useCallback((next: Patch) => patch(kind, next), [patch, kind]);
  return [value[kind], set] as const;
};

export const filtersActive = (filters: ILibraryFilters) =>
  filters.status !== 'all' || filters.genres.length > 0 || filters.decades.length > 0 || filters.quality.length > 0 || filters.ratings.length > 0;

export const FILTERS_CLEARED: Patch = { status: 'all', genres: [], decades: [], quality: [], ratings: [] };

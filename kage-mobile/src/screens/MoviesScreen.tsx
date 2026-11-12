import { IFacetCount, IMovieCard } from '@media-ninja/shared';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';

import { IFacet, LibraryView } from '@/components/LibraryView';
import { movieCard } from '@/lib/cards';
import { useOffline } from '@/lib/connectivity';
import { useDownloads } from '@/lib/downloads';
import { usePullRefresh } from '@/lib/hooks';
import { FacetKey, ILibraryFilters, useLibraryFilters } from '@/lib/library-state';
import { downloadedTitles } from '@/lib/offline-library';
import { useOfflineIndex } from '@/lib/offline-store';
import { useApi } from '@/lib/session';
import { decadeOf, inProgress, titleSortKey } from '@/lib/video';

const PAGE = 60;

const options = (counts: IFacetCount[] | undefined, label: (value: string) => string = (value) => value) =>
  (counts || []).map((row) => ({ value: row.value, label: label(row.value), n: row.n }));

// ---- offline: the downloaded movies, filtered and sorted on the device (like the TV tab) ----

const QUALITY_ORDER = ['4K', '1080p', '720p', 'SD'];
const RATING_ORDER = ['G', 'PG', 'PG-13', 'R', 'NC-17', 'NR'];

const movieStatus = (movie: IMovieCard) => {
  if (movie.watched || movie.playback?.watched) return 'watched';
  return inProgress(movie.playback) ? 'progress' : 'unwatched';
};

const valuesOf: Record<FacetKey, (movie: IMovieCard) => string[]> = {
  genres: (movie) => movie.genres || [],
  decades: (movie) => {
    const decade = decadeOf(movie.year);
    return decade ? [String(decade)] : [];
  },
  quality: (movie) => (movie.quality ? [movie.quality] : []),
  ratings: (movie) => (movie.rating ? [movie.rating] : []),
};

const matches = (movie: IMovieCard, filters: ILibraryFilters, skip?: FacetKey | 'status') => {
  if (skip !== 'status' && filters.status !== 'all' && movieStatus(movie) !== filters.status) return false;
  return (Object.keys(valuesOf) as FacetKey[]).every((key) => {
    if (key === skip || !filters[key].length) return true;
    const values = valuesOf[key](movie);
    return filters[key].some((value) => values.includes(value));
  });
};

const sortValue = (movie: IMovieCard, sort: ILibraryFilters['sort']): number | string => {
  if (sort === 'title') return titleSortKey(movie.title).toLowerCase();
  if (sort === 'year') return movie.year || 0;
  if (sort === 'runtime') return movie.runtime || 0;
  if (sort === 'score') return movie.score || 0;
  return new Date(movie.createdAt || 0).getTime() || 0;
};

const rank = (order: string[]) => (a: string, b: string) => {
  const ai = order.indexOf(a);
  const bi = order.indexOf(b);
  return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi) || a.localeCompare(b);
};

const facetOf = (movies: IMovieCard[], filters: ILibraryFilters, key: FacetKey, label: string, order: (a: string, b: string) => number, labelOf = (value: string) => value): IFacet => {
  const present = [...new Set(movies.flatMap(valuesOf[key]))].sort(order);
  const counts = new Map<string, number>();
  for (const movie of movies) {
    if (!matches(movie, filters, key)) continue;
    for (const value of valuesOf[key](movie)) counts.set(value, (counts.get(value) || 0) + 1);
  }
  return { key, label, options: present.map((value) => ({ value, label: labelOf(value), n: counts.get(value) || 0 })) };
};

/**
 * Movies tab: server-side filters, facet counts and sort (GET /api/movies/browse), paged on scroll.
 * Offline: the downloaded movies, with the same filters applied on the device.
 */
export const MoviesScreen = () => {
  const api = useApi();
  const offline = useOffline();
  const index = useOfflineIndex();
  const { items } = useDownloads();
  const [filters] = useLibraryFilters('movie');
  const query = useInfiniteQuery({
    queryKey: ['movies', 'browse', filters],
    queryFn: ({ pageParam }) => api.moviesBrowse({
      status: filters.status,
      genres: filters.genres,
      decades: filters.decades.map(Number),
      quality: filters.quality,
      ratings: filters.ratings,
      sort: filters.sort,
      dir: filters.dir === 1 ? 'asc' : 'desc',
      offset: pageParam,
      limit: PAGE,
      facets: pageParam === 0,
    }),
    initialPageParam: 0,
    getNextPageParam: (last) => {
      const next = last.offset + last.items.length;
      return last.items.length && next < last.total ? next : undefined;
    },
    placeholderData: keepPreviousData,
  });
  const { data, error, refetch, isFetchingNextPage, hasNextPage, fetchNextPage } = query;
  const pull = usePullRefresh(refetch);

  // Back from a movie or the player: watched marks and progress moved.
  useFocusEffect(useCallback(() => { void refetch(); }, [refetch]));

  if (offline) {
    const movies = downloadedTitles(index, items).movies;
    const results = movies.filter((movie) => matches(movie, filters)).sort((a, b) => {
      const av = sortValue(a, filters.sort);
      const bv = sortValue(b, filters.sort);
      const cmp = typeof av === 'string' ? av.localeCompare(String(bv)) : av - Number(bv);
      return cmp * filters.dir || titleSortKey(a.title).localeCompare(titleSortKey(b.title));
    });
    return (
      <LibraryView
        kind="movie"
        title="Movies"
        countText={`${results.length === movies.length ? movies.length : `${results.length} of ${movies.length}`} on this tablet`}
        cards={results.map(movieCard)}
        facets={[
          facetOf(movies, filters, 'genres', 'Genre', (a, b) => a.localeCompare(b)),
          facetOf(movies, filters, 'decades', 'Decade', (a, b) => Number(b) - Number(a), (value) => `${value}s`),
          facetOf(movies, filters, 'quality', 'Resolution', rank(QUALITY_ORDER)),
          facetOf(movies, filters, 'ratings', 'Rating', rank(RATING_ORDER)),
        ]}
        loading={false}
        error={null}
        onRetry={() => {}}
        emptyText="No movies on this tablet."
      />
    );
  }

  const first = data?.pages[0];
  const facets = first?.facets;
  const total = first?.total ?? 0;
  const libraryTotal = first?.libraryTotal ?? 0;
  const facetList: IFacet[] = [
    { key: 'genres', label: 'Genre', options: options(facets?.genres) },
    { key: 'decades', label: 'Decade', options: options(facets?.decades, (value) => `${value}s`) },
    { key: 'quality', label: 'Resolution', options: options(facets?.quality) },
    { key: 'ratings', label: 'Rating', options: options(facets?.ratings) },
  ];

  return (
    <LibraryView
      kind="movie"
      title="Movies"
      countText={first ? (total === libraryTotal ? libraryTotal.toLocaleString('en-US') : `${total.toLocaleString('en-US')} of ${libraryTotal.toLocaleString('en-US')}`) : ''}
      cards={(data?.pages || []).flatMap((page) => page.items).map(movieCard)}
      facets={facetList}
      loading={!data}
      error={error ? 'Couldn’t load your movies.' : null}
      onRetry={() => void refetch()}
      refreshing={pull.refreshing}
      onRefresh={pull.onRefresh}
      onEndReached={() => { if (hasNextPage && !isFetchingNextPage) void fetchNextPage(); }}
      loadingMore={isFetchingNextPage}
    />
  );
};

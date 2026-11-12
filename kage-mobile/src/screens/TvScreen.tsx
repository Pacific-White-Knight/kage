import { ISeriesCard } from '@media-ninja/shared';
import { useQuery } from '@tanstack/react-query';
import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';

import { IFacet, LibraryView } from '@/components/LibraryView';
import { showCard } from '@/lib/cards';
import { useOffline } from '@/lib/connectivity';
import { useDownloads } from '@/lib/downloads';
import { usePullRefresh } from '@/lib/hooks';
import { FacetKey, ILibraryFilters, useLibraryFilters } from '@/lib/library-state';
import { downloadedTitles } from '@/lib/offline-library';
import { useOfflineIndex } from '@/lib/offline-store';
import { useApi } from '@/lib/session';
import { decadeOf, showStatus, titleSortKey } from '@/lib/video';

const RATING_ORDER = ['TV-Y', 'TV-Y7', 'TV-G', 'TV-PG', 'TV-14', 'TV-MA'];

type TvFacet = Exclude<FacetKey, 'quality'>;

const valuesOf: Record<TvFacet, (show: ISeriesCard) => string[]> = {
  genres: (show) => show.genres || [],
  decades: (show) => {
    const decade = decadeOf(show.year);
    return decade ? [String(decade)] : [];
  },
  ratings: (show) => (show.rating ? [show.rating] : []),
};

/** Passes every active filter except `skip` (facet counts leave their own filter out). */
const matches = (show: ISeriesCard, filters: ILibraryFilters, skip?: TvFacet | 'status') => {
  if (skip !== 'status' && filters.status !== 'all' && showStatus(show) !== filters.status) return false;
  return (Object.keys(valuesOf) as TvFacet[]).every((key) => {
    if (key === skip || !filters[key].length) return true;
    const values = valuesOf[key](show);
    return filters[key].some((value) => values.includes(value));
  });
};

const sortValue = (show: ISeriesCard, sort: ILibraryFilters['sort']): number | string => {
  if (sort === 'title') return titleSortKey(show.title).toLowerCase();
  if (sort === 'year') return show.year || 0;
  if (sort === 'score') return show.score || 0;
  return new Date(show.createdAt || 0).getTime() || 0;
};

const facetOf = (shows: ISeriesCard[], filters: ILibraryFilters, key: TvFacet, label: string, order: (a: string, b: string) => number, labelOf = (value: string) => value): IFacet => {
  const present = [...new Set(shows.flatMap(valuesOf[key]))].sort(order);
  const counts = new Map<string, number>();
  for (const show of shows) {
    if (!matches(show, filters, key)) continue;
    for (const value of valuesOf[key](show)) counts.set(value, (counts.get(value) || 0) + 1);
  }
  return { key, label, options: present.map((value) => ({ value, label: labelOf(value), n: counts.get(value) || 0 })) };
};

const ratingRank = (value: string) => {
  const index = RATING_ORDER.indexOf(value);
  return index < 0 ? 99 : index;
};

/** TV tab: every show (GET /api/series), filtered and sorted on the device. Offline: the downloaded shows. */
export const TvScreen = () => {
  const api = useApi();
  const offline = useOffline();
  const index = useOfflineIndex();
  const { items } = useDownloads();
  const [filters] = useLibraryFilters('tv');
  const { data, error, refetch } = useQuery({ queryKey: ['shows'], queryFn: () => api.shows() });
  const pull = usePullRefresh(refetch);
  useFocusEffect(useCallback(() => { void refetch(); }, [refetch]));

  const shows = offline ? downloadedTitles(index, items).shows : data || [];
  const sign = filters.dir;
  const results = shows.filter((show) => matches(show, filters)).sort((a, b) => {
    const av = sortValue(a, filters.sort);
    const bv = sortValue(b, filters.sort);
    const cmp = typeof av === 'string' ? av.localeCompare(String(bv)) : av - Number(bv);
    return cmp * sign || titleSortKey(a.title).localeCompare(titleSortKey(b.title));
  });

  const facets: IFacet[] = [
    facetOf(shows, filters, 'genres', 'Genre', (a, b) => a.localeCompare(b)),
    facetOf(shows, filters, 'decades', 'Decade', (a, b) => Number(b) - Number(a), (value) => `${value}s`),
    facetOf(shows, filters, 'ratings', 'Rating', (a, b) => ratingRank(a) - ratingRank(b) || a.localeCompare(b)),
  ];

  return (
    <LibraryView
      kind="tv"
      title="TV Shows"
      countText={data || offline
        ? `${results.length === shows.length ? shows.length.toLocaleString('en-US') : `${results.length.toLocaleString('en-US')} of ${shows.length.toLocaleString('en-US')}`}${offline ? ' on this tablet' : ''}`
        : ''}
      cards={results.map(showCard)}
      facets={facets}
      loading={!data && !offline}
      error={error ? 'Couldn’t load your shows.' : null}
      onRetry={() => void refetch()}
      refreshing={pull.refreshing}
      onRefresh={offline ? undefined : pull.onRefresh}
      emptyText={offline ? 'No shows on this tablet.' : undefined}
    />
  );
};

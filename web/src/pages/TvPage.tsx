import { useCallback, useEffect, useMemo, useState } from 'react';
import { getJson } from '../api';
import { FilterMenu, LibrarySegment, LibrarySort, LibraryToolbar } from '../components/LibraryToolbar';
import { PageShell } from '../components/PageShell';
import { PosterCard, posterRowHeight } from '../components/PosterCard';
import { LibrarySkeleton } from '../components/Skeleton';
import { VirtualGrid } from '../components/VirtualGrid';
import { titleSortKey } from '../lib/format';
import { isSign, numberList, oneOf, stringList, useViewState } from '../store/views';
import { ISeriesCard } from '../types';

type Status = 'all' | 'unwatched' | 'progress' | 'watched';
type SortKey = 'added' | 'title' | 'year' | 'unwatched' | 'seasons';
type Skip = 'status' | 'genres' | 'decades' | 'ratings';

const STATUS: Array<[Status, string]> = [
  ['all', 'All'],
  ['unwatched', 'Unwatched'],
  ['progress', 'In progress'],
  ['watched', 'Watched'],
];
const SORTS: Array<[SortKey, string, number]> = [
  ['added', 'Date added', -1],
  ['title', 'Title', 1],
  ['year', 'First aired', -1],
  ['unwatched', 'Unwatched episodes', -1],
  ['seasons', 'Seasons', -1],
];
const RATING_ORDER = ['TV-Y', 'TV-Y7', 'TV-G', 'TV-PG', 'TV-14', 'TV-MA'];

const stateOf = (row: ISeriesCard): Exclude<Status, 'all'> => {
  const episodes = row.episodeCount || 0;
  const seen = episodes - (row.unwatchedCount || 0);
  if (seen <= 0) return 'unwatched';
  if (seen >= episodes) return 'watched';
  return 'progress';
};

const decadeOf = (row: ISeriesCard) => (row.year ? Math.floor(row.year / 10) * 10 : null);

export const TvPage = () => {
  const [rows, setRows] = useState<ISeriesCard[] | null>(null);
  // Sort and filters are remembered per user (store/views): kept across refreshes and visits.
  const [status, setStatus] = useViewState<Status>('tv.status', 'all', oneOf(STATUS.map(([key]) => key)));
  const [genres, setGenres] = useViewState<string[]>('tv.genres', [], stringList);
  const [decades, setDecades] = useViewState<number[]>('tv.decades', [], numberList);
  const [ratings, setRatings] = useViewState<string[]>('tv.ratings', [], stringList);
  const [sort, setSort] = useViewState<SortKey>('tv.sort', 'added', oneOf(SORTS.map(([key]) => key)));
  const [dir, setDir] = useViewState<number>('tv.dir', -1, isSign);
  const [sortOpen, setSortOpen] = useState(false);
  const [openMenu, setOpenMenu] = useState<string | null>(null);

  useEffect(() => {
    void getJson<ISeriesCard[]>('/api/series').then(setRows);
  }, []);

  const closeMenus = useCallback(() => {
    setSortOpen(false);
    setOpenMenu(null);
  }, []);

  const list = rows || [];
  const match = (row: ISeriesCard, skip?: Skip) => {
    if (skip !== 'status' && status !== 'all' && stateOf(row) !== status) return false;
    if (skip !== 'genres' && genres.length && !genres.some((g) => (row.genres || []).includes(g))) return false;
    if (skip !== 'decades' && decades.length && !decades.includes(decadeOf(row) as number)) return false;
    if (skip !== 'ratings' && ratings.length && !ratings.includes(row.rating || '')) return false;
    return true;
  };

  const GENRES = useMemo(() => [...new Set(list.flatMap((row) => row.genres || []))].sort(), [list]);
  const DECADES = useMemo(
    () => [...new Set(list.map(decadeOf).filter((year): year is number => year != null))].sort((a, b) => b - a),
    [list],
  );
  const RATINGS = useMemo(() => {
    const found = [...new Set(list.map((row) => row.rating).filter((value): value is string => Boolean(value)))];
    return found.sort((a, b) => {
      const ai = RATING_ORDER.indexOf(a);
      const bi = RATING_ORDER.indexOf(b);
      return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi) || a.localeCompare(b);
    });
  }, [list]);

  const results = useMemo(() => {
    const sign = dir;
    return [...list.filter((row) => match(row))].sort((a, b) => {
      if (sort === 'title') return titleSortKey(a.title).localeCompare(titleSortKey(b.title)) * sign;
      if (sort === 'year') return ((a.year || 0) - (b.year || 0)) * sign;
      if (sort === 'unwatched') return ((a.unwatchedCount || 0) - (b.unwatchedCount || 0)) * sign;
      if (sort === 'seasons') return ((a.seasonCount || 0) - (b.seasonCount || 0)) * sign;
      return String(a.createdAt || '').localeCompare(String(b.createdAt || '')) * sign;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list, status, genres, decades, ratings, sort, dir]);

  const menuItems = (values: string[], selected: string[], skip: Skip, has: (row: ISeriesCard, value: string) => boolean, labelOf: (value: string) => string = (value) => value) => (
    values.map((value) => {
      const on = selected.includes(value);
      const n = list.filter((row) => match(row, skip) && has(row, value)).length;
      return {
        value,
        label: labelOf(value),
        n,
        on,
        color: on ? '#F2F0EB' : (n ? '#A8A6A0' : '#4A4943'),
        ring: on ? '#E8BC5A' : '#4A4943',
        box: on ? '#E8BC5A' : 'transparent',
      };
    })
  );

  const filterMenus = [
    { key: 'genres', label: 'Genre', selected: genres.length, items: menuItems(GENRES, genres, 'genres', (row, value) => (row.genres || []).includes(value)) },
    { key: 'decades', label: 'First aired', selected: decades.length, items: menuItems(DECADES.map(String), decades.map(String), 'decades', (row, value) => decadeOf(row) === Number(value), (value) => `${value}s`) },
    ...(RATINGS.length ? [{ key: 'ratings', label: 'Rating', selected: ratings.length, items: menuItems(RATINGS, ratings, 'ratings', (row, value) => row.rating === value) }] : []),
  ];

  const hasFilters = status !== 'all' || genres.length > 0 || decades.length > 0 || ratings.length > 0;
  const sortDef = SORTS.find((row) => row[0] === sort)?.[2] || -1;
  const sortLabel = `${SORTS.find((row) => row[0] === sort)?.[1] || ''}${dir === sortDef ? '' : ' (reversed)'}`;

  const pickFacet = (key: string, value: string) => {
    if (key === 'genres') setGenres((prev) => prev.includes(value) ? prev.filter((item) => item !== value) : [...prev, value]);
    else if (key === 'decades') {
      const year = Number(value);
      setDecades((prev) => prev.includes(year) ? prev.filter((item) => item !== year) : [...prev, year]);
    } else {
      setRatings((prev) => prev.includes(value) ? prev.filter((item) => item !== value) : [...prev, value]);
    }
  };

  const clearFacet = (key: string) => {
    if (key === 'genres') setGenres([]);
    else if (key === 'decades') setDecades([]);
    else setRatings([]);
    setOpenMenu(null);
  };

  const clearAll = () => {
    setStatus('all');
    setGenres([]);
    setDecades([]);
    setRatings([]);
  };

  if (!rows) {
    return (
      <PageShell flush>
        <LibrarySkeleton />
      </PageShell>
    );
  }

  return (
    <PageShell flush>
      <LibraryToolbar>
        <LibrarySegment
          options={STATUS.map(([key, label]) => ({
            key,
            label,
            on: status === key,
            onPick: () => setStatus(key),
          }))}
        />
        {filterMenus.map((menu) => (
          <FilterMenu
            key={menu.key}
            label={menu.label}
            count={menu.selected}
            open={openMenu === menu.key}
            active={menu.selected > 0}
            items={menu.items}
            onToggle={() => { setOpenMenu(openMenu === menu.key ? null : menu.key); setSortOpen(false); }}
            onClose={closeMenus}
            onPick={(value) => pickFacet(menu.key, value)}
            onClear={() => clearFacet(menu.key)}
          />
        ))}
        <div className="ml-auto flex min-h-8 flex-wrap items-center justify-end gap-2">
          <span className="mr-2 whitespace-nowrap text-sm text-text-2">{hasFilters ? `${results.length} of ${rows.length}` : `All ${rows.length}`}</span>
          {hasFilters ? (
            <button type="button" className="whitespace-nowrap text-[13px] text-accent" onClick={clearAll}>Clear all</button>
          ) : null}
          <LibrarySort
            open={sortOpen}
            label={sortLabel}
            onClose={closeMenus}
            onToggle={() => { setSortOpen((open) => !open); setOpenMenu(null); }}
            options={SORTS.map(([key, label, def]) => ({
              key,
              label,
              color: key === sort ? '#F2F0EB' : '#A8A6A0',
              mark: key === sort ? (dir === def ? '✓' : '↕') : '',
              onPick: () => {
                if (sort === key) setDir((value) => -value);
                else {
                  setSort(key);
                  setDir(def);
                }
                setSortOpen(false);
              },
            }))}
          />
        </div>
      </LibraryToolbar>

      {results.length ? (
        <VirtualGrid
          items={results}
          itemKey={(row) => row.id}
          minColumnWidth={160}
          columnGap={20}
          rowGap={28}
          estimateRowHeight={posterRowHeight}
          renderItem={(row) => (
            <PosterCard
              key={row.id}
              to={`/tv/${row.id}`}
              title={row.title}
              subtitle={[
                row.year ? String(row.year) : '',
                row.seasonCount ? `${row.seasonCount} season${row.seasonCount === 1 ? '' : 's'}` : '',
                (row.stores || []).map((store) => store.name).join(', '),
              ].filter(Boolean).join(' · ')}
              imageUrl={row.posterUrl}
              unwatchedCount={row.unwatchedCount}
              quality={!row.episodeCount ? row.stores?.[0]?.short : null}
              widthClass="w-full"
              overlaySize="text-[17px]"
            />
          )}
        />
      ) : (
        <div className="flex flex-col items-center gap-4 rounded-xl border border-dashed border-line px-6 py-24 text-center">
          <div className="font-display text-[22px] font-medium">No shows match these filters</div>
          <div className="text-sm text-text-2">Try removing a filter or clearing the search.</div>
          <button type="button" className="flex h-10 items-center rounded-lg bg-accent px-[18px] text-sm font-semibold text-accent-on" onClick={clearAll}>
            Clear all filters
          </button>
        </div>
      )}
    </PageShell>
  );
};

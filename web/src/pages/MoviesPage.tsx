import { useCallback, useEffect, useRef, useState } from 'react';
import { getJson } from '../api';
import { Menu } from '../components/Menu';
import { PageShell } from '../components/PageShell';
import { PosterCard } from '../components/PosterCard';
import { LibrarySkeleton } from '../components/Skeleton';
import { progressRatio, runtimeLabel } from '../lib/format';
import { IFacetCount, IMovieBrowseFacets, IMovieBrowsePage, IMovieCard, MovieBrowseStatus } from '../types';

type Status = MovieBrowseStatus;
type SortKey = 'added' | 'title' | 'year' | 'score' | 'runtime';

const PAGE_SIZE = 48;
const SEARCH_DEBOUNCE_MS = 250;

const STATUS: Array<[Status, string]> = [
  ['all', 'All'],
  ['unwatched', 'Unwatched'],
  ['progress', 'In progress'],
  ['watched', 'Watched'],
];
const SORTS: Array<[SortKey, string, number]> = [
  ['added', 'Date added', -1],
  ['title', 'Title', 1],
  ['year', 'Release year', -1],
  ['score', 'Rating', -1],
  ['runtime', 'Runtime', 1],
];

const inProgress = (movie: IMovieCard) => {
  const pos = movie.playback?.positionSeconds || 0;
  const dur = movie.playback?.durationSeconds || 0;
  return !movie.watched && pos > 8 && dur > 0 && pos / dur < 0.9;
};

interface IBrowseFilters {
  q: string;
  status: Status;
  genres: string[];
  decades: number[];
  ratings: string[];
  res: string[];
  sort: SortKey;
  dir: number;
}

const browseUrl = (filters: IBrowseFilters, offset: number, withFacets: boolean) => {
  const params = new URLSearchParams({
    offset: String(offset),
    limit: String(PAGE_SIZE),
    sort: filters.sort,
    dir: filters.dir === 1 ? 'asc' : 'desc',
  });
  if (filters.q) params.set('q', filters.q);
  if (filters.status !== 'all') params.set('status', filters.status);
  if (filters.genres.length) params.set('genres', filters.genres.join(','));
  if (filters.decades.length) params.set('decades', filters.decades.join(','));
  if (filters.ratings.length) params.set('ratings', filters.ratings.join(','));
  if (filters.res.length) params.set('quality', filters.res.join(','));
  if (withFacets) params.set('facets', '1');
  return `/api/movies/browse?${params}`;
};

export const MoviesPage = () => {
  const [items, setItems] = useState<IMovieCard[]>([]);
  const [total, setTotal] = useState(0);
  const [libraryTotal, setLibraryTotal] = useState(0);
  const [facets, setFacets] = useState<IMovieBrowseFacets | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [q, setQ] = useState('');
  const [qApplied, setQApplied] = useState('');
  const [status, setStatus] = useState<Status>('all');
  const [genres, setGenres] = useState<string[]>([]);
  const [decades, setDecades] = useState<number[]>([]);
  const [ratings, setRatings] = useState<string[]>([]);
  const [res, setRes] = useState<string[]>([]);
  const [sort, setSort] = useState<SortKey>('added');
  const [dir, setDir] = useState(-1);
  const [sortOpen, setSortOpen] = useState(false);
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  // Bumped on every filter change so responses for an older query are dropped.
  const generation = useRef(0);
  const loadingRef = useRef(false);

  const filters: IBrowseFilters = { q: qApplied, status, genres, decades, ratings, res, sort, dir };
  const filtersKey = JSON.stringify(filters);
  const filtersRef = useRef(filters);
  filtersRef.current = filters;

  useEffect(() => {
    const timer = window.setTimeout(() => setQApplied(q.trim()), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [q]);

  // First page (with facet counts) whenever any filter or the sort changes.
  useEffect(() => {
    const gen = generation.current + 1;
    generation.current = gen;
    loadingRef.current = true;
    setLoading(true);
    setRefreshing(true);
    void getJson<IMovieBrowsePage>(browseUrl(filtersRef.current, 0, true)).then((page) => {
      if (gen !== generation.current) return;
      setItems(page.items);
      setTotal(page.total);
      setLibraryTotal(page.libraryTotal);
      if (page.facets) setFacets(page.facets);
    }).finally(() => {
      if (gen !== generation.current) return;
      loadingRef.current = false;
      setLoading(false);
      setRefreshing(false);
    });
  }, [filtersKey]);

  const loadMore = useCallback(() => {
    if (loadingRef.current || items.length >= total) return;
    const gen = generation.current;
    loadingRef.current = true;
    setLoading(true);
    void getJson<IMovieBrowsePage>(browseUrl(filtersRef.current, items.length, false)).then((page) => {
      if (gen !== generation.current) return;
      setItems((prev) => {
        const seen = new Set(prev.map((movie) => movie.id));
        return [...prev, ...page.items.filter((movie) => !seen.has(movie.id))];
      });
      setTotal(page.total);
    }).finally(() => {
      if (gen !== generation.current) return;
      loadingRef.current = false;
      setLoading(false);
    });
  }, [items.length, total]);

  // Fetch the next page while the end of the grid is still well below the viewport.
  useEffect(() => {
    const el = sentinelRef.current;
    if (!el) return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) loadMore();
    }, { rootMargin: '1200px 0px' });
    observer.observe(el);
    return () => observer.disconnect();
  }, [loadMore, facets]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === '/' && document.activeElement !== searchRef.current) {
        event.preventDefault();
        searchRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const closeMenus = useCallback(() => {
    setSortOpen(false);
    setOpenMenu(null);
  }, []);

  const toggle = (list: string[], value: string, set: (next: string[]) => void) => {
    set(list.includes(value) ? list.filter((item) => item !== value) : [...list, value]);
  };
  const toggleNum = (list: number[], value: number, set: (next: number[]) => void) => {
    set(list.includes(value) ? list.filter((item) => item !== value) : [...list, value]);
  };

  const sortDef = SORTS.find((row) => row[0] === sort)?.[2] || -1;
  const sortLabel = `${SORTS.find((row) => row[0] === sort)?.[1] || ''}${dir === sortDef ? '' : ' (reversed)'}`;

  const statusOpts = STATUS.map(([key, label]) => ({
    key, label, on: status === key, n: facets?.status[key] ?? 0,
  }));

  const menuItems = (counts: IFacetCount[], selected: string[], labelOf: (value: string) => string = (value) => value) => (
    counts.map(({ value, n }) => {
      const on = selected.includes(value);
      return {
        value, label: labelOf(value), n, on,
        color: on ? '#F2F0EB' : (n ? '#A8A6A0' : '#4A4943'),
        ring: on ? '#E8BC5A' : '#4A4943',
        box: on ? '#E8BC5A' : 'transparent',
      };
    })
  );

  const facet = (key: string, label: string, selectedCount: number, list: ReturnType<typeof menuItems>) => {
    const open = openMenu === key;
    const active = selectedCount > 0;
    return {
      key, label, open, active,
      btnLabel: active ? `${label} · ${selectedCount}` : label,
      bg: active ? '#E8BC5A' : (open ? '#1C1C21' : 'transparent'),
      color: active ? '#1A1200' : '#F2F0EB',
      border: active ? '#E8BC5A' : '#2E2E36',
      items: list,
    };
  };

  const filterMenus = facets ? [
    facet('genres', 'Genre', genres.length, menuItems(facets.genres, genres)),
    facet('decades', 'Decade', decades.length, menuItems(facets.decades, decades.map(String), (value) => `${value}s`)),
    ...(facets.ratings.length ? [facet('ratings', 'Rating', ratings.length, menuItems(facets.ratings, ratings))] : []),
    ...(facets.quality.length ? [facet('res', 'Quality', res.length, menuItems(facets.quality, res))] : []),
  ] : [];

  const chips: Array<{ label: string; remove: () => void }> = [];
  if (status !== 'all') chips.push({ label: STATUS.find((row) => row[0] === status)?.[1] || status, remove: () => setStatus('all') });
  genres.forEach((g) => chips.push({ label: g, remove: () => toggle(genres, g, setGenres) }));
  decades.forEach((d) => chips.push({ label: `${d}s`, remove: () => toggleNum(decades, d, setDecades) }));
  ratings.forEach((r) => chips.push({ label: r, remove: () => toggle(ratings, r, setRatings) }));
  res.forEach((r) => chips.push({ label: r, remove: () => toggle(res, r, setRes) }));
  if (q) chips.push({ label: `“${q}”`, remove: () => setQ('') });
  const hasFilters = chips.length > 0;

  const clearAll = () => {
    setStatus('all');
    setGenres([]);
    setDecades([]);
    setRatings([]);
    setRes([]);
    setQ('');
  };

  const pickFacet = (key: string, value: string) => {
    if (key === 'genres') toggle(genres, value, setGenres);
    else if (key === 'decades') toggleNum(decades, Number(value), setDecades);
    else if (key === 'ratings') toggle(ratings, value, setRatings);
    else toggle(res, value, setRes);
  };

  const clearFacet = (key: string) => {
    if (key === 'genres') setGenres([]);
    else if (key === 'decades') setDecades([]);
    else if (key === 'ratings') setRatings([]);
    else setRes([]);
    setOpenMenu(null);
  };

  if (!facets) {
    return (
      <PageShell>
        <LibrarySkeleton title="Movies" />
      </PageShell>
    );
  }

  return (
    <PageShell>
      <div className="mb-8 flex flex-wrap items-end gap-x-6 gap-y-4">
        <div className="mr-auto flex items-baseline gap-3.5">
          <h1 className="font-display text-[44px] font-bold leading-none tracking-[-0.025em]">Movies</h1>
          <span className="font-mono text-[13px] text-text-3">{`${libraryTotal} movies`}</span>
        </div>
        <div className="flex h-10 min-w-[180px] max-w-[300px] flex-[0_1_300px] items-center gap-2.5 rounded-lg border border-line bg-surface-1 px-3 focus-within:border-accent">
          <span className="text-sm text-text-3">⌕</span>
          <input
            ref={searchRef}
            value={q}
            onChange={(event) => setQ(event.target.value)}
            placeholder="Filter movies"
            className="min-w-0 flex-1 bg-transparent text-sm text-text-1 outline-none"
          />
          {q ? (
            <button type="button" className="text-sm text-text-3" onClick={() => setQ('')}>×</button>
          ) : (
            <span className="rounded border border-line px-1.5 py-px font-mono text-[11px] text-text-3">/</span>
          )}
        </div>
        <Menu open={sortOpen} onClose={closeMenus}>
          <button
            type="button"
            className="flex h-10 items-center gap-2 whitespace-nowrap rounded-lg border border-line px-3.5 text-sm hover:bg-surface-1"
            onClick={() => { setSortOpen((open) => !open); setOpenMenu(null); }}
          >
            <span className="text-text-3">Sort</span>
            <span>{sortLabel}</span>
            <span className="text-text-3">▾</span>
          </button>
          {sortOpen ? (
            <div className="absolute right-0 top-[46px] z-[5] w-[220px] rounded-[10px] border border-line bg-surface-2 p-1.5 shadow-[0_16px_40px_#00000099]">
              {SORTS.map(([key, label, def]) => (
                <button
                  key={key}
                  type="button"
                  className="flex h-9 w-full items-center gap-2.5 rounded-md px-2.5 text-sm hover:bg-surface-3"
                  style={{ color: key === sort ? '#F2F0EB' : '#A8A6A0' }}
                  onClick={() => {
                    if (sort === key) setDir((value) => -value);
                    else {
                      setSort(key);
                      setDir(def);
                    }
                    setSortOpen(false);
                  }}
                >
                  <span className="flex-1 text-left">{label}</span>
                  <span className="font-mono text-xs text-accent">{key === sort ? (dir === def ? '✓' : '↕') : ''}</span>
                </button>
              ))}
            </div>
          ) : null}
        </Menu>
      </div>

      <div className="mb-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-b border-surface-2 pb-5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="mr-2 flex gap-0.5 rounded-lg border border-line bg-surface-1 p-[3px]">
            {statusOpts.map((opt) => (
              <button
                key={opt.key}
                type="button"
                className="flex h-[30px] items-center whitespace-nowrap rounded-md px-3 text-[13px] font-medium"
                style={{ background: opt.on ? '#E8BC5A' : 'transparent', color: opt.on ? '#1A1200' : '#A8A6A0' }}
                onClick={() => setStatus(opt.key)}
              >
                {opt.label}
              </button>
            ))}
          </div>
          {filterMenus.map((menu) => (
            <Menu key={menu.key} open={menu.open} onClose={closeMenus}>
              <button
                type="button"
                className="flex h-[38px] items-center gap-2 whitespace-nowrap rounded-lg border px-3 text-[13px] font-medium"
                style={{ background: menu.bg, color: menu.color, borderColor: menu.border }}
                onClick={() => { setOpenMenu(menu.open ? null : menu.key); setSortOpen(false); }}
              >
                {menu.btnLabel}
                <span className="text-[10px] opacity-70">▾</span>
              </button>
              {menu.open ? (
                <div className="absolute left-0 top-11 z-[7] max-h-[380px] min-w-[230px] overflow-y-auto rounded-[10px] border border-line bg-surface-2 p-1.5 shadow-[0_16px_40px_#00000099]">
                  {menu.items.map((item) => (
                    <button
                      key={item.value}
                      type="button"
                      className="flex h-[34px] w-full items-center gap-2.5 rounded-md px-2.5 text-sm hover:bg-surface-3"
                      style={{ color: item.color }}
                      onClick={() => pickFacet(menu.key, item.value)}
                    >
                      <span
                        className="flex h-3.5 w-3.5 items-center justify-center rounded-[3px] border text-[10px] leading-none text-accent-on"
                        style={{ borderColor: item.ring, background: item.box }}
                      >
                        {item.on ? '✓' : ''}
                      </span>
                      <span className="flex-1 whitespace-nowrap text-left">{item.label}</span>
                      <span className="font-mono text-[11px] text-text-3">{item.n}</span>
                    </button>
                  ))}
                  {menu.active ? (
                    <button type="button" className="mt-1.5 w-full border-t border-line px-2.5 pb-1 pt-2.5 text-left text-[13px] text-accent" onClick={() => clearFacet(menu.key)}>
                      Clear {menu.label.toLowerCase()}
                    </button>
                  ) : null}
                </div>
              ) : null}
            </Menu>
          ))}
        </div>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          <span className="text-sm text-text-2">{hasFilters ? `${total} of ${libraryTotal}` : `All ${libraryTotal}`}</span>
          {chips.map((chip) => (
            <button
              key={chip.label}
              type="button"
              className="flex h-[30px] items-center gap-2 whitespace-nowrap rounded bg-surface-3 px-2.5 text-[13px] text-text-1 hover:bg-line hover:text-text-1"
              onClick={chip.remove}
            >
              {chip.label}<span className="text-text-3">×</span>
            </button>
          ))}
          {hasFilters ? (
            <button type="button" className="text-[13px] text-accent" onClick={clearAll}>Clear all</button>
          ) : null}
        </div>
      </div>

      {items.length ? (
        <>
          <div className={`grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-x-5 gap-y-7 transition-opacity ${refreshing ? 'opacity-50' : ''}`}>
            {items.map((movie) => {
              const ratio = progressRatio(movie.playback?.positionSeconds || 0, movie.playback?.durationSeconds || 0, movie.watched);
              return (
                <PosterCard
                  key={movie.id}
                  to={`/movies/${movie.id}`}
                  title={movie.title}
                  subtitle={[movie.year, runtimeLabel(movie.runtime)].filter(Boolean).join(' · ')}
                  imageUrl={movie.posterUrl}
                  watched={movie.watched}
                  quality={movie.quality}
                  progress={inProgress(movie) ? ratio : 0}
                  widthClass="w-full"
                  overlaySize="text-[17px]"
                />
              );
            })}
          </div>
          <div ref={sentinelRef} className="flex h-16 items-center justify-center font-mono text-xs text-text-3">
            {loading && items.length < total ? 'Loading more…' : ''}
          </div>
        </>
      ) : loading ? null : (
        <div className="flex flex-col items-center gap-4 rounded-xl border border-dashed border-line px-6 py-24 text-center">
          <div className="font-display text-[22px] font-medium">No movies match these filters</div>
          <div className="text-sm text-text-2">Try removing a filter or clearing the search.</div>
          <button type="button" className="flex h-10 items-center rounded-lg bg-accent px-[18px] text-sm font-semibold text-accent-on" onClick={clearAll}>
            Clear all filters
          </button>
        </div>
      )}
    </PageShell>
  );
};

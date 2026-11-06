import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getJson } from '../api';
import { Menu } from '../components/Menu';
import { PageShell } from '../components/PageShell';
import { PosterCard } from '../components/PosterCard';
import { LibrarySkeleton } from '../components/Skeleton';
import { progressRatio, runtimeLabel } from '../lib/format';
import { IMovieCard } from '../types';

type Status = 'all' | 'unwatched' | 'progress' | 'watched';
type SortKey = 'added' | 'title' | 'year' | 'score' | 'runtime';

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

export const MoviesPage = () => {
  const [movies, setMovies] = useState<IMovieCard[] | null>(null);
  const [q, setQ] = useState('');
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

  useEffect(() => {
    void getJson<IMovieCard[]>('/api/movies').then(setMovies);
  }, []);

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

  const match = (movie: IMovieCard, skip?: string) => {
    const progress = inProgress(movie);
    if (skip !== 'status') {
      if (status === 'unwatched' && (movie.watched || progress)) return false;
      if (status === 'progress' && !progress) return false;
      if (status === 'watched' && !movie.watched) return false;
    }
    if (skip !== 'genres' && genres.length && !genres.some((g) => (movie.genres || []).includes(g))) return false;
    const decade = movie.year ? Math.floor(movie.year / 10) * 10 : 0;
    if (skip !== 'decades' && decades.length && !decades.includes(decade)) return false;
    if (skip !== 'ratings' && ratings.length && !ratings.includes(movie.rating || 'NR')) return false;
    if (skip !== 'res' && res.length && !res.includes(movie.quality || '')) return false;
    if (q && !movie.title.toLowerCase().includes(q.toLowerCase())) return false;
    return true;
  };

  const toggle = (list: string[], value: string, set: (next: string[]) => void) => {
    set(list.includes(value) ? list.filter((item) => item !== value) : [...list, value]);
  };
  const toggleNum = (list: number[], value: number, set: (next: number[]) => void) => {
    set(list.includes(value) ? list.filter((item) => item !== value) : [...list, value]);
  };

  const list = movies || [];
  const GENRES = useMemo(() => [...new Set(list.flatMap((movie) => movie.genres || []))].sort(), [list]);
  const DECADES = useMemo(
    () => [...new Set(list.map((movie) => (movie.year ? Math.floor(movie.year / 10) * 10 : 0)).filter(Boolean))].sort((a, b) => b - a),
    [list],
  );
  const RATINGS = useMemo(
    () => [...new Set(list.map((movie) => movie.rating).filter(Boolean) as string[])].sort(),
    [list],
  );
  const RES = useMemo(
    () => [...new Set(list.map((movie) => movie.quality).filter(Boolean) as string[])],
    [list],
  );

  const results = list.filter((movie) => match(movie)).sort((a, b) => {
    const pick = (movie: IMovieCard) => {
      if (sort === 'added') return new Date(movie.createdAt || 0).getTime();
      if (sort === 'title') return movie.title;
      if (sort === 'year') return movie.year || 0;
      if (sort === 'score') return movie.score || 0;
      return movie.runtime || 0;
    };
    const av = pick(a);
    const bv = pick(b);
    const cmp = typeof av === 'string' ? av.localeCompare(String(bv)) : Number(av) - Number(bv);
    return cmp * dir;
  });

  const sortDef = SORTS.find((row) => row[0] === sort)?.[2] || -1;
  const sortLabel = `${SORTS.find((row) => row[0] === sort)?.[1] || ''}${dir === sortDef ? '' : ' (reversed)'}`;

  const statusOpts = STATUS.map(([key, label]) => {
    const on = status === key;
    const n = list.filter((movie) => match(movie, 'status') && (
      key === 'all'
      || (key === 'unwatched' ? !movie.watched && !inProgress(movie) : key === 'progress' ? inProgress(movie) : movie.watched)
    )).length;
    return { key, label, n, on };
  });

  const facet = (key: string, label: string, values: string[], selected: string[], has: (movie: IMovieCard, value: string) => boolean) => {
    const open = openMenu === key;
    const active = selected.length > 0;
    return {
      key, label, open, active,
      btnLabel: active ? `${label} · ${selected.length}` : label,
      bg: active ? '#E8BC5A' : (open ? '#1C1C21' : 'transparent'),
      color: active ? '#1A1200' : '#F2F0EB',
      border: active ? '#E8BC5A' : '#2E2E36',
      items: values.map((value) => {
        const on = selected.includes(value);
        const n = list.filter((movie) => match(movie, key) && has(movie, value)).length;
        return {
          value, label: value, n, on,
          color: on ? '#F2F0EB' : (n ? '#A8A6A0' : '#4A4943'),
          ring: on ? '#E8BC5A' : '#4A4943',
          box: on ? '#E8BC5A' : 'transparent',
        };
      }),
    };
  };

  const decadeFacet = {
    key: 'decades',
    label: 'Decade',
    open: openMenu === 'decades',
    active: decades.length > 0,
    btnLabel: decades.length ? `Decade · ${decades.length}` : 'Decade',
    bg: decades.length ? '#E8BC5A' : (openMenu === 'decades' ? '#1C1C21' : 'transparent'),
    color: decades.length ? '#1A1200' : '#F2F0EB',
    border: decades.length ? '#E8BC5A' : '#2E2E36',
    items: DECADES.map((value) => {
      const on = decades.includes(value);
      const n = list.filter((movie) => match(movie, 'decades') && movie.year && Math.floor(movie.year / 10) * 10 === value).length;
      return {
        value: String(value),
        label: `${value}s`,
        n, on,
        color: on ? '#F2F0EB' : (n ? '#A8A6A0' : '#4A4943'),
        ring: on ? '#E8BC5A' : '#4A4943',
        box: on ? '#E8BC5A' : 'transparent',
      };
    }),
  };

  const filterMenus = [
    facet('genres', 'Genre', GENRES, genres, (movie, value) => (movie.genres || []).includes(value)),
    decadeFacet,
    ...(RATINGS.length ? [facet('ratings', 'Rating', RATINGS, ratings, (movie, value) => (movie.rating || 'NR') === value)] : []),
    ...(RES.length ? [facet('res', 'Quality', RES, res, (movie, value) => movie.quality === value)] : []),
  ];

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

  if (!movies) {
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
          <span className="font-mono text-[13px] text-text-3">{`${list.length} movies`}</span>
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
          <span className="text-sm text-text-2">{hasFilters ? `${results.length} of ${list.length}` : `All ${list.length}`}</span>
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

      {results.length ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-x-5 gap-y-7">
          {results.map((movie) => {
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
      ) : (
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

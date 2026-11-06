import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getJson } from '../api';
import { Menu } from '../components/Menu';
import { PageShell } from '../components/PageShell';
import { PosterCard } from '../components/PosterCard';
import { LibrarySkeleton } from '../components/Skeleton';
import { ISeriesCard } from '../types';

type Status = 'all' | 'unwatched' | 'watched';

export const TvPage = () => {
  const [rows, setRows] = useState<ISeriesCard[] | null>(null);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<Status>('all');
  const [genres, setGenres] = useState<string[]>([]);
  const [openMenu, setOpenMenu] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    void getJson<ISeriesCard[]>('/api/series').then(setRows);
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

  const closeMenu = useCallback(() => setOpenMenu(false), []);

  const list = rows || [];
  const GENRES = useMemo(() => [...new Set(list.flatMap((row) => row.genres || []))].sort(), [list]);
  const results = list.filter((row) => {
    if (status === 'unwatched' && !(row.unwatchedCount || 0)) return false;
    if (status === 'watched' && (row.unwatchedCount || 0) > 0) return false;
    if (genres.length && !genres.some((g) => (row.genres || []).includes(g))) return false;
    if (q && !row.title.toLowerCase().includes(q.toLowerCase())) return false;
    return true;
  });

  if (!rows) {
    return (
      <PageShell>
        <LibrarySkeleton title="TV" />
      </PageShell>
    );
  }

  return (
    <PageShell>
      <div className="mb-8 flex flex-wrap items-end gap-x-6 gap-y-4">
        <div className="mr-auto flex items-baseline gap-3.5">
          <h1 className="font-display text-[44px] font-bold leading-none tracking-[-0.025em]">TV</h1>
          <span className="font-mono text-[13px] text-text-3">{rows.length} shows</span>
        </div>
        <div className="flex h-10 min-w-[180px] max-w-[300px] flex-[0_1_300px] items-center gap-2.5 rounded-lg border border-line bg-surface-1 px-3 focus-within:border-accent">
          <span className="text-sm text-text-3">⌕</span>
          <input
            ref={searchRef}
            value={q}
            onChange={(event) => setQ(event.target.value)}
            placeholder="Filter shows"
            className="min-w-0 flex-1 bg-transparent text-sm text-text-1 outline-none"
          />
          {q ? <button type="button" className="text-sm text-text-3" onClick={() => setQ('')}>×</button> : (
            <span className="rounded border border-line px-1.5 py-px font-mono text-[11px] text-text-3">/</span>
          )}
        </div>
      </div>

      <div className="mb-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-b border-surface-2 pb-5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="mr-2 flex gap-0.5 rounded-lg border border-line bg-surface-1 p-[3px]">
            {([['all', 'All'], ['unwatched', 'Unwatched'], ['watched', 'Watched']] as Array<[Status, string]>).map(([key, label]) => {
              const on = status === key;
              return (
                <button
                  key={key}
                  type="button"
                  className="flex h-[30px] items-center whitespace-nowrap rounded-md px-3 text-[13px] font-medium"
                  style={{ background: on ? '#E8BC5A' : 'transparent', color: on ? '#1A1200' : '#A8A6A0' }}
                  onClick={() => setStatus(key)}
                >
                  {label}
                </button>
              );
            })}
          </div>
          {GENRES.length ? (
            <Menu open={openMenu} onClose={closeMenu}>
              <button
                type="button"
                className="flex h-[38px] items-center gap-2 whitespace-nowrap rounded-lg border px-3 text-[13px] font-medium"
                style={{
                  background: genres.length ? '#E8BC5A' : (openMenu ? '#1C1C21' : 'transparent'),
                  color: genres.length ? '#1A1200' : '#F2F0EB',
                  borderColor: genres.length ? '#E8BC5A' : '#2E2E36',
                }}
                onClick={() => setOpenMenu((open) => !open)}
              >
                {genres.length ? `Genre · ${genres.length}` : 'Genre'}
                <span className="text-[10px] opacity-70">▾</span>
              </button>
              {openMenu ? (
                <div className="absolute left-0 top-11 z-[7] max-h-[380px] min-w-[230px] overflow-y-auto rounded-[10px] border border-line bg-surface-2 p-1.5 shadow-[0_16px_40px_#00000099]">
                  {GENRES.map((genre) => {
                    const on = genres.includes(genre);
                    return (
                      <button
                        key={genre}
                        type="button"
                        className="flex h-[34px] w-full items-center gap-2.5 rounded-md px-2.5 text-sm hover:bg-surface-3"
                        style={{ color: on ? '#F2F0EB' : '#A8A6A0' }}
                        onClick={() => setGenres((prev) => prev.includes(genre) ? prev.filter((g) => g !== genre) : [...prev, genre])}
                      >
                        <span
                          className="flex h-3.5 w-3.5 items-center justify-center rounded-[3px] border text-[10px] text-accent-on"
                          style={{ borderColor: on ? '#E8BC5A' : '#4A4943', background: on ? '#E8BC5A' : 'transparent' }}
                        >
                          {on ? '✓' : ''}
                        </span>
                        <span className="flex-1 text-left">{genre}</span>
                      </button>
                    );
                  })}
                </div>
              ) : null}
            </Menu>
          ) : null}
        </div>
        <div className="ml-auto text-sm text-text-2">{results.length === rows.length ? `All ${rows.length}` : `${results.length} of ${rows.length}`}</div>
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] gap-x-5 gap-y-7">
        {results.map((row) => (
          <PosterCard
            key={row.id}
            to={`/tv/${row.id}`}
            title={row.title}
            subtitle={[
              row.year ? String(row.year) : '',
              row.seasonCount ? `${row.seasonCount} season${row.seasonCount === 1 ? '' : 's'}` : '',
            ].filter(Boolean).join(' · ')}
            imageUrl={row.posterUrl}
            unwatchedCount={row.unwatchedCount}
            widthClass="w-full"
            overlaySize="text-[17px]"
          />
        ))}
      </div>
    </PageShell>
  );
};

import type { IMovieCard, ISeriesCard, MovieBrowseStatus } from '@kage/shared';
import { ReactNode, useEffect, useRef, useState } from 'react';
import { go } from '../app/router';
import { api } from '../app/session';
import { focus } from '../nav/focus';
import { plural } from '../lib/format';
import { useQuery } from '../lib/query';
import { Chip, Failed, Loading, PageHead, PosterCard } from '../ui/parts';
import { gridCell } from '../ui/layout';
import { ScreenProps } from './types';

const COLS = 7;
/** 7 columns on a 16:9 stage; wider stages fit more. */
const CELL = gridCell(COLS);
const PAGE = 140;

type Sort = 'added' | 'title' | 'year';
const SORTS: Array<[Sort, string]> = [['added', 'Recently added'], ['title', 'Title'], ['year', 'Year']];
const STATUSES: Array<[MovieBrowseStatus, string]> = [['all', 'All'], ['unwatched', 'Unwatched'], ['progress', 'In progress'], ['watched', 'Watched']];

/**
 * Movies loaded so far, per filter + sort, kept for the session: coming Back to the grid shows
 * every loaded page at once, so focus lands on the poster you left.
 */
interface IBrowse { items: IMovieCard[]; total: number; loading: boolean; error: string }
const browseCache = new Map<string, IBrowse>();
/** The filter and sort last used (Movies keeps them between visits). */
let lastStatus: MovieBrowseStatus = 'all';
let lastSort: Sort = 'added';
let lastTvFilter: 'all' | 'unwatched' = 'all';

const useMovieBrowse = (status: MovieBrowseStatus, sort: Sort) => {
  const key = `${status}:${sort}`;
  const [, bump] = useState(0);
  const keyRef = useRef(key);
  keyRef.current = key;

  const loadMore = () => {
    const cur = browseCache.get(key) ?? { items: [], total: -1, loading: false, error: '' };
    if (cur.loading || (cur.total >= 0 && cur.items.length >= cur.total)) return;
    browseCache.set(key, { ...cur, loading: true, error: '' });
    bump((n) => n + 1);
    api.moviesBrowse({ status, sort, dir: sort === 'title' ? 'asc' : 'desc', offset: cur.items.length, limit: PAGE })
      .then((page) => {
        const prev = browseCache.get(key) ?? cur;
        const seen = new Set(prev.items.map((m) => m.id));
        browseCache.set(key, { items: [...prev.items, ...page.items.filter((m) => !seen.has(m.id))], total: page.total, loading: false, error: '' });
      })
      .catch((err: unknown) => {
        const prev = browseCache.get(key) ?? cur;
        browseCache.set(key, { ...prev, loading: false, error: err instanceof Error ? err.message : 'Could not load movies' });
      })
      .finally(() => { if (keyRef.current === key) bump((n) => n + 1); });
  };

  useEffect(() => {
    if (!browseCache.get(key)?.items.length) loadMore();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const reset = () => {
    browseCache.delete(key);
    loadMore();
  };
  const state = browseCache.get(key) ?? { items: [], total: -1, loading: true, error: '' };
  return { ...state, loadMore, reset };
};

/** Loads the next page when focus gets within three rows of the end of what's loaded. */
const useLoadNearEnd = (ids: string[], prefix: string, more: boolean, loadMore: () => void) => {
  const ref = useRef({ ids, more, loadMore });
  ref.current = { ids, more, loadMore };
  useEffect(() => focus.subscribe((key) => {
    const { ids: list, more: hasMore, loadMore: load } = ref.current;
    if (!hasMore || !key?.startsWith(prefix)) return;
    const i = list.indexOf(key.slice(prefix.length));
    if (i >= 0 && i >= list.length - COLS * 3) load();
  }), [prefix]);
};

const Grid = ({ children }: { children: ReactNode }) => (
  <div className="page-body" data-scroll="y" data-pad="40">
    <div className="grid" style={{ gridTemplateColumns: `repeat(auto-fill, ${CELL}px)` }}>{children}</div>
  </div>
);

const MoviesView = () => {
  const [status, setStatus] = useState<MovieBrowseStatus>(lastStatus);
  const [sort, setSort] = useState<Sort>(lastSort);
  lastStatus = status;
  lastSort = sort;
  const browse = useMovieBrowse(status, sort);
  const more = browse.total < 0 || browse.items.length < browse.total;
  useLoadNearEnd(browse.items.map((m) => m.id), 'lib-', more, browse.loadMore);
  const sortIndex = SORTS.findIndex(([k]) => k === sort);

  return (
    <div className="under-nav">
      <PageHead
        right={browse.total >= 0 ? <span className="mono t3" style={{ fontSize: 22 }}>{browse.total.toLocaleString()} {browse.total === 1 ? 'movie' : 'movies'}</span> : null}
      >
        {STATUSES.map(([k, label]) => <Chip key={k} k={`lf-${k}`} on={status === k} onOk={() => setStatus(k)}>{label}</Chip>)}
        <Chip k="lf-sort" on={false} onOk={() => setSort(SORTS[(sortIndex + 1) % SORTS.length][0])}>
          <span className="t3">Sort</span>{SORTS[sortIndex][1]}
        </Chip>
      </PageHead>
      {!browse.items.length && browse.loading ? <div style={{ position: 'relative', flex: 1 }}><Loading /></div> : null}
      {!browse.items.length && !browse.loading && browse.error ? <div style={{ position: 'relative', flex: 1 }}><Failed message={browse.error} retry={browse.reset} /></div> : null}
      {!browse.items.length && !browse.loading && !browse.error ? <div className="empty">No movies here.</div> : null}
      {browse.items.length ? (
        <Grid>
          {browse.items.map((m, i) => (
            <PosterCard key={m.id} k={`lib-${m.id}`} auto={i === 0} width={CELL} title={m.title} sub={m.year ?? ''} src={m.posterUrl} onOk={() => go('movie', { id: m.id })} />
          ))}
        </Grid>
      ) : null}
    </div>
  );
};

const showSub = (s: ISeriesCard) => [s.year, s.seasonCount ? plural(s.seasonCount, 'season') : ''].filter(Boolean).join(' · ');

const ShowsView = () => {
  const [filter, setFilter] = useState<'all' | 'unwatched'>(lastTvFilter);
  lastTvFilter = filter;
  const shows = useQuery('shows', () => api.shows(), { staleMs: 60_000 });
  const all = shows.data ?? [];
  const items = filter === 'unwatched' ? all.filter((s) => (s.unwatchedCount ?? 0) > 0) : all;

  return (
    <div className="under-nav">
      <PageHead
        right={shows.data ? <span className="mono t3" style={{ fontSize: 22 }}>{items.length.toLocaleString()} {items.length === 1 ? 'show' : 'shows'}</span> : null}
      >
        <Chip k="lf-all" on={filter === 'all'} onOk={() => setFilter('all')}>All</Chip>
        <Chip k="lf-unwatched" on={filter === 'unwatched'} onOk={() => setFilter('unwatched')}>Unwatched</Chip>
      </PageHead>
      {shows.loading ? <div style={{ position: 'relative', flex: 1 }}><Loading /></div> : null}
      {!shows.data && shows.error ? <div style={{ position: 'relative', flex: 1 }}><Failed message={shows.error} retry={() => void shows.reload()} /></div> : null}
      {shows.data && !items.length ? <div className="empty">{filter === 'unwatched' ? 'You’re all caught up.' : 'No shows yet.'}</div> : null}
      {items.length ? (
        <Grid>
          {items.map((s, i) => (
            <PosterCard
              key={s.id}
              k={`lib-${s.id}`}
              auto={i === 0}
              width={CELL}
              title={s.title}
              sub={showSub(s)}
              src={s.posterUrl}
              badge={(s.unwatchedCount ?? 0) > 0 ? <span className="badge" style={{ background: 'var(--gold)', color: 'var(--on-gold)' }}>{s.unwatchedCount}</span> : null}
              onOk={() => go('show', { id: s.id })}
            />
          ))}
        </Grid>
      ) : null}
    </div>
  );
};

/** Movies and TV: filter chips and a 7-column poster grid (Movies pages in as focus nears the end). */
export const LibraryScreen = ({ screen }: ScreenProps<'movies' | 'tv'>) => (screen === 'tv' ? <ShowsView /> : <MoviesView />);

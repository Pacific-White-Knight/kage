import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { getJson, postJson, putJson } from '../api';
import { DeleteMovieDialog } from '../components/DeleteMovieDialog';
import { EditMetadataModal } from '../components/EditMetadataModal';
import { FileInfoDialog } from '../components/FileInfoDialog';
import { FixMatchModal, IRematchResult, rematchToast, UnmatchDialog } from '../components/FixMatchModal';
import { FilterMenu, LibrarySegment, LibrarySort, LibraryToolbar } from '../components/LibraryToolbar';
import { IMatchLinked, MatchModal } from '../components/MatchModal';
import { PageShell } from '../components/PageShell';
import { PosterCard, posterRowHeight } from '../components/PosterCard';
import { LibrarySkeleton } from '../components/Skeleton';
import { VirtualGrid } from '../components/VirtualGrid';
import { moviePlayTo, movieResumes, progressRatio, runtimeLabel } from '../lib/format';
import { useAuth } from '../store/auth';
import { isSign, numberList, oneOf, stringList, useViewState } from '../store/views';
import { IFacetCount, IMediaFile, IMovieBrowseFacets, IMovieBrowsePage, IMovieCard, MovieBrowseStatus } from '../types';

type Status = MovieBrowseStatus;
type SortKey = 'added' | 'title' | 'year' | 'score' | 'runtime';

// The whole (filtered) library in one request: ~1-2k movies is quick to send and draw, and the grid
// never jumps or shows gaps while scrolling. Filters / sort re-ask the server.
const ALL_MOVIES = 20_000;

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
  status: Status;
  genres: string[];
  decades: number[];
  ratings: string[];
  res: string[];
  letters: string[];
  sort: SortKey;
  dir: number;
}

const browseUrl = (filters: IBrowseFilters, offset: number, withFacets: boolean) => {
  const params = new URLSearchParams({
    offset: String(offset),
    limit: String(ALL_MOVIES),
    sort: filters.sort,
    dir: filters.dir === 1 ? 'asc' : 'desc',
  });
  if (filters.status !== 'all') params.set('status', filters.status);
  if (filters.genres.length) params.set('genres', filters.genres.join(','));
  if (filters.decades.length) params.set('decades', filters.decades.join(','));
  if (filters.ratings.length) params.set('ratings', filters.ratings.join(','));
  if (filters.res.length) params.set('quality', filters.res.join(','));
  if (filters.letters.length) params.set('letters', filters.letters.join(','));
  if (withFacets) params.set('facets', '1');
  return `/api/movies/browse?${params}`;
};

export const MoviesPage = () => {
  const navigate = useNavigate();
  const admin = useAuth((s) => s.user?.role === 'admin');
  const [items, setItems] = useState<IMovieCard[]>([]);
  const [total, setTotal] = useState(0);
  const [libraryTotal, setLibraryTotal] = useState(0);
  const [facets, setFacets] = useState<IMovieBrowseFacets | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  // Sort and filters are remembered per user (store/views): kept across refreshes and visits.
  const [status, setStatus] = useViewState<Status>('movies.status', 'all', oneOf(STATUS.map(([key]) => key)));
  const [genres, setGenres] = useViewState<string[]>('movies.genres', [], stringList);
  const [decades, setDecades] = useViewState<number[]>('movies.decades', [], numberList);
  const [ratings, setRatings] = useViewState<string[]>('movies.ratings', [], stringList);
  const [res, setRes] = useViewState<string[]>('movies.quality', [], stringList);
  const [letters, setLetters] = useViewState<string[]>('movies.letters', [], stringList);
  const [sort, setSort] = useViewState<SortKey>('movies.sort', 'added', oneOf(SORTS.map(([key]) => key)));
  const [dir, setDir] = useViewState<number>('movies.dir', -1, isSign);
  const [sortOpen, setSortOpen] = useState(false);
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [cardMenu, setCardMenu] = useState<string | null>(null);
  const [editing, setEditing] = useState<IMovieCard | null>(null);
  const [fixing, setFixing] = useState<IMovieCard | null>(null);
  const [unmatching, setUnmatching] = useState<{ movie: IMovieCard; files: IMediaFile[] } | null>(null);
  // "Delete from disk" confirm dialog.
  const [deleting, setDeleting] = useState<IMovieCard | null>(null);
  const [fileInfo, setFileInfo] = useState<IMovieCard | null>(null);
  // Unmatched from this page (movie id → its files): the card stays where it was, greyed out, with
  // Match… in its menu, until the list reloads (filter or sort change), so the grid doesn't shift.
  const [unmatched, setUnmatched] = useState<ReadonlyMap<string, IMediaFile[]>>(() => new Map());
  const [matching, setMatching] = useState<{ movie: IMovieCard; files: IMediaFile[] } | null>(null);
  const [toast, setToast] = useState('');
  const toastTimer = useRef(0);
  // Bumped on every filter change so responses for an older query are dropped.
  const generation = useRef(0);
  const loadingRef = useRef(false);

  const filters: IBrowseFilters = { status, genres, decades, ratings, res, letters, sort, dir };
  const filtersKey = JSON.stringify(filters);
  const filtersRef = useRef(filters);
  filtersRef.current = filters;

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

  const closeMenus = useCallback(() => {
    setSortOpen(false);
    setOpenMenu(null);
    setCardMenu(null);
  }, []);

  const flash = useCallback((message: string) => {
    setToast(message);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(''), 2600);
  }, []);

  useEffect(() => () => window.clearTimeout(toastTimer.current), []);

  // A toast handed over by the page that sent us here ("Deleted …" from a movie's page).
  const location = useLocation();
  useEffect(() => {
    const text = (location.state as { toast?: string } | null)?.toast;
    if (text) flash(text);
  }, [location.key, location.state, flash]);

  const dropMovie = (id: string, fromLibrary = false) => {
    setItems((prev) => prev.filter((row) => row.id !== id));
    setTotal((n) => Math.max(0, n - 1));
    if (fromLibrary) setLibraryTotal((n) => Math.max(0, n - 1));
  };

  const patchMovie = (id: string) => {
    if (!id) return;
    void getJson<IMovieCard>(`/api/movies/${id}`).then((full) => {
      setItems((prev) => prev.map((row) => (
        row.id === id
          ? { ...row, title: full.title, year: full.year, posterUrl: full.posterUrl, rating: full.rating, watched: full.watched, runtime: full.runtime }
          : row
      )));
    });
  };

  // The list has no file ids: load the movie, then play its best version (resuming if part-watched).
  const playMovie = (movie: IMovieCard) => {
    setCardMenu(null);
    void getJson<IMovieCard>(`/api/movies/${movie.id}`).then((full) => {
      navigate(moviePlayTo(full) || `/movies/${movie.id}`);
    }).catch(() => flash('Could not start this movie'));
  };

  const openEdit = (movie: IMovieCard) => {
    setCardMenu(null);
    void getJson<IMovieCard>(`/api/movies/${movie.id}`).then(setEditing).catch(() => flash('Could not load metadata'));
  };

  const toggleWatched = (movie: IMovieCard) => {
    const watched = !movie.watched;
    setCardMenu(null);
    setItems((prev) => prev.map((row) => (row.id === movie.id ? { ...row, watched } : row)));
    void putJson('/api/watched', { itemKind: 'movie', itemId: movie.id, watched }).then(() => {
      if (status === 'unwatched' && watched) dropMovie(movie.id);
      if (status === 'watched' && !watched) dropMovie(movie.id);
      if (status === 'progress' && watched) dropMovie(movie.id);
    }).catch(() => {
      setItems((prev) => prev.map((row) => (row.id === movie.id ? { ...row, watched: movie.watched } : row)));
    });
  };

  /** Puts movie `newId` where card `oldId` is (same grid slot), dropping another card already showing it. */
  const replaceCard = (oldId: string, newId: string) => {
    void getJson<IMovieCard>(`/api/movies/${newId}`).then((full) => {
      setItems((prev) => prev.flatMap((row) => {
        if (row.id === oldId) return [full];
        return row.id === newId ? [] : [row];
      }));
    });
  };

  // Same as the movie page's Fix match: the whole movie (every version, its watch history) is repointed.
  const openMatch = (movie: IMovieCard) => {
    setCardMenu(null);
    void getJson<IMovieCard>(`/api/movies/${movie.id}`).then(setFixing).catch(() => flash('Could not load this movie'));
  };

  const fixDone = (movie: IMovieCard, result: IRematchResult) => {
    setFixing(null);
    if (result.kind === 'movie') replaceCard(movie.id, result.id);
    else dropMovie(movie.id, true);
    flash(result.kind === 'movie' ? rematchToast(result) : `Moved to TV: ${result.title}`);
  };

  // An unmatched card's Match…: the first file through the search dialog, its other versions to the same movie.
  const matchDone = async (movie: IMovieCard, files: IMediaFile[], linked?: IMatchLinked) => {
    setMatching(null);
    if (!linked) return;
    try {
      for (const file of files.slice(1)) {
        await postJson(`/api/files/${file.id}/match`, { type: 'movie', tmdbId: linked.tmdbId });
      }
    } catch {
      flash('Some versions are still in Unmatched');
    }
    setUnmatched((prev) => {
      const next = new Map(prev);
      next.delete(movie.id);
      return next;
    });
    setTotal((n) => n + 1);
    setLibraryTotal((n) => n + 1);
    replaceCard(movie.id, linked.id);
    flash(`Matched to ${linked.title || movie.title}${linked.year ? ` (${linked.year})` : ''}`);
  };

  const refreshMovie = (movie: IMovieCard) => {
    setCardMenu(null);
    void postJson(`/api/movies/${movie.id}/refresh`).then(() => {
      patchMovie(movie.id);
      flash('Metadata refreshed');
    }).catch(() => flash('Refresh failed'));
  };

  // Same as the movie page's Unmatch: every file goes back to Unmatched and the movie is removed.
  const unmatchMovie = (movie: IMovieCard) => {
    setCardMenu(null);
    void getJson<IMovieCard>(`/api/movies/${movie.id}`)
      .then((full) => setUnmatching({ movie, files: full.files || [] }))
      .catch(() => flash('Could not load this movie'));
  };

  const unmatchDone = (movie: IMovieCard, files: IMediaFile[]) => {
    setUnmatching(null);
    setUnmatched((prev) => new Map(prev).set(movie.id, files));
    setTotal((n) => Math.max(0, n - 1));
    setLibraryTotal((n) => Math.max(0, n - 1));
    flash(`Unmatched “${movie.title}”`);
  };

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

  const facet = (key: string, label: string, selectedCount: number, list: ReturnType<typeof menuItems>, align: 'left' | 'right' = 'left') => {
    const open = openMenu === key;
    const active = selectedCount > 0;
    return {
      key, label, open, active, align, count: selectedCount,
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
    facet('letters', 'Letter', letters.length, menuItems(facets.letters || [], letters, (value) => value === '#' ? '# (0–9)' : value), 'right'),
  ] : [];

  const hasFilters = status !== 'all' || genres.length > 0 || decades.length > 0 || ratings.length > 0 || res.length > 0 || letters.length > 0;

  const clearAll = () => {
    setStatus('all');
    setGenres([]);
    setDecades([]);
    setRatings([]);
    setRes([]);
    setLetters([]);
  };

  const pickFacet = (key: string, value: string) => {
    if (key === 'genres') toggle(genres, value, setGenres);
    else if (key === 'decades') toggleNum(decades, Number(value), setDecades);
    else if (key === 'ratings') toggle(ratings, value, setRatings);
    else if (key === 'letters') toggle(letters, value, setLetters);
    else toggle(res, value, setRes);
  };

  const clearFacet = (key: string) => {
    if (key === 'genres') setGenres([]);
    else if (key === 'decades') setDecades([]);
    else if (key === 'ratings') setRatings([]);
    else if (key === 'letters') setLetters([]);
    else setRes([]);
    setOpenMenu(null);
  };

  if (!facets) {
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
          options={statusOpts.map((opt) => ({
            key: opt.key,
            label: opt.label,
            on: opt.on,
            onPick: () => setStatus(opt.key),
          }))}
        />
        {filterMenus.map((menu) => (
          <FilterMenu
            key={menu.key}
            label={menu.label}
            count={menu.count}
            open={menu.open}
            active={menu.active}
            align={menu.align}
            items={menu.items}
            onToggle={() => { setOpenMenu(menu.open ? null : menu.key); setSortOpen(false); setCardMenu(null); }}
            onClose={closeMenus}
            onPick={(value) => pickFacet(menu.key, value)}
            onClear={() => clearFacet(menu.key)}
          />
        ))}
        <div className="ml-auto flex min-h-8 flex-wrap items-center justify-end gap-2">
          <span className="mr-1 whitespace-nowrap text-sm text-text-2">{hasFilters ? `${total} of ${libraryTotal}` : `All ${libraryTotal}`}</span>
          {hasFilters ? (
            <button type="button" className="whitespace-nowrap text-[13px] text-accent" onClick={clearAll}>Clear all</button>
          ) : null}
          <LibrarySort
            open={sortOpen}
            label={sortLabel}
            onClose={closeMenus}
            onToggle={() => { setSortOpen((open) => !open); setOpenMenu(null); setCardMenu(null); }}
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

      {items.length ? (
        <>
          <VirtualGrid
            items={items}
            itemKey={(movie) => movie.id}
            minColumnWidth={160}
            columnGap={20}
            rowGap={28}
            estimateRowHeight={posterRowHeight}
            className={`transition-opacity ${refreshing ? 'opacity-50' : ''}`}
            renderItem={(movie) => {
              const unmatchedFiles = unmatched.get(movie.id);
              if (unmatchedFiles) {
                return (
                  <PosterCard
                    key={movie.id}
                    to="/settings#unmatched"
                    title={movie.title}
                    subtitle="In Unmatched"
                    imageUrl={movie.posterUrl}
                    widthClass="w-full"
                    overlaySize="text-[17px]"
                    unmatched
                    onOpen={unmatchedFiles.length ? () => setMatching({ movie, files: unmatchedFiles }) : undefined}
                    openHint={unmatchedFiles.length ? 'Match…' : 'Open Unmatched →'}
                    menuOpen={cardMenu === movie.id}
                    onMore={() => { setOpenMenu(null); setSortOpen(false); setCardMenu((id) => id === movie.id ? null : movie.id); }}
                    onMenuClose={() => setCardMenu(null)}
                    moreMenu={(
                      <>
                        {unmatchedFiles.length ? (
                          <button
                            type="button"
                            className="flex h-[38px] w-full items-center rounded-md px-3 text-left text-sm hover:bg-surface-3"
                            onClick={() => { setCardMenu(null); setMatching({ movie, files: unmatchedFiles }); }}
                          >
                            Match…
                          </button>
                        ) : null}
                        <Link
                          to="/settings#unmatched"
                          className="flex h-[38px] w-full items-center rounded-md px-3 text-left text-sm text-text-1 hover:bg-surface-3 hover:text-text-1"
                          onClick={() => setCardMenu(null)}
                        >
                          Open Unmatched
                        </Link>
                      </>
                    )}
                  />
                );
              }
              const ratio = progressRatio(movie.playback?.positionSeconds || 0, movie.playback?.durationSeconds || 0, movie.watched);
              return (
                <PosterCard
                  key={movie.id}
                  to={`/movies/${movie.id}`}
                  title={movie.title}
                  subtitle={[movie.year, runtimeLabel(movie.runtime), (movie.stores || []).map((store) => store.name).join(', ')].filter(Boolean).join(' · ')}
                  imageUrl={movie.posterUrl}
                  watched={movie.watched}
                  quality={movie.quality || movie.stores?.[0]?.short || null}
                  progress={inProgress(movie) ? ratio : 0}
                  widthClass="w-full"
                  overlaySize="text-[17px]"
                  onEdit={admin ? () => openEdit(movie) : undefined}
                  onPlay={() => playMovie(movie)}
                  playTitle={movieResumes(movie) ? 'Resume' : 'Play'}
                  menuOpen={cardMenu === movie.id}
                  onMore={() => { setOpenMenu(null); setSortOpen(false); setCardMenu((id) => id === movie.id ? null : movie.id); }}
                  onMenuClose={() => setCardMenu(null)}
                  moreMenu={(
                    <>
                      <button
                        type="button"
                        className="flex h-[38px] w-full items-center rounded-md px-3 text-left text-sm hover:bg-surface-3"
                        onClick={() => toggleWatched(movie)}
                      >
                        {movie.watched ? 'Mark as unwatched' : 'Mark as watched'}
                      </button>
                      <button
                        type="button"
                        className="flex h-[38px] w-full items-center rounded-md px-3 text-left text-sm hover:bg-surface-3"
                        onClick={() => { setCardMenu(null); setFileInfo(movie); }}
                      >
                        File info
                      </button>
                      {admin ? (
                        <>
                          <div className="mx-1 my-1.5 h-px bg-line" />
                          <button type="button" className="flex h-[38px] w-full items-center rounded-md px-3 text-left text-sm hover:bg-surface-3" onClick={() => openMatch(movie)}>
                            Fix match…
                          </button>
                          <button type="button" className="flex h-[38px] w-full items-center rounded-md px-3 text-left text-sm hover:bg-surface-3" onClick={() => refreshMovie(movie)}>
                            Refresh metadata
                          </button>
                          <div className="mx-1 my-1.5 h-px bg-line" />
                          <button type="button" className="flex h-[38px] w-full items-center rounded-md px-3 text-left text-sm text-danger hover:bg-surface-3" onClick={() => unmatchMovie(movie)}>
                            Unmatch
                          </button>
                          <button type="button" className="flex h-[38px] w-full items-center rounded-md px-3 text-left text-sm text-danger hover:bg-surface-3" onClick={() => { setCardMenu(null); setDeleting(movie); }}>
                            Delete from disk…
                          </button>
                        </>
                      ) : null}
                    </>
                  )}
                />
              );
            }}
          />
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
      {editing ? (
        <EditMetadataModal
          kind="movie"
          id={editing.id}
          title={editing.title}
          year={editing.year}
          overview={editing.overview}
          rating={editing.rating}
          posterUrl={editing.posterUrl}
          backdropUrl={editing.backdropUrl}
          onClose={() => setEditing(null)}
          onDone={() => {
            patchMovie(editing.id);
            flash('Metadata saved');
          }}
        />
      ) : null}
      {fileInfo ? <FileInfoDialog id={fileInfo.id} title={fileInfo.title} onClose={() => setFileInfo(null)} /> : null}
      {deleting ? (
        <DeleteMovieDialog
          id={deleting.id}
          title={deleting.title}
          onClose={() => setDeleting(null)}
          onDone={(result) => {
            if (!result.removed) return;
            dropMovie(deleting.id, true);
            if (!result.failed.length) {
              setDeleting(null);
              flash(`Deleted ${deleting.title}`);
            }
          }}
        />
      ) : null}
      {unmatching ? (
        <UnmatchDialog
          kind="movie"
          id={unmatching.movie.id}
          title={unmatching.movie.title}
          fileCount={unmatching.files.length}
          onClose={() => setUnmatching(null)}
          onDone={() => unmatchDone(unmatching.movie, unmatching.files)}
        />
      ) : null}
      {fixing ? (
        <FixMatchModal
          kind="movie"
          id={fixing.id}
          title={fixing.title}
          year={fixing.year ?? null}
          tmdbId={fixing.tmdbId}
          filePath={fixing.files?.[0] ? `${fixing.files[0].folder}\\${fixing.files[0].basename}` : ''}
          onClose={() => setFixing(null)}
          onDone={(result) => fixDone(fixing, result)}
        />
      ) : null}
      {matching ? (
        <MatchModal
          file={matching.files[0]}
          type="movie"
          onClose={() => setMatching(null)}
          onDone={(linked) => { void matchDone(matching.movie, matching.files, linked); }}
        />
      ) : null}
      {toast ? (
        <div className="fixed bottom-6 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2.5 rounded-[10px] border border-line bg-surface-2 px-4 py-3 text-sm shadow-[0_12px_32px_#00000099]">
          <span className="text-success">✓</span>
          {toast}
        </div>
      ) : null}
    </PageShell>
  );
};

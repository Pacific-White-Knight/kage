/**
 * Server-side browsing for the Movies page: filter, facet counts, sort and page over a small
 * per-movie index row (no TMDB payload, no file probe JSON). Kept free of Nest/TypeORM so it
 * stays easy to reason about; LibraryService loads the rows and turns the page into cards.
 */

export type MovieBrowseStatus = 'all' | 'unwatched' | 'progress' | 'watched';
export type MovieBrowseSort = 'added' | 'title' | 'year' | 'score' | 'runtime';

export interface MovieBrowseQuery {
  q?: string;
  status?: MovieBrowseStatus;
  genres?: string[];
  decades?: number[];
  ratings?: string[];
  quality?: string[];
  letters?: string[];
  sort?: MovieBrowseSort;
  dir?: 'asc' | 'desc';
  offset?: number;
  limit?: number;
  facets?: boolean;
}

export interface IMovieIndexRow {
  id: string;
  title: string;
  year: number | null;
  createdAt: string;
  posterPath: string | null;
  genres: string[];
  runtime: number | null;
  rating: string | null;
  score: number | null;
  quality: string | null;
  watched: boolean;
  positionSeconds: number;
  durationSeconds: number;
  stateUpdatedAt: string | null;
}

export interface IFacetCount {
  value: string;
  n: number;
}

export interface IMovieBrowseFacets {
  status: Record<MovieBrowseStatus, number>;
  genres: IFacetCount[];
  decades: IFacetCount[];
  ratings: IFacetCount[];
  quality: IFacetCount[];
  letters: IFacetCount[];
}

// The web Movies page asks for the whole (filtered) library in one request: no paging while scrolling.
export const MOVIE_BROWSE_MAX_LIMIT = 20_000;
const DEFAULT_LIMIT = 48;
const SORT_DEFAULT_DIR: Record<MovieBrowseSort, 'asc' | 'desc'> = {
  added: 'desc', title: 'asc', year: 'desc', score: 'desc', runtime: 'asc',
};
const QUALITY_ORDER = ['4K', '1080p', '720p', 'SD'];
const TITLE_LETTERS = ['#', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')];

/**
 * Sort title: leading punctuation and a leading English article are ignored, so "The Sopranos"
 * sorts (and files under the letter) S, "The Beatles" B, "'Allo 'Allo!" A.
 */
export const titleSortKey = (title: string) => title
  .replace(/^[^a-z0-9À-ɏ]+/i, '')
  .replace(/^(the|a|an)\s+/i, '');

export const titleLetter = (title: string) => {
  const c = (titleSortKey(title)[0] || '').toUpperCase();
  return /[A-Z]/.test(c) ? c : '#';
};

/**
 * Resolution class from the largest file dimensions. Width counts too: scope releases crop the
 * black bars, so a 720p film is often 1280x536 and a 1080p one 1920x800.
 */
export const qualityFromSize = (width: number | null | undefined, height: number | null | undefined): string | null => {
  const w = Number(width) || 0;
  const h = Number(height) || 0;
  if (!w && !h) return null;
  if (w >= 3200 || h >= 2000) return '4K';
  if (w >= 1800 || h >= 1000) return '1080p';
  if (w >= 1200 || h >= 700) return '720p';
  return 'SD';
};

/** Movies / episodes count as started (Continue watching, progress bars) from this many seconds in. */
export const MIN_PROGRESS_SECONDS = 120;

export const movieInProgress = (row: Pick<IMovieIndexRow, 'watched' | 'positionSeconds' | 'durationSeconds'>) => (
  !row.watched && row.positionSeconds >= MIN_PROGRESS_SECONDS && row.durationSeconds > 0 && row.positionSeconds / row.durationSeconds < 0.9
);

const decadeOf = (year: number | null) => (year ? Math.floor(year / 10) * 10 : 0);

type FacetKey = 'status' | 'genres' | 'decades' | 'ratings' | 'quality' | 'letters';

/** True when the row passes every active filter except `skip` (used for facet counts). */
const matches = (row: IMovieIndexRow, query: MovieBrowseQuery, needle: string, skip?: FacetKey) => {
  if (skip !== 'status' && query.status && query.status !== 'all') {
    const progress = movieInProgress(row);
    if (query.status === 'unwatched' && (row.watched || progress)) return false;
    if (query.status === 'progress' && !progress) return false;
    if (query.status === 'watched' && !row.watched) return false;
  }
  if (skip !== 'genres' && query.genres?.length && !query.genres.some((genre) => row.genres.includes(genre))) return false;
  if (skip !== 'decades' && query.decades?.length && !query.decades.includes(decadeOf(row.year))) return false;
  if (skip !== 'ratings' && query.ratings?.length && !query.ratings.includes(row.rating || 'NR')) return false;
  if (skip !== 'quality' && query.quality?.length && !query.quality.includes(row.quality || '')) return false;
  if (skip !== 'letters' && query.letters?.length && !query.letters.includes(titleLetter(row.title))) return false;
  if (needle && !row.title.toLowerCase().includes(needle)) return false;
  return true;
};

const countBy = (rows: IMovieIndexRow[], valuesOf: (row: IMovieIndexRow) => string[]) => {
  const counts = new Map<string, number>();
  for (const row of rows) {
    for (const value of valuesOf(row)) counts.set(value, (counts.get(value) || 0) + 1);
  }
  return counts;
};

/** Every value present in the library, with how many rows match the other active filters. */
const facet = (
  all: IMovieIndexRow[],
  query: MovieBrowseQuery,
  needle: string,
  key: FacetKey,
  valuesOf: (row: IMovieIndexRow) => string[],
  order: (a: string, b: string) => number,
): IFacetCount[] => {
  const present = [...countBy(all, valuesOf).keys()];
  const counts = countBy(all.filter((row) => matches(row, query, needle, key)), valuesOf);
  return present.sort(order).map((value) => ({ value, n: counts.get(value) || 0 }));
};

const facetsBuild = (all: IMovieIndexRow[], query: MovieBrowseQuery, needle: string): IMovieBrowseFacets => {
  const statusBase = all.filter((row) => matches(row, query, needle, 'status'));
  const progress = statusBase.filter(movieInProgress).length;
  const watched = statusBase.filter((row) => row.watched).length;
  return {
    status: { all: statusBase.length, unwatched: statusBase.length - progress - watched, progress, watched },
    genres: facet(all, query, needle, 'genres', (row) => row.genres, (a, b) => a.localeCompare(b)),
    decades: facet(
      all, query, needle, 'decades',
      (row) => (row.year ? [String(decadeOf(row.year))] : []),
      (a, b) => Number(b) - Number(a),
    ),
    ratings: facet(all, query, needle, 'ratings', (row) => (row.rating ? [row.rating] : []), (a, b) => a.localeCompare(b)),
    quality: facet(
      all, query, needle, 'quality',
      (row) => (row.quality ? [row.quality] : []),
      (a, b) => QUALITY_ORDER.indexOf(a) - QUALITY_ORDER.indexOf(b),
    ),
    letters: (() => {
      const counts = countBy(
        all.filter((row) => matches(row, query, needle, 'letters')),
        (row) => [titleLetter(row.title)],
      );
      return TITLE_LETTERS.map((value) => ({ value, n: counts.get(value) || 0 }));
    })(),
  };
};

const sortValue = (row: IMovieIndexRow, sort: MovieBrowseSort): number | string => {
  if (sort === 'added') return new Date(row.createdAt || 0).getTime() || 0;
  if (sort === 'title') return titleSortKey(row.title).toLowerCase();
  if (sort === 'year') return row.year || 0;
  if (sort === 'score') return row.score || 0;
  return row.runtime || 0;
};

export const moviesBrowseRun = (all: IMovieIndexRow[], query: MovieBrowseQuery) => {
  const needle = (query.q || '').trim().toLowerCase();
  const sort = query.sort || 'added';
  const dir = query.dir || SORT_DEFAULT_DIR[sort];
  const sign = dir === 'asc' ? 1 : -1;
  const offset = Math.max(0, Math.floor(query.offset || 0));
  const limit = Math.min(MOVIE_BROWSE_MAX_LIMIT, Math.max(1, Math.floor(query.limit || DEFAULT_LIMIT)));

  const filtered = all.filter((row) => matches(row, query, needle));
  // Ties break on title then id so pages never shift or repeat items while scrolling.
  filtered.sort((a, b) => {
    const av = sortValue(a, sort);
    const bv = sortValue(b, sort);
    const cmp = typeof av === 'string' ? av.localeCompare(String(bv)) : Number(av) - Number(bv);
    if (cmp) return cmp * sign;
    return titleSortKey(a.title).localeCompare(titleSortKey(b.title)) || a.id.localeCompare(b.id);
  });
  return {
    page: filtered.slice(offset, offset + limit),
    total: filtered.length,
    libraryTotal: all.length,
    offset,
    limit,
    sort,
    dir,
    facets: query.facets ? facetsBuild(all, query, needle) : undefined,
  };
};

/** Movies sharing the most genres with `id` (same rule the detail page used client-side). */
export const moviesSimilarRun = (all: IMovieIndexRow[], id: string, limit = 12) => {
  const mine = new Set(all.find((row) => row.id === id)?.genres || []);
  if (!mine.size) return [];
  return all
    .filter((row) => row.id !== id)
    .map((row) => ({ row, n: row.genres.filter((genre) => mine.has(genre)).length }))
    .filter((hit) => hit.n > 0)
    .sort((a, b) => b.n - a.n)
    .slice(0, limit)
    .map((hit) => hit.row);
};

const listParam = (value: unknown): string[] => {
  if (Array.isArray(value)) return value.flatMap(listParam);
  if (typeof value !== 'string' || !value) return [];
  return value.split(',').map((item) => item.trim()).filter(Boolean);
};

/** Parses raw query-string values (comma-separated lists) into a MovieBrowseQuery. */
export const movieBrowseQueryParse = (raw: Record<string, unknown>): MovieBrowseQuery => {
  const status = String(raw.status || 'all') as MovieBrowseStatus;
  const sort = String(raw.sort || 'added') as MovieBrowseSort;
  const dir = raw.dir === 'asc' || raw.dir === 'desc' ? raw.dir : undefined;
  return {
    q: typeof raw.q === 'string' ? raw.q.slice(0, 200) : '',
    status: ['all', 'unwatched', 'progress', 'watched'].includes(status) ? status : 'all',
    genres: listParam(raw.genres),
    decades: listParam(raw.decades).map(Number).filter(Number.isFinite),
    ratings: listParam(raw.ratings),
    quality: listParam(raw.quality),
    letters: listParam(raw.letters)
      .map((item) => (item === '#' ? '#' : item.toUpperCase()))
      .filter((item) => item === '#' || /^[A-Z]$/.test(item)),
    sort: sort in SORT_DEFAULT_DIR ? sort : 'added',
    dir,
    offset: Number(raw.offset) || 0,
    limit: Number(raw.limit) || DEFAULT_LIMIT,
    facets: raw.facets === '1' || raw.facets === 'true',
  };
};

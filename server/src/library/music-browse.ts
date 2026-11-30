import { likePattern, searchNeedle } from './global-search';

/** GET /api/music/albums: one page of album cards for the mobile app (and later the web Music page). */
export type MusicAlbumSort = 'added' | 'title' | 'artist' | 'year';

export interface IMusicAlbumsQuery {
  offset: number;
  limit: number;
  q: string;
  sort: MusicAlbumSort;
  artistId: string | null;
}

export const MUSIC_PAGE_MAX = 200;

const SORTS: Record<MusicAlbumSort, string> = {
  added: 'a.createdAt DESC, a.title COLLATE NOCASE ASC, a.id ASC',
  title: 'a.title COLLATE NOCASE ASC, a.id ASC',
  artist: 'ar.name COLLATE NOCASE ASC, a.year IS NULL, a.year ASC, a.title COLLATE NOCASE ASC, a.id ASC',
  year: 'a.year IS NULL, a.year DESC, a.title COLLATE NOCASE ASC, a.id ASC',
};

const intParam = (raw: unknown, fallback: number, min: number, max: number) => {
  const value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(value)));
};

export const musicAlbumsQueryParse = (query: Record<string, unknown>): IMusicAlbumsQuery => {
  const sort = typeof query.sort === 'string' && query.sort in SORTS ? query.sort as MusicAlbumSort : 'added';
  return {
    offset: intParam(query.offset, 0, 0, 1_000_000),
    limit: intParam(query.limit, 60, 1, MUSIC_PAGE_MAX),
    q: searchNeedle(query.q),
    sort,
    artistId: typeof query.artistId === 'string' && query.artistId ? query.artistId : null,
  };
};

export interface IMusicAlbumRow {
  id: string;
  title: string;
  year: number | null;
  coverPath: string | null;
  coverColor: string | null;
  kind: string | null;
  kindOverride: string | null;
  createdAt: string | null;
  artistId: string;
  artistName: string;
  trackCount: number;
}

/** SQLite `datetime('now')` text (UTC, no zone) → Date; null when missing or unparseable. */
export const sqliteDate = (raw: string | null | undefined): Date | null => {
  if (!raw) return null;
  const text = /[zZ]|[+-]\d\d:?\d\d$/.test(raw) ? raw : `${raw.replace(' ', 'T')}Z`;
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? null : date;
};

/** 1 for a file in a library the user can see (access/library-access.ts); `marks` are the hidden libraries. */
const seenSql = (marks: string) => `CASE WHEN f.libraryRootId IN (${marks}) THEN 0 ELSE 1 END`;

/**
 * Builds the WHERE clause + params shared by the page query and the count query. `hiddenRoots`:
 * libraries this user can't see; albums with no track outside them are left out.
 */
export const musicAlbumsWhere = (query: IMusicAlbumsQuery, hiddenRoots: string[] = []): { where: string; params: unknown[] } => {
  const clauses: string[] = [];
  const params: unknown[] = [];
  if (hiddenRoots.length) {
    const marks = hiddenRoots.map(() => '?').join(',');
    clauses.push(`a.id NOT IN (SELECT t.albumId FROM tracks t JOIN media_files f ON f.trackId = t.id
                                GROUP BY t.albumId HAVING SUM(${seenSql(marks)}) = 0)`);
    params.push(...hiddenRoots);
  }
  if (query.q) {
    const like = likePattern(query.q);
    clauses.push(`(LOWER(a.title) LIKE ? ESCAPE '\\' OR LOWER(ar.name) LIKE ? ESCAPE '\\')`);
    params.push(like, like);
  }
  if (query.artistId) {
    clauses.push('a.artistId = ?');
    params.push(query.artistId);
  }
  return { where: clauses.length ? `WHERE ${clauses.join(' AND ')}` : '', params };
};

export const musicAlbumsSql = (query: IMusicAlbumsQuery, hiddenRoots: string[] = []) => {
  const { where, params } = musicAlbumsWhere(query, hiddenRoots);
  // Track counts leave out tracks only in hidden libraries.
  const marks = hiddenRoots.map(() => '?').join(',');
  const counted = hiddenRoots.length
    ? `SELECT albumId, COUNT(*) AS n FROM tracks
        WHERE id NOT IN (SELECT f.trackId FROM media_files f WHERE f.trackId IS NOT NULL
                          GROUP BY f.trackId HAVING SUM(${seenSql(marks)}) = 0)
        GROUP BY albumId`
    : 'SELECT albumId, COUNT(*) AS n FROM tracks GROUP BY albumId';
  return {
    page: `SELECT a.id, a.title, a.year, a.coverPath, a.coverColor, a.kind, a.kindOverride, a.createdAt, a.artistId, ar.name AS artistName,
                  COALESCE(tc.n, 0) AS trackCount
             FROM albums a
             JOIN artists ar ON ar.id = a.artistId
             LEFT JOIN (${counted}) tc ON tc.albumId = a.id
             ${where}
            ORDER BY ${SORTS[query.sort]}
            LIMIT ? OFFSET ?`,
    pageParams: [...hiddenRoots, ...params, query.limit, query.offset],
    count: `SELECT COUNT(*) AS n FROM albums a JOIN artists ar ON ar.id = a.artistId ${where}`,
    countParams: params,
  };
};

/**
 * Per-user library access. A library is shared with everyone (the default) or restricted: then only
 * admins and the members listed in library_root_users see what's in it.
 *
 * Content isn't tagged with a library, its files are (media_files.libraryRootId; audiobook / radio
 * collections carry it themselves). So a title is hidden when it has files and every one of them is
 * in a library the member can't see: the same album in a shared folder and a restricted one stays
 * visible. Titles with no files at all are left alone, as before.
 *
 * Everything here is plain SQL over a query function, so tests can run it on an in-memory SQLite.
 */

export type AccessKind =
  | 'files' | 'movies' | 'series' | 'episodes' | 'tracks' | 'albums' | 'artists' | 'collections' | 'parts';

export interface IAccessScope {
  /** Nothing is hidden: admins, and members every library is shared with. Callers skip filtering. */
  readonly all: boolean;
  /** Libraries hidden from this user. */
  readonly roots: ReadonlySet<string>;
  readonly hidden: Readonly<Record<AccessKind, ReadonlySet<string>>>;
}

type Query = (sql: string, params?: unknown[]) => Promise<Array<Record<string, unknown>>>;

const NONE: ReadonlySet<string> = new Set();

export const ACCESS_ALL: IAccessScope = {
  all: true,
  roots: NONE,
  hidden: {
    files: NONE, movies: NONE, series: NONE, episodes: NONE, tracks: NONE,
    albums: NONE, artists: NONE, collections: NONE, parts: NONE,
  },
};

/** The user can see this item (by id). */
export const accessSees = (scope: IAccessScope, kind: AccessKind, id: string | null | undefined) => (
  scope.all || !id || !scope.hidden[kind].has(id)
);

/** `rows` without the ones the user can't see. */
export const accessFilter = <T>(scope: IAccessScope, kind: AccessKind, rows: T[], idOf: (row: T) => string | null | undefined): T[] => (
  scope.all ? rows : rows.filter((row) => accessSees(scope, kind, idOf(row)))
);

/** Libraries hidden from a member: restricted ones not shared with them. */
export const accessHiddenRoots = async (query: Query, userId: string): Promise<string[]> => {
  const rows = await query(
    `SELECT id FROM library_roots
      WHERE access = 'restricted'
        AND id NOT IN (SELECT libraryRootId FROM library_root_users WHERE userId = ?)`,
    [userId],
  );
  return rows.map((row) => String(row.id));
};

const idSet = (rows: Array<Record<string, unknown>>) => new Set(rows.map((row) => String(row.id)));

/** Everything that lives only in `roots`. */
export const accessScopeBuild = async (query: Query, roots: string[]): Promise<IAccessScope> => {
  if (!roots.length) return ACCESS_ALL;
  const marks = roots.map(() => '?').join(',');
  // 1 for a file in a library the user can see: a group whose sum is 0 has only hidden files.
  const seen = `CASE WHEN f.libraryRootId IN (${marks}) THEN 0 ELSE 1 END`;
  const onlyHidden = (column: string) => query(
    `SELECT f.${column} AS id FROM media_files f
      WHERE f.${column} IS NOT NULL
      GROUP BY f.${column} HAVING SUM(${seen}) = 0`,
    roots,
  );
  const [files, movies, episodes, tracks, series, albums, artists, collections] = await Promise.all([
    query(`SELECT id FROM media_files WHERE libraryRootId IN (${marks})`, roots),
    onlyHidden('movieId'),
    onlyHidden('episodeId'),
    onlyHidden('trackId'),
    query(
      `SELECT e.seriesId AS id FROM episodes e JOIN media_files f ON f.episodeId = e.id
        GROUP BY e.seriesId HAVING SUM(${seen}) = 0`,
      roots,
    ),
    query(
      `SELECT t.albumId AS id FROM tracks t JOIN media_files f ON f.trackId = t.id
        GROUP BY t.albumId HAVING SUM(${seen}) = 0`,
      roots,
    ),
    // An artist counts through their own tracks and through tracks on albums credited to them.
    query(
      `SELECT x.artistId AS id FROM (
          SELECT t.artistId AS artistId, f.libraryRootId AS libraryRootId
            FROM tracks t JOIN media_files f ON f.trackId = t.id
          UNION ALL
          SELECT a.artistId, f.libraryRootId
            FROM albums a JOIN tracks t ON t.albumId = a.id JOIN media_files f ON f.trackId = t.id
        ) x
        GROUP BY x.artistId HAVING SUM(CASE WHEN x.libraryRootId IN (${marks}) THEN 0 ELSE 1 END) = 0`,
      roots,
    ),
    query(`SELECT id FROM audio_collections WHERE libraryRootId IN (${marks})`, roots),
  ]);
  const collectionIds = idSet(collections);
  const parts = collectionIds.size
    ? await query(`SELECT id FROM audio_parts WHERE collectionId IN (SELECT id FROM audio_collections WHERE libraryRootId IN (${marks}))`, roots)
    : [];
  return {
    all: false,
    roots: new Set(roots),
    hidden: {
      files: idSet(files),
      movies: idSet(movies),
      series: idSet(series),
      episodes: idSet(episodes),
      tracks: idSet(tracks),
      albums: idSet(albums),
      artists: idSet(artists),
      collections: collectionIds,
      parts: idSet(parts),
    },
  };
};

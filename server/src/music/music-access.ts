import type { IAccessScope } from '../access/library-access';

/**
 * The library-access rule (access/library-access.ts) as SQL conditions for music queries, so paged
 * lists, totals and counts only ever see what this user may: a track / album / artist is hidden
 * when it has files and every one of them is in a library not shared with them.
 *
 * Each takes the SQL expression of the id it tests (`t.id`, `pt.trackId`…). With nothing hidden
 * every condition is the literal 1 and queries are unchanged.
 */
export interface IMusicVisibility {
  readonly all: boolean;
  track: (idSql: string) => string;
  album: (idSql: string) => string;
  artist: (idSql: string) => string;
  /** A media_files row (by alias) in a library the user can see. */
  file: (alias: string) => string;
}

export const MUSIC_VISIBLE_ALL: IMusicVisibility = {
  all: true,
  track: () => '1',
  album: () => '1',
  artist: () => '1',
  file: () => '1',
};

// Ids are our own UUIDs (never request input); quoted anyway.
const sqlList = (ids: Iterable<string>) => [...ids].map((id) => `'${id.replace(/'/g, "''")}'`).join(',');

export const musicVisibility = (scope: IAccessScope): IMusicVisibility => {
  if (scope.all || !scope.roots.size) return MUSIC_VISIBLE_ALL;
  const roots = sqlList(scope.roots);
  const seen = (alias: string) => `${alias}.libraryRootId NOT IN (${roots})`;
  // Albums and artists: the scope's hidden ids (same rule, already worked out). Testing them per
  // row through tracks was 100x slower: tracks.albumId / artistId have no index.
  const notIn = (ids: ReadonlySet<string>) => {
    const list = sqlList(ids);
    return (id: string) => (list ? `${id} NOT IN (${list})` : '1');
  };
  return {
    all: false,
    // "No files at all, or a file the user can see" (tracks without files stay as they were).
    track: (id) => `(NOT EXISTS (SELECT 1 FROM media_files vf WHERE vf.trackId = ${id})
                     OR EXISTS (SELECT 1 FROM media_files vf WHERE vf.trackId = ${id} AND ${seen('vf')}))`,
    album: notIn(scope.hidden.albums),
    artist: notIn(scope.hidden.artists),
    file: seen,
  };
};

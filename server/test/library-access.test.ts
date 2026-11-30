// Run with `npm test -w server`. The visibility SQL on an in-memory SQLite with just the columns it reads.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import Database from 'better-sqlite3';
import { ACCESS_ALL, accessFilter, accessHiddenRoots, accessScopeBuild, accessSees } from '../src/access/library-access.ts';

const schema = `
  CREATE TABLE library_roots (id TEXT PRIMARY KEY, access TEXT NOT NULL DEFAULT 'all');
  CREATE TABLE library_root_users (libraryRootId TEXT, userId TEXT, PRIMARY KEY (libraryRootId, userId));
  CREATE TABLE media_files (id TEXT PRIMARY KEY, libraryRootId TEXT, movieId TEXT, episodeId TEXT, trackId TEXT);
  CREATE TABLE episodes (id TEXT PRIMARY KEY, seriesId TEXT);
  CREATE TABLE tracks (id TEXT PRIMARY KEY, albumId TEXT, artistId TEXT);
  CREATE TABLE albums (id TEXT PRIMARY KEY, artistId TEXT);
  CREATE TABLE audio_collections (id TEXT PRIMARY KEY, libraryRootId TEXT);
  CREATE TABLE audio_parts (id TEXT PRIMARY KEY, collectionId TEXT);
`;

/**
 * shared: everyone. sam: restricted, shared with Sam only. secret: restricted, shared with nobody.
 * - movie m1 only in sam; m2 in shared; m3 in both sam and shared.
 * - series s1: e1 in sam, e2 in sam. series s2: e3 in shared, e4 in sam (show stays, e4 hidden).
 * - album a1 (artist ar1) all in sam. album a2 (artist ar2): t3 in shared, t4 in sam.
 * - artist ar3 has no tracks of their own but is credited on album a3, whose track t5 is in shared.
 * - audiobook c1 in sam (parts p1, p2); c2 in shared.
 */
const fixture = () => {
  const db = new Database(':memory:');
  db.exec(schema);
  db.exec(`
    INSERT INTO library_roots VALUES ('shared', 'all'), ('sam', 'restricted'), ('secret', 'restricted');
    INSERT INTO library_root_users VALUES ('sam', 'u-sam');
    INSERT INTO media_files (id, libraryRootId, movieId) VALUES ('f1', 'sam', 'm1'), ('f2', 'shared', 'm2'), ('f3', 'sam', 'm3'), ('f4', 'shared', 'm3');
    INSERT INTO episodes VALUES ('e1', 's1'), ('e2', 's1'), ('e3', 's2'), ('e4', 's2');
    INSERT INTO media_files (id, libraryRootId, episodeId) VALUES ('f5', 'sam', 'e1'), ('f6', 'sam', 'e2'), ('f7', 'shared', 'e3'), ('f8', 'sam', 'e4');
    INSERT INTO albums VALUES ('a1', 'ar1'), ('a2', 'ar2'), ('a3', 'ar3');
    INSERT INTO tracks VALUES ('t1', 'a1', 'ar1'), ('t2', 'a1', 'ar1'), ('t3', 'a2', 'ar2'), ('t4', 'a2', 'ar2'), ('t5', 'a3', 'ar4');
    INSERT INTO media_files (id, libraryRootId, trackId) VALUES ('f9', 'sam', 't1'), ('f10', 'sam', 't2'), ('f11', 'shared', 't3'), ('f12', 'sam', 't4'), ('f13', 'shared', 't5');
    INSERT INTO audio_collections VALUES ('c1', 'sam'), ('c2', 'shared');
    INSERT INTO audio_parts VALUES ('p1', 'c1'), ('p2', 'c1'), ('p3', 'c2');
  `);
  const query = async (sql: string, params: unknown[] = []) => db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
  return { db, query };
};

const sorted = (set: ReadonlySet<string>) => [...set].sort();

describe('library access', () => {
  it('hides restricted libraries not shared with the member', async () => {
    const { query } = fixture();
    assert.deepEqual((await accessHiddenRoots(query, 'u-other')).sort(), ['sam', 'secret']);
    assert.deepEqual(await accessHiddenRoots(query, 'u-sam'), ['secret']);
  });

  it('a member everything is shared with filters nothing', async () => {
    const { query } = fixture();
    assert.equal(await accessScopeBuild(query, []), ACCESS_ALL);
  });

  it('hides titles whose every file is in a hidden library', async () => {
    const { query } = fixture();
    const scope = await accessScopeBuild(query, await accessHiddenRoots(query, 'u-other'));
    assert.equal(scope.all, false);
    assert.deepEqual(sorted(scope.hidden.movies), ['m1']);
    assert.deepEqual(sorted(scope.hidden.series), ['s1']);
    assert.deepEqual(sorted(scope.hidden.episodes), ['e1', 'e2', 'e4']);
    assert.deepEqual(sorted(scope.hidden.tracks), ['t1', 't2', 't4']);
    assert.deepEqual(sorted(scope.hidden.albums), ['a1']);
    assert.deepEqual(sorted(scope.hidden.artists), ['ar1']);
    assert.deepEqual(sorted(scope.hidden.collections), ['c1']);
    assert.deepEqual(sorted(scope.hidden.parts), ['p1', 'p2']);
    assert.deepEqual(sorted(scope.hidden.files), ['f1', 'f10', 'f12', 'f3', 'f5', 'f6', 'f8', 'f9']);
  });

  it('keeps titles that also have a file in a visible library', async () => {
    const { query } = fixture();
    const scope = await accessScopeBuild(query, ['sam', 'secret']);
    assert.ok(accessSees(scope, 'movies', 'm3'));
    assert.ok(accessSees(scope, 'series', 's2'));
    assert.ok(accessSees(scope, 'albums', 'a2'));
    assert.ok(accessSees(scope, 'artists', 'ar2'));
  });

  it('counts an artist through albums credited to them', async () => {
    const { query } = fixture();
    const scope = await accessScopeBuild(query, ['sam', 'secret']);
    assert.ok(accessSees(scope, 'artists', 'ar3'));
    assert.ok(accessSees(scope, 'artists', 'ar4'));
  });

  it('the member the library is shared with sees it', async () => {
    const { query } = fixture();
    const scope = await accessScopeBuild(query, await accessHiddenRoots(query, 'u-sam'));
    assert.equal(scope.all, false);
    assert.equal(scope.hidden.movies.size, 0);
    assert.equal(scope.hidden.albums.size, 0);
    assert.equal(scope.hidden.collections.size, 0);
  });

  it('filters rows by id', async () => {
    const { query } = fixture();
    const scope = await accessScopeBuild(query, ['sam']);
    const rows = [{ id: 'm1' }, { id: 'm2' }, { id: 'm3' }];
    assert.deepEqual(accessFilter(scope, 'movies', rows, (row) => row.id).map((row) => row.id), ['m2', 'm3']);
    assert.equal(accessFilter(ACCESS_ALL, 'movies', rows, (row) => row.id), rows);
  });
});

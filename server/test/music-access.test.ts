// Run with `npm test -w server`. The music SQL visibility conditions must agree with the access
// sets (library-access.ts) they stand in for, on the same kind of fixture.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import Database from 'better-sqlite3';
import { accessScopeBuild } from '../src/access/library-access.ts';
import { MUSIC_VISIBLE_ALL, musicVisibility } from '../src/music/music-access.ts';

const fixture = () => {
  const db = new Database(':memory:');
  db.exec(`
    CREATE TABLE library_roots (id TEXT PRIMARY KEY, access TEXT NOT NULL DEFAULT 'all');
    CREATE TABLE media_files (id TEXT PRIMARY KEY, libraryRootId TEXT, movieId TEXT, episodeId TEXT, trackId TEXT);
    CREATE TABLE episodes (id TEXT PRIMARY KEY, seriesId TEXT);
    CREATE TABLE tracks (id TEXT PRIMARY KEY, albumId TEXT, artistId TEXT);
    CREATE TABLE albums (id TEXT PRIMARY KEY, artistId TEXT);
    CREATE TABLE artists (id TEXT PRIMARY KEY);
    CREATE TABLE audio_collections (id TEXT PRIMARY KEY, libraryRootId TEXT);
    CREATE TABLE audio_parts (id TEXT PRIMARY KEY, collectionId TEXT);
    INSERT INTO library_roots VALUES ('shared', 'all'), ('sam', 'restricted');
    INSERT INTO artists VALUES ('ar1'), ('ar2'), ('ar3'), ('ar4'), ('ar5');
    INSERT INTO albums VALUES ('a1', 'ar1'), ('a2', 'ar2'), ('a3', 'ar3'), ('a4', 'ar5');
    -- a1 only in sam; a2 split; a3 (credited to ar3, track by ar4) shared; a4 has a track without a file.
    INSERT INTO tracks VALUES ('t1', 'a1', 'ar1'), ('t2', 'a1', 'ar1'), ('t3', 'a2', 'ar2'), ('t4', 'a2', 'ar2'),
                              ('t5', 'a3', 'ar4'), ('t6', 'a4', 'ar5');
    INSERT INTO media_files (id, libraryRootId, trackId) VALUES
      ('f1', 'sam', 't1'), ('f2', 'sam', 't2'), ('f3', 'shared', 't3'), ('f4', 'sam', 't4'), ('f5', 'shared', 't5');
  `);
  const query = async (sql: string, params: unknown[] = []) => db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
  return { db, query };
};

const ids = (db: Database.Database, sql: string) => (db.prepare(sql).all() as Array<{ id: string }>).map((row) => row.id).sort();

describe('music visibility SQL', () => {
  it('is a no-op with nothing hidden', () => {
    assert.equal(MUSIC_VISIBLE_ALL.track('t.id'), '1');
    assert.equal(MUSIC_VISIBLE_ALL.file('f'), '1');
  });

  it('agrees with the access sets for tracks, albums and artists', async () => {
    const { db, query } = fixture();
    const scope = await accessScopeBuild(query, ['sam']);
    const v = musicVisibility(scope);
    const visible = (table: string, alias: string, cond: string) => ids(db, `SELECT ${alias}.id FROM ${table} ${alias} WHERE ${cond}`);
    const expected = (table: string, hidden: ReadonlySet<string>) => ids(db, `SELECT id FROM ${table}`).filter((id) => !hidden.has(id));
    assert.deepEqual(visible('tracks', 't', v.track('t.id')), expected('tracks', scope.hidden.tracks));
    assert.deepEqual(visible('albums', 'a', v.album('a.id')), expected('albums', scope.hidden.albums));
    assert.deepEqual(visible('artists', 'ar', v.artist('ar.id')), expected('artists', scope.hidden.artists));
    // Spot checks: sam-only album / artist hidden, split and file-less ones kept.
    assert.deepEqual(visible('albums', 'a', v.album('a.id')), ['a2', 'a3', 'a4']);
    assert.deepEqual(visible('artists', 'ar', v.artist('ar.id')), ['ar2', 'ar3', 'ar4', 'ar5']);
  });

  it('picks files only from visible libraries', async () => {
    const { db, query } = fixture();
    const v = musicVisibility(await accessScopeBuild(query, ['sam']));
    assert.deepEqual(ids(db, `SELECT f.id FROM media_files f WHERE ${v.file('f')}`), ['f3', 'f5']);
  });
});

import { randomUUID } from 'crypto';
import path from 'path';
import { discSplit, isPlaceholderName } from './folder-tags';

/**
 * Albums are keyed by (album artist, title), and the album artist falls back to the track
 * artist when files have no album-artist tag. A soundtrack or compilation tagged that way
 * becomes one album per track artist ("Baby Driver" × 29). This puts them back together: albums
 * with the same title whose tracks sit in the same folder are one album, credited to
 * "Various Artists" when their artists differ. Runs after music matching and at startup.
 */

export const VARIOUS_ARTISTS = 'Various Artists';

const DISC_FOLDER = /^(disc|disk|cd)\s*\d+$/i;

type Queryable = { query: (sql: string, params?: unknown[]) => Promise<any> };

interface ITrackRow {
  albumId: string;
  artistId: string;
  albumTitle: string;
  createdAt: string | null;
  path: string | null;
  rootPath: string | null;
}

/** The album's folder: the file's folder, or its parent for "CD1" / "Disc 2" subfolders. */
const albumDir = (filePath: string): string => {
  let dir = path.dirname(filePath);
  if (DISC_FOLDER.test(path.basename(dir))) dir = path.dirname(dir);
  return dir.toLowerCase();
};

const sameDir = (a: string, b: string) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

const artistEnsure = async (db: Queryable, name: string): Promise<string> => {
  const existing: Array<{ id: string }> = await db.query('SELECT id FROM artists WHERE name = ? COLLATE NOCASE LIMIT 1', [name]);
  if (existing[0]) return existing[0].id;
  const id = randomUUID();
  await db.query('INSERT INTO artists (id, name) VALUES (?, ?)', [id, name]);
  return id;
};

/** Returns how many album rows were folded into others. */
export const albumsSplitMerge = async (db: Queryable): Promise<number> => {
  const rows: ITrackRow[] = await db.query(`
    SELECT t.albumId, a.artistId, a.title AS albumTitle, a.createdAt, f.path, r.path AS rootPath
      FROM tracks t
      JOIN albums a ON a.id = t.albumId
      JOIN media_files f ON f.id = (SELECT f2.id FROM media_files f2 WHERE f2.trackId = t.id LIMIT 1)
      LEFT JOIN library_roots r ON r.id = f.libraryRootId`);
  // folder + title → album id → its track count, artist and age
  const groups = new Map<string, Map<string, { artistId: string; createdAt: string | null; tracks: number }>>();
  for (const row of rows) {
    if (!row.path || isPlaceholderName(row.albumTitle)) continue;
    // Loose files directly in a library folder aren't an album, even when they share a tag.
    if (row.rootPath && sameDir(path.dirname(row.path), row.rootPath)) continue;
    const key = `${albumDir(row.path)}|${row.albumTitle.trim().toLowerCase()}`;
    let albums = groups.get(key);
    if (!albums) groups.set(key, (albums = new Map()));
    const seen = albums.get(row.albumId);
    if (seen) seen.tracks += 1;
    else albums.set(row.albumId, { artistId: row.artistId, createdAt: row.createdAt, tracks: 1 });
  }

  let merged = 0;
  const done = new Set<string>();
  for (const albums of groups.values()) {
    if (albums.size < 2) continue;
    const ids = [...albums.keys()].filter((id) => !done.has(id));
    if (ids.length < 2) continue;
    ids.sort((a, b) => {
      const x = albums.get(a)!;
      const y = albums.get(b)!;
      return y.tracks - x.tracks || String(x.createdAt || '').localeCompare(String(y.createdAt || ''));
    });
    const [keep, ...others] = ids;
    const artists = new Set(ids.map((id) => albums.get(id)!.artistId));
    const artistId = artists.size > 1 ? await artistEnsure(db, VARIOUS_ARTISTS) : albums.get(keep)!.artistId;
    await albumsFold(db, keep, others, artistId);
    ids.forEach((id) => done.add(id));
    merged += others.length;
  }
  if (merged) await artistsOrphanDelete(db);
  return merged;
};

/**
 * Albums stored per disc ("Masters of the Universe CD1", "… CD2", from tags that put the disc in
 * the album name): renamed to the album, the disc number moved onto their tracks, and the discs
 * of one album (same artist) folded together. The scanner does the same for new files
 * (MatchService.musicIdentify). Returns how many disc albums were renamed or folded.
 */
export const albumDiscsMerge = async (db: Queryable): Promise<number> => {
  const rows: Array<{ id: string; artistId: string; title: string }> = await db.query('SELECT id, artistId, title FROM albums');
  const plain = new Map<string, string>();
  const groups = new Map<string, { base: string; artistId: string; discs: Array<{ id: string; disc: number }> }>();
  for (const row of rows) {
    const split = discSplit(row.title);
    const key = `${row.artistId}|${(split?.base || row.title).toLowerCase()}`;
    if (!split) {
      plain.set(key, row.id);
      continue;
    }
    let group = groups.get(key);
    if (!group) groups.set(key, (group = { base: split.base, artistId: row.artistId, discs: [] }));
    group.discs.push({ id: row.id, disc: split.disc });
  }
  let changed = 0;
  for (const [key, group] of groups) {
    // Two "CD1"s of one album are copies, not discs: leave them for a person to sort out.
    if (new Set(group.discs.map((row) => row.disc)).size !== group.discs.length) continue;
    group.discs.sort((a, b) => a.disc - b.disc);
    // The disc in the album name wins over the tag (each CD's rip is often tagged disc "1/1").
    for (const row of group.discs) {
      await db.query('UPDATE tracks SET discNumber = ? WHERE albumId = ?', [row.disc, row.id]);
    }
    const keep = plain.get(key) || group.discs[0].id;
    if (keep === group.discs[0].id) await db.query('UPDATE albums SET title = ? WHERE id = ?', [group.base, keep]);
    const others = group.discs.map((row) => row.id).filter((id) => id !== keep);
    if (others.length) await albumsFold(db, keep, others, group.artistId);
    changed += group.discs.length;
  }
  return changed;
};

/**
 * Moves the tracks and plays of `others` onto `keep` and deletes them. The survivor keeps its
 * own cover, MusicBrainz id, year and hand-set type, taking the others' where it has none.
 */
const albumsFold = async (db: Queryable, keep: string, others: string[], artistId: string) => {
  const marks = others.map(() => '?').join(', ');
  await db.query(`
    UPDATE albums SET
      artistId = ?,
      year = COALESCE(year, (SELECT o.year FROM albums o WHERE o.id IN (${marks}) AND o.year IS NOT NULL LIMIT 1)),
      coverPath = COALESCE(coverPath, (SELECT o.coverPath FROM albums o WHERE o.id IN (${marks}) AND o.coverPath IS NOT NULL LIMIT 1)),
      coverColor = CASE WHEN coverPath IS NULL THEN NULL ELSE coverColor END,
      musicbrainzId = COALESCE(musicbrainzId, (SELECT o.musicbrainzId FROM albums o WHERE o.id IN (${marks}) AND o.musicbrainzId IS NOT NULL LIMIT 1)),
      kindOverride = COALESCE(kindOverride, (SELECT o.kindOverride FROM albums o WHERE o.id IN (${marks}) AND o.kindOverride IS NOT NULL LIMIT 1))
    WHERE id = ?`, [artistId, ...others, ...others, ...others, ...others, keep]);
  await db.query(`UPDATE tracks SET albumId = ? WHERE albumId IN (${marks})`, [keep, ...others]);
  await db.query(`UPDATE music_plays SET albumId = ? WHERE albumId IN (${marks})`, [keep, ...others]);
  await db.query(`DELETE FROM albums WHERE id IN (${marks})`, others);
};

const artistsOrphanDelete = (db: Queryable) => db.query(`
  DELETE FROM artists WHERE NOT EXISTS (SELECT 1 FROM albums a WHERE a.artistId = artists.id)
    AND NOT EXISTS (SELECT 1 FROM tracks t WHERE t.artistId = artists.id)`);

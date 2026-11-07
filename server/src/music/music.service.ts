import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import fs from 'fs';
import { parseFile } from 'music-metadata';
import path from 'path';
import { DataSource } from 'typeorm';
import { mapPool } from '../common/limit';
import { dataDirEnsure } from '../config/data-dir';
import { likePattern, searchNeedle } from '../library/global-search';
import { imageTint, trackArtStore } from './cover-art';
import { genreClean } from './genre';

export type MusicStationKey = 'library' | 'deep-cuts' | 'rediscover' | 'sonic-journey';

const STATION_KEYS: MusicStationKey[] = ['library', 'deep-cuts', 'rediscover', 'sonic-journey'];
const STATION_TRACKS = 50;
const REDISCOVER_DAYS = 180;
const POPULAR_COUNT = 5;
/** A listen shorter than this isn't recorded (skips, previews). */
const PLAY_MIN_SECONDS = 30;
const PAGE_MAX = 200;
/** Placeholder artists that make poor mixes. */
const NOT_REAL_ARTIST = `LOWER(ar.name) NOT IN ('various artists', 'unknown artist', 'various', 'va')`;

interface ITrackRow {
  id: string;
  title: string;
  duration: number | null;
  trackNumber: number | null;
  discNumber: number | null;
  genre: string | null;
  albumId: string;
  albumTitle: string;
  coverPath: string | null;
  coverColor: string | null;
  artistId: string;
  artistName: string;
}

interface IAlbumRow {
  id: string;
  title: string;
  year: number | null;
  coverPath: string | null;
  coverColor: string | null;
  createdAt: string | null;
  artistId: string;
  artistName: string;
  trackCount: number;
}

interface IArtistRow {
  id: string;
  name: string;
  genre: string | null;
  albumCount: number;
  trackCount: number;
}

/** Tracks that have a file to play. */
const PLAYABLE = 'EXISTS (SELECT 1 FROM media_files f WHERE f.trackId = t.id)';

const TRACK_SELECT = `
  SELECT t.id, t.title, t.duration, t.trackNumber, t.discNumber, NULLIF(t.genre, '') AS genre,
         t.albumId, a.title AS albumTitle,
         COALESCE(NULLIF(t.coverPath, ''), a.coverPath) AS coverPath,
         CASE WHEN NULLIF(t.coverPath, '') IS NOT NULL THEN t.coverColor ELSE a.coverColor END AS coverColor,
         a.artistId, ar.name AS artistName
    FROM tracks t
    JOIN albums a ON a.id = t.albumId
    JOIN artists ar ON ar.id = a.artistId`;

const ALBUM_SELECT = `
  SELECT a.id, a.title, a.year, a.coverPath, a.coverColor, a.createdAt, a.artistId, ar.name AS artistName,
         (SELECT COUNT(*) FROM tracks t WHERE t.albumId = a.id) AS trackCount
    FROM albums a
    JOIN artists ar ON ar.id = a.artistId`;

/** Artist with their most common genre (window function picks the top genre per artist). */
const ARTIST_SELECT = `
  SELECT ar.id, ar.name, g.genre,
         (SELECT COUNT(*) FROM albums a WHERE a.artistId = ar.id) AS albumCount,
         (SELECT COUNT(*) FROM tracks t JOIN albums a ON a.id = t.albumId WHERE a.artistId = ar.id) AS trackCount
    FROM artists ar
    LEFT JOIN (
      SELECT artistId, genre FROM (
        SELECT a.artistId, t.genre, ROW_NUMBER() OVER (PARTITION BY a.artistId ORDER BY COUNT(*) DESC, t.genre) AS rn
          FROM tracks t JOIN albums a ON a.id = t.albumId
         WHERE t.genre IS NOT NULL AND t.genre <> ''
         GROUP BY a.artistId, t.genre
      ) WHERE rn = 1
    ) g ON g.artistId = ar.id`;

const intParam = (raw: unknown, fallback: number, min: number, max: number) => {
  const value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(value)));
};

const isoDate = (raw: string | null | undefined): string | undefined => {
  if (!raw) return undefined;
  const text = /[zZ]|[+-]\d\d:?\d\d$/.test(raw) ? raw : `${raw.replace(' ', 'T')}Z`;
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
};


/** Mobile music API: home, artists, tracks, search, genres, likes, playlists, plays, stations. */
@Injectable()
export class MusicService implements OnModuleInit {
  private readonly logger = new Logger(MusicService.name);

  constructor(@InjectDataSource() private readonly db: DataSource) {}

  onModuleInit() {
    // Fill genres and cover colours for libraries scanned before those columns existed.
    setTimeout(() => {
      void this.backfill().catch((err) => this.logger.warn(`music backfill: ${err instanceof Error ? err.message : err}`));
    }, 5000);
  }

  // ---------- home ----------

  async home(userId: string) {
    const [recentlyPlayed, recentlyAdded, topArtists, stations] = await Promise.all([
      this.recentlyPlayedAlbums(userId, 6),
      this.albumRows(`${ALBUM_SELECT} ORDER BY a.createdAt DESC, a.title COLLATE NOCASE LIMIT 10`, []),
      this.topArtists(userId, 3),
      this.stations(userId),
    ]);
    return { recentlyPlayed, recentlyAdded, topArtists, stations };
  }

  private async recentlyPlayedAlbums(userId: string, limit: number) {
    return this.albumRows(`
      ${ALBUM_SELECT}
      JOIN (SELECT albumId, MAX(playedAt) AS lastPlayed FROM music_plays WHERE userId = ? GROUP BY albumId) p
        ON p.albumId = a.id
      ORDER BY p.lastPlayed DESC
      LIMIT ?`, [userId, limit]);
  }

  private async topArtists(userId: string, limit: number) {
    const played = await this.artistRows(`
      ${ARTIST_SELECT}
      JOIN (SELECT a.artistId, COUNT(*) AS n FROM music_plays p JOIN albums a ON a.id = p.albumId
             WHERE p.userId = ? GROUP BY a.artistId) pc ON pc.artistId = ar.id
      WHERE ${NOT_REAL_ARTIST}
      ORDER BY pc.n DESC
      LIMIT ?`, [userId, limit]);
    if (played.length >= limit) return played;
    const fill = await this.artistRows(`${ARTIST_SELECT} WHERE ${NOT_REAL_ARTIST} ORDER BY trackCount DESC, ar.name COLLATE NOCASE LIMIT ?`, [limit * 2]);
    const seen = new Set(played.map((row) => row.id));
    return [...played, ...fill.filter((row) => !seen.has(row.id))].slice(0, limit);
  }

  // ---------- stations ----------

  async stations(userId: string) {
    const rediscover = await this.rediscoverCount(userId);
    return [
      { key: 'library' as const, name: 'Library radio', sub: 'Everything you own, shuffled', available: true },
      { key: 'deep-cuts' as const, name: 'Deep cuts', sub: 'Album tracks you rarely play', available: true },
      {
        key: 'rediscover' as const,
        name: 'Rediscover',
        sub: 'Not played in six months',
        available: rediscover > 0,
        unavailableReason: rediscover > 0 ? undefined : 'Nothing to rediscover yet. Keep listening.',
      },
      {
        key: 'sonic-journey' as const,
        name: 'Sonic journey',
        sub: 'From one sound to another',
        available: false,
        unavailableReason: 'Sonic journey is coming soon',
      },
    ];
  }

  async stationTracks(userId: string, keyRaw: string) {
    const key = STATION_KEYS.find((k) => k === keyRaw);
    if (!key) throw new NotFoundException('Unknown station');
    const names: Record<MusicStationKey, string> = {
      library: 'Library radio',
      'deep-cuts': 'Deep cuts',
      rediscover: 'Rediscover',
      'sonic-journey': 'Sonic journey',
    };
    let tracks: ReturnType<MusicService['trackPublic']>[] = [];
    if (key === 'library') {
      tracks = await this.trackRows(`${TRACK_SELECT} WHERE ${PLAYABLE} ORDER BY RANDOM() LIMIT ?`, [STATION_TRACKS]);
    } else if (key === 'deep-cuts') {
      // Past the opening tracks, never or barely played by this user.
      tracks = await this.trackRows(`
        ${TRACK_SELECT}
        WHERE ${PLAYABLE} AND COALESCE(t.trackNumber, 99) > 3
          AND (SELECT COUNT(*) FROM music_plays p WHERE p.trackId = t.id AND p.userId = ?) < 2
        ORDER BY RANDOM() LIMIT ?`, [userId, STATION_TRACKS]);
    } else if (key === 'rediscover') {
      tracks = await this.trackRows(`
        ${TRACK_SELECT}
        JOIN (${this.rediscoverAlbumsSql()}) r ON r.albumId = t.albumId
        WHERE ${PLAYABLE}
        ORDER BY RANDOM() LIMIT ?`, [userId, STATION_TRACKS]);
    }
    return { key, name: names[key], tracks };
  }

  /** Albums this user played, but not in the last six months. */
  private rediscoverAlbumsSql() {
    return `SELECT albumId FROM music_plays WHERE userId = ? GROUP BY albumId
            HAVING MAX(playedAt) < datetime('now', '-${REDISCOVER_DAYS} days')`;
  }

  private async rediscoverCount(userId: string) {
    const rows = await this.db.query(`SELECT COUNT(*) AS n FROM (${this.rediscoverAlbumsSql()})`, [userId]);
    return Number(rows[0]?.n) || 0;
  }

  // ---------- artists ----------

  async artists(query: Record<string, unknown>) {
    const offset = intParam(query.offset, 0, 0, 1_000_000);
    const limit = intParam(query.limit, 60, 1, PAGE_MAX);
    const q = searchNeedle(query.q);
    const where = q ? `WHERE LOWER(ar.name) LIKE ? ESCAPE '\\'` : '';
    const params = q ? [likePattern(q)] : [];
    const [items, count] = await Promise.all([
      this.artistRows(`${ARTIST_SELECT} ${where} ORDER BY ar.name COLLATE NOCASE LIMIT ? OFFSET ?`, [...params, limit, offset]),
      this.db.query(`SELECT COUNT(*) AS n FROM artists ar ${where}`, params),
    ]);
    return { items, total: Number(count[0]?.n) || 0, offset, limit };
  }

  async artist(userId: string, id: string) {
    const [artist] = await this.artistRows(`${ARTIST_SELECT} WHERE ar.id = ?`, [id]);
    if (!artist) throw new NotFoundException('Artist not found');
    const [albums, mostPlayed] = await Promise.all([
      this.albumRows(`${ALBUM_SELECT} WHERE a.artistId = ? ORDER BY a.year IS NULL, a.year DESC, a.title COLLATE NOCASE`, [id]),
      this.trackRows(`
        ${TRACK_SELECT}
        JOIN (SELECT trackId, COUNT(*) AS n FROM music_plays WHERE userId = ? GROUP BY trackId) pc ON pc.trackId = t.id
        WHERE a.artistId = ? AND ${PLAYABLE}
        ORDER BY pc.n DESC LIMIT ?`, [userId, id, POPULAR_COUNT]),
    ]);
    let popular = mostPlayed;
    if (popular.length < POPULAR_COUNT) {
      // Before there's history: the opening tracks of each album, newest album first.
      const openers = await this.trackRows(`
        ${TRACK_SELECT}
        WHERE a.artistId = ? AND ${PLAYABLE}
        ORDER BY COALESCE(t.trackNumber, 99), a.year IS NULL, a.year DESC
        LIMIT ?`, [id, POPULAR_COUNT * 2]);
      const seen = new Set(popular.map((row) => row.id));
      popular = [...popular, ...openers.filter((row) => !seen.has(row.id))].slice(0, POPULAR_COUNT);
    }
    return { ...artist, albums, popular };
  }

  // ---------- tracks ----------

  async tracks(query: Record<string, unknown>) {
    const offset = intParam(query.offset, 0, 0, 1_000_000);
    const limit = intParam(query.limit, 100, 1, PAGE_MAX);
    const q = searchNeedle(query.q);
    const genre = typeof query.genre === 'string' ? query.genre.trim() : '';
    const artistId = typeof query.artistId === 'string' ? query.artistId : '';
    // sort=album: album order (oldest album first), for playing an artist's whole catalogue.
    const order = query.sort === 'album'
      ? 'a.year IS NULL, a.year, a.title COLLATE NOCASE, COALESCE(t.discNumber, 1), COALESCE(t.trackNumber, 999)'
      : 't.title COLLATE NOCASE, ar.name COLLATE NOCASE';
    const clauses = [PLAYABLE];
    const params: unknown[] = [];
    if (q) {
      clauses.push(`(LOWER(t.title) LIKE ? ESCAPE '\\' OR LOWER(ar.name) LIKE ? ESCAPE '\\')`);
      params.push(likePattern(q), likePattern(q));
    }
    if (genre) {
      clauses.push('t.genre = ? COLLATE NOCASE');
      params.push(genre);
    }
    if (artistId) {
      clauses.push('a.artistId = ?');
      params.push(artistId);
    }
    const where = `WHERE ${clauses.join(' AND ')}`;
    const [items, count] = await Promise.all([
      this.trackRows(`${TRACK_SELECT} ${where} ORDER BY ${order} LIMIT ? OFFSET ?`, [...params, limit, offset]),
      this.db.query(`SELECT COUNT(*) AS n FROM tracks t JOIN albums a ON a.id = t.albumId JOIN artists ar ON ar.id = a.artistId ${where}`, params),
    ]);
    return { items, total: Number(count[0]?.n) || 0, offset, limit };
  }

  // ---------- search + genres ----------

  async search(raw: unknown) {
    const q = searchNeedle(raw);
    if (!q) return { artists: [], albums: [], tracks: [] };
    const like = likePattern(q);
    const [artists, albums, tracks] = await Promise.all([
      this.artistRows(`
        ${ARTIST_SELECT}
        WHERE LOWER(ar.name) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(g.genre, '')) = ?
        ORDER BY (LOWER(ar.name) = ?) DESC, (LOWER(ar.name) LIKE ? ESCAPE '\\') DESC, trackCount DESC
        LIMIT 6`, [like, q, q, `${q}%`]),
      this.albumRows(`
        ${ALBUM_SELECT}
        WHERE LOWER(a.title) LIKE ? ESCAPE '\\' OR LOWER(ar.name) LIKE ? ESCAPE '\\'
           OR EXISTS (SELECT 1 FROM tracks gt WHERE gt.albumId = a.id AND LOWER(gt.genre) = ?)
        ORDER BY (LOWER(a.title) = ?) DESC, (LOWER(a.title) LIKE ? ESCAPE '\\') DESC, a.year DESC
        LIMIT 10`, [like, like, q, q, `${q}%`]),
      this.trackRows(`
        ${TRACK_SELECT}
        WHERE ${PLAYABLE} AND (LOWER(t.title) LIKE ? ESCAPE '\\' OR LOWER(ar.name) LIKE ? ESCAPE '\\' OR LOWER(t.genre) = ?)
        ORDER BY (LOWER(t.title) = ?) DESC, (LOWER(t.title) LIKE ? ESCAPE '\\') DESC, t.title COLLATE NOCASE
        LIMIT 8`, [like, like, q, q, `${q}%`]),
    ]);
    return { artists, albums, tracks };
  }

  async genres() {
    const rows = await this.db.query(`
      SELECT t.genre AS name, COUNT(*) AS trackCount
        FROM tracks t
       WHERE t.genre IS NOT NULL AND t.genre <> '' AND ${PLAYABLE}
       GROUP BY t.genre COLLATE NOCASE
       ORDER BY trackCount DESC
       LIMIT 12`);
    return rows.map((row: { name: string; trackCount: number }) => ({ name: row.name, trackCount: Number(row.trackCount) }));
  }

  // ---------- likes ----------

  async likedIds(userId: string) {
    const rows = await this.db.query('SELECT trackId FROM track_likes WHERE userId = ? ORDER BY createdAt DESC', [userId]);
    return { trackIds: rows.map((row: { trackId: string }) => row.trackId) };
  }

  async likeSet(userId: string, trackId: string, liked: boolean) {
    const exists = await this.db.query('SELECT 1 FROM tracks WHERE id = ?', [trackId]);
    if (!exists.length) throw new NotFoundException('Track not found');
    if (liked) {
      await this.db.query(
        `INSERT OR IGNORE INTO track_likes (id, userId, trackId, createdAt) VALUES (lower(hex(randomblob(16))), ?, ?, datetime('now'))`,
        [userId, trackId],
      );
    } else {
      await this.db.query('DELETE FROM track_likes WHERE userId = ? AND trackId = ?', [userId, trackId]);
    }
    return { trackId, liked };
  }

  // ---------- playlists ----------

  async playlists(userId: string) {
    const liked = await this.db.query(`
      SELECT COUNT(*) AS n, COALESCE(SUM(t.duration), 0) AS d
        FROM track_likes l JOIN tracks t ON t.id = l.trackId WHERE l.userId = ?`, [userId]);
    const own = await this.db.query(`
      SELECT p.id, p.name, p.description,
             (SELECT COUNT(*) FROM playlist_tracks pt WHERE pt.playlistId = p.id) AS n,
             (SELECT COALESCE(SUM(t.duration), 0) FROM playlist_tracks pt JOIN tracks t ON t.id = pt.trackId WHERE pt.playlistId = p.id) AS d
        FROM playlists p WHERE p.userId = ? ORDER BY p.updatedAt DESC`, [userId]);
    return [
      {
        id: 'liked',
        kind: 'liked' as const,
        name: 'Liked tracks',
        description: 'Everything you’ve hearted',
        trackCount: Number(liked[0]?.n) || 0,
        durationSeconds: Math.round(Number(liked[0]?.d) || 0),
      },
      ...own.map((row: { id: string; name: string; description: string | null; n: number; d: number }) => ({
        id: row.id,
        kind: 'user' as const,
        name: row.name,
        description: row.description,
        trackCount: Number(row.n) || 0,
        durationSeconds: Math.round(Number(row.d) || 0),
      })),
    ];
  }

  async playlist(userId: string, id: string) {
    const list = (await this.playlists(userId)).find((row) => row.id === id);
    if (!list) throw new NotFoundException('Playlist not found');
    const tracks = id === 'liked'
      ? await this.trackRows(`${TRACK_SELECT} JOIN track_likes l ON l.trackId = t.id WHERE l.userId = ? AND ${PLAYABLE} ORDER BY l.createdAt DESC`, [userId])
      : await this.trackRows(`${TRACK_SELECT} JOIN playlist_tracks pt ON pt.trackId = t.id WHERE pt.playlistId = ? AND ${PLAYABLE} ORDER BY pt.position`, [id]);
    return { ...list, tracks };
  }

  // ---------- plays ----------

  async playsRecord(userId: string, body: { plays?: unknown }) {
    if (!Array.isArray(body?.plays)) throw new BadRequestException('plays must be an array');
    let saved = 0;
    for (const raw of body.plays.slice(0, 500)) {
      const play = raw as { trackId?: unknown; playedAt?: unknown; playedSeconds?: unknown; completed?: unknown };
      const seconds = Number(play.playedSeconds) || 0;
      const completed = play.completed === true;
      if (typeof play.trackId !== 'string' || (!completed && seconds < PLAY_MIN_SECONDS)) continue;
      const when = new Date(typeof play.playedAt === 'string' ? play.playedAt : Date.now());
      const playedAt = Number.isNaN(when.getTime()) ? new Date() : when;
      const track = await this.db.query('SELECT albumId FROM tracks WHERE id = ?', [play.trackId]);
      if (!track.length) continue;
      // The engine retries unsent batches, so the same listen can arrive twice.
      const dupe = await this.db.query('SELECT 1 FROM music_plays WHERE userId = ? AND trackId = ? AND playedAt = ?', [
        userId, play.trackId, playedAt.toISOString().replace('T', ' ').replace('Z', ''),
      ]);
      if (dupe.length) continue;
      await this.db.query(
        `INSERT INTO music_plays (id, userId, trackId, albumId, playedAt, playedSeconds, completed)
         VALUES (lower(hex(randomblob(16))), ?, ?, ?, ?, ?, ?)`,
        [userId, play.trackId, track[0].albumId, playedAt.toISOString().replace('T', ' ').replace('Z', ''), seconds, completed ? 1 : 0],
      );
      saved += 1;
    }
    return { saved };
  }

  // ---------- album colour (used by the album detail too) ----------

  async coverColorEnsure(albumId: string, coverPath: string | null, current: string | null): Promise<string | null> {
    if (current != null) return current || null;
    const color = coverPath ? await this.coverColorCompute(coverPath) : '';
    await this.db.query('UPDATE albums SET coverColor = ? WHERE id = ?', [color, albumId]);
    return color || null;
  }

  private async coverColorCompute(coverPath: string): Promise<string> {
    const abs = path.join(dataDirEnsure(), 'images', coverPath);
    if (!fs.existsSync(abs)) return '';
    return imageTint(abs);
  }

  private async backfill() {
    const albums: Array<{ id: string; coverPath: string | null }> = await this.db.query(
      'SELECT id, coverPath FROM albums WHERE coverColor IS NULL',
    );
    await mapPool(albums, 4, (row) => this.coverColorEnsure(row.id, row.coverPath, null));
    const tracks: Array<{ id: string; path: string }> = await this.db.query(`
      SELECT t.id, (SELECT f.path FROM media_files f WHERE f.trackId = t.id LIMIT 1) AS path
        FROM tracks t WHERE t.genre IS NULL`);
    await mapPool(tracks, 4, async (row) => {
      let genre = '';
      if (row.path && fs.existsSync(row.path)) {
        try {
          const meta = await parseFile(row.path, { duration: false, skipCovers: true });
          genre = genreClean(meta.common.genre?.[0]);
        } catch {
          genre = '';
        }
      }
      await this.db.query('UPDATE tracks SET genre = ? WHERE id = ?', [genre, row.id]);
    });
    // Each track's own embedded picture (when it differs from the album cover).
    const arts: Array<{ id: string; path: string | null; albumCover: string | null }> = await this.db.query(`
      SELECT t.id, (SELECT f.path FROM media_files f WHERE f.trackId = t.id LIMIT 1) AS path, a.coverPath AS albumCover
        FROM tracks t JOIN albums a ON a.id = t.albumId WHERE t.coverPath IS NULL`);
    let ownArt = 0;
    await mapPool(arts, 3, async (row) => {
      let art: { coverPath: string; coverColor: string } | null = null;
      if (row.path && fs.existsSync(row.path)) {
        try {
          const meta = await parseFile(row.path, { duration: false, skipCovers: false });
          const pic = meta.common.picture?.[0];
          art = await trackArtStore(pic?.data ? Buffer.from(pic.data) : null, row.albumCover);
        } catch {
          art = null;
        }
      }
      if (art) ownArt += 1;
      await this.db.query('UPDATE tracks SET coverPath = ?, coverColor = ? WHERE id = ?', [art?.coverPath ?? '', art?.coverColor || null, row.id]);
    });
    if (albums.length || tracks.length || arts.length) {
      this.logger.log(`music backfill: ${albums.length} cover colours, ${tracks.length} track genres, ${ownArt}/${arts.length} tracks with their own art`);
    }
  }

  // ---------- row mapping ----------

  private async trackRows(sql: string, params: unknown[]) {
    const rows: ITrackRow[] = await this.db.query(sql, params);
    return rows.map((row) => this.trackPublic(row));
  }

  private trackPublic(row: ITrackRow) {
    return {
      id: row.id,
      title: row.title,
      duration: row.duration,
      trackNumber: row.trackNumber,
      discNumber: row.discNumber,
      genre: row.genre || null,
      albumId: row.albumId,
      albumTitle: row.albumTitle,
      artistId: row.artistId,
      artistName: row.artistName,
      coverUrl: this.imageUrl(row.coverPath),
      coverColor: row.coverColor || null,
    };
  }

  private async albumRows(sql: string, params: unknown[]) {
    const rows: IAlbumRow[] = await this.db.query(sql, params);
    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      year: row.year,
      artistName: row.artistName,
      artistId: row.artistId,
      coverUrl: this.imageUrl(row.coverPath),
      coverColor: row.coverColor || null,
      trackCount: Number(row.trackCount) || 0,
      createdAt: isoDate(row.createdAt),
    }));
  }

  private async artistRows(sql: string, params: unknown[]) {
    const rows: IArtistRow[] = await this.db.query(sql, params);
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      genre: row.genre || null,
      albumCount: Number(row.albumCount) || 0,
      trackCount: Number(row.trackCount) || 0,
    }));
  }

  /** Same URL shape as LibraryService.imageUrl (mtime stamp busts caches after a cover change). */
  private imageUrl(relative: string | null): string | null {
    if (!relative) return null;
    let stamp = 0;
    try {
      stamp = Math.floor(fs.statSync(path.join(dataDirEnsure(), 'images', relative)).mtimeMs);
    } catch {
      stamp = 0;
    }
    return `/api/images/${relative}${stamp ? `?v=${stamp}` : ''}`;
  }
}

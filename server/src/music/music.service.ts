import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleInit } from '@nestjs/common';
import { createHash, randomUUID } from 'crypto';
import { InjectDataSource } from '@nestjs/typeorm';
import fs from 'fs';
import { parseFile } from 'music-metadata';
import path from 'path';
import { DataSource } from 'typeorm';
import { mapPool } from '../common/limit';
import { dataDirEnsure } from '../config/data-dir';
import { ACCESS_ALL, IAccessScope, accessFilter, accessSees } from '../access/library-access';
import { likePattern, searchNeedle } from '../library/global-search';
import { albumKindsRefresh } from './album-kind';
import { albumDiscsMerge, albumsSplitMerge } from './album-merge';
import { imageTint, trackArtStore } from './cover-art';
import { IMusicVisibility, MUSIC_VISIBLE_ALL, musicVisibility } from './music-access';
import { albumFromFolder } from './folder-tags';
import { genreClean, genreForTrack, RARE_GENRE_MAX } from './genre';
import { RadioService, RadioType } from './radio.service';
import { SimilarService } from './similar.service';

export type MusicStationKey = 'library' | 'deep-cuts' | 'rediscover' | 'sonic-journey';

const STATION_KEYS: MusicStationKey[] = ['library', 'deep-cuts', 'rediscover', 'sonic-journey'];
const STATION_TRACKS = 50;
const REDISCOVER_DAYS = 180;
const POPULAR_COUNT = 5;
/** A listen shorter than this isn't recorded (skips, previews). */
const PLAY_MIN_SECONDS = 30;
const PAGE_MAX = 200;
/** SQL sort title (same rule as the web's titleSortKey): leading punctuation and "The/A/An" ignored. */
const sortTitleSql = (col: string) => {
  const t = `LTRIM(${col}, '''"([{.-_!#*~ ')`;
  return `(CASE WHEN LOWER(${t}) LIKE 'the %' THEN SUBSTR(${t}, 5) WHEN LOWER(${t}) LIKE 'an %' THEN SUBSTR(${t}, 4)`
    + ` WHEN LOWER(${t}) LIKE 'a %' THEN SUBSTR(${t}, 3) ELSE ${t} END)`;
};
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
  loudness: number | null;
  truePeak: number | null;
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
  photoPath: string | null;
}

/** Tracks that have a file to play. */
const PLAYABLE = 'EXISTS (SELECT 1 FROM media_files f WHERE f.trackId = t.id)';

const TRACK_SELECT = `
  SELECT t.id, t.title, t.duration, t.trackNumber, t.discNumber, NULLIF(t.genre, '') AS genre,
         t.albumId, a.title AS albumTitle,
         COALESCE(NULLIF(t.coverPath, ''), a.coverPath) AS coverPath,
         CASE WHEN NULLIF(t.coverPath, '') IS NOT NULL THEN t.coverColor ELSE a.coverColor END AS coverColor,
         a.artistId, ar.name AS artistName, t.loudness, t.truePeak
    FROM tracks t
    JOIN albums a ON a.id = t.albumId
    JOIN artists ar ON ar.id = a.artistId`;

/** Counts only what the user can see (`v`: see music-access.ts). */
const albumSelect = (v: IMusicVisibility) => `
  SELECT a.id, a.title, a.year, a.coverPath, a.coverColor, a.createdAt, a.artistId, ar.name AS artistName,
         (SELECT COUNT(*) FROM tracks t WHERE t.albumId = a.id AND ${v.track('t.id')}) AS trackCount
    FROM albums a
    JOIN artists ar ON ar.id = a.artistId`;

/** Artist with their most common genre (window function picks the top genre per artist). */
const artistSelect = (v: IMusicVisibility) => `
  SELECT ar.id, ar.name, g.genre,
         (SELECT e.photoPath FROM artist_external e WHERE e.artistId = ar.id) AS photoPath,
         (SELECT COUNT(*) FROM albums a WHERE a.artistId = ar.id AND ${v.album('a.id')}) AS albumCount,
         (SELECT COUNT(*) FROM tracks t JOIN albums a ON a.id = t.albumId WHERE a.artistId = ar.id AND ${v.track('t.id')}) AS trackCount
    FROM artists ar
    LEFT JOIN (
      SELECT artistId, genre FROM (
        SELECT a.artistId, t.genre, ROW_NUMBER() OVER (PARTITION BY a.artistId ORDER BY COUNT(*) DESC, t.genre) AS rn
          FROM tracks t JOIN albums a ON a.id = t.albumId
         WHERE t.genre IS NOT NULL AND t.genre <> '' AND ${v.track('t.id')}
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


/** Mobile music API: home, artists, tracks, search, genres, likes, ratings, playlists, plays, stations. */
@Injectable()
export class MusicService implements OnModuleInit {
  private readonly logger = new Logger(MusicService.name);

  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly similar: SimilarService,
    private readonly radios: RadioService,
  ) {}

  onModuleInit() {
    // Fill genres and cover colours for libraries scanned before those columns existed.
    setTimeout(() => {
      void this.backfill().catch((err) => this.logger.warn(`music backfill: ${err instanceof Error ? err.message : err}`));
    }, 5000);
  }

  // ---------- home ----------

  async home(userId: string, scope: IAccessScope = ACCESS_ALL) {
    const v = musicVisibility(scope);
    const [recentlyPlayed, recentlyAdded, topArtists, stations] = await Promise.all([
      this.recentlyPlayedAlbums(userId, 6, v),
      this.albumRows(`${albumSelect(v)} WHERE ${v.album('a.id')} ORDER BY a.createdAt DESC, a.title COLLATE NOCASE LIMIT 10`, []),
      this.topArtists(userId, 3, v),
      this.stations(userId, scope),
    ]);
    return { recentlyPlayed, recentlyAdded, topArtists, stations };
  }

  private async recentlyPlayedAlbums(userId: string, limit: number, v: IMusicVisibility) {
    return this.albumRows(`
      ${albumSelect(v)}
      JOIN (SELECT albumId, MAX(playedAt) AS lastPlayed FROM music_plays WHERE userId = ? GROUP BY albumId) p
        ON p.albumId = a.id
      WHERE ${v.album('a.id')}
      ORDER BY p.lastPlayed DESC
      LIMIT ?`, [userId, limit]);
  }

  private async topArtists(userId: string, limit: number, v: IMusicVisibility) {
    const artists = await this.topArtistRows(userId, limit, v);
    return Promise.all(artists.map(async (artist) => ({ ...artist, similarNames: await this.similarNames(artist.id, 2, v) })));
  }

  private async similarNames(artistId: string, limit: number, v: IMusicVisibility): Promise<string[]> {
    const ids = await this.similar.similarIds(artistId, limit);
    if (!ids.length) return [];
    const rows: Array<{ id: string; name: string }> = await this.db.query(
      `SELECT ar.id, ar.name FROM artists ar WHERE ar.id IN (${ids.map(() => '?').join(',')}) AND ${v.artist('ar.id')}`, ids,
    );
    return ids.map((id) => rows.find((r) => r.id === id)?.name).filter((n): n is string => !!n);
  }

  private async topArtistRows(userId: string, limit: number, v: IMusicVisibility) {
    const played = await this.artistRows(`
      ${artistSelect(v)}
      JOIN (SELECT a.artistId, COUNT(*) AS n FROM music_plays p JOIN albums a ON a.id = p.albumId
             WHERE p.userId = ? GROUP BY a.artistId) pc ON pc.artistId = ar.id
      WHERE ${NOT_REAL_ARTIST} AND ${v.artist('ar.id')}
      ORDER BY pc.n DESC
      LIMIT ?`, [userId, limit]);
    if (played.length >= limit) return played;
    const fill = await this.artistRows(`${artistSelect(v)} WHERE ${NOT_REAL_ARTIST} AND ${v.artist('ar.id')} ORDER BY trackCount DESC, ar.name COLLATE NOCASE LIMIT ?`, [limit * 2]);
    const seen = new Set(played.map((row) => row.id));
    return [...played, ...fill.filter((row) => !seen.has(row.id))].slice(0, limit);
  }

  // ---------- stations ----------

  async stations(userId: string, scope: IAccessScope = ACCESS_ALL) {
    const rediscover = await this.rediscoverCount(userId, musicVisibility(scope));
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

  async stationTracks(userId: string, keyRaw: string, scope: IAccessScope = ACCESS_ALL) {
    const v = musicVisibility(scope);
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
      tracks = await this.trackRows(`${TRACK_SELECT} WHERE ${PLAYABLE} AND ${v.track('t.id')} ORDER BY RANDOM() LIMIT ?`, [STATION_TRACKS]);
    } else if (key === 'deep-cuts') {
      // Past the opening tracks, never or barely played by this user.
      tracks = await this.trackRows(`
        ${TRACK_SELECT}
        WHERE ${PLAYABLE} AND ${v.track('t.id')} AND COALESCE(t.trackNumber, 99) > 3
          AND (SELECT COUNT(*) FROM music_plays p WHERE p.trackId = t.id AND p.userId = ?) < 2
        ORDER BY RANDOM() LIMIT ?`, [userId, STATION_TRACKS]);
    } else if (key === 'rediscover') {
      tracks = await this.trackRows(`
        ${TRACK_SELECT}
        JOIN (${this.rediscoverAlbumsSql()}) r ON r.albumId = t.albumId
        WHERE ${PLAYABLE} AND ${v.track('t.id')}
        ORDER BY RANDOM() LIMIT ?`, [userId, STATION_TRACKS]);
    }
    return { key, name: names[key], tracks };
  }

  /** Albums this user played, but not in the last six months. */
  private rediscoverAlbumsSql() {
    return `SELECT albumId FROM music_plays WHERE userId = ? GROUP BY albumId
            HAVING MAX(playedAt) < datetime('now', '-${REDISCOVER_DAYS} days')`;
  }

  private async rediscoverCount(userId: string, v: IMusicVisibility) {
    const rows = await this.db.query(`SELECT COUNT(*) AS n FROM (${this.rediscoverAlbumsSql()}) r WHERE ${v.album('r.albumId')}`, [userId]);
    return Number(rows[0]?.n) || 0;
  }

  // ---------- artists ----------

  async artists(query: Record<string, unknown>, scope: IAccessScope = ACCESS_ALL) {
    const v = musicVisibility(scope);
    const offset = intParam(query.offset, 0, 0, 1_000_000);
    const limit = intParam(query.limit, 60, 1, PAGE_MAX);
    const q = searchNeedle(query.q);
    const where = `WHERE ${v.artist('ar.id')}${q ? ` AND LOWER(ar.name) LIKE ? ESCAPE '\\'` : ''}`;
    const params = q ? [likePattern(q)] : [];
    const [items, count] = await Promise.all([
      this.artistRows(`${artistSelect(v)} ${where} ORDER BY ${sortTitleSql('ar.name')} COLLATE NOCASE, ar.name COLLATE NOCASE LIMIT ? OFFSET ?`, [...params, limit, offset]),
      this.db.query(`SELECT COUNT(*) AS n FROM artists ar ${where}`, params),
    ]);
    return { items, total: Number(count[0]?.n) || 0, offset, limit };
  }

  async artist(userId: string, id: string, scope: IAccessScope = ACCESS_ALL) {
    const v = musicVisibility(scope);
    const [artist] = await this.artistRows(`${artistSelect(v)} WHERE ar.id = ? AND ${v.artist('ar.id')}`, [id]);
    if (!artist) throw new NotFoundException('Artist not found');
    const [albums, mostPlayed] = await Promise.all([
      this.albumRows(`${albumSelect(v)} WHERE a.artistId = ? AND ${v.album('a.id')} ORDER BY a.year IS NULL, a.year DESC, a.title COLLATE NOCASE`, [id]),
      this.trackRows(`
        ${TRACK_SELECT}
        JOIN (SELECT trackId, COUNT(*) AS n FROM music_plays WHERE userId = ? GROUP BY trackId) pc ON pc.trackId = t.id
        WHERE a.artistId = ? AND ${PLAYABLE} AND ${v.track('t.id')}
        ORDER BY pc.n DESC LIMIT ?`, [userId, id, POPULAR_COUNT]),
    ]);
    let popular = mostPlayed;
    if (popular.length < POPULAR_COUNT) {
      // Before there's history: the opening tracks of each album, newest album first.
      const openers = await this.trackRows(`
        ${TRACK_SELECT}
        WHERE a.artistId = ? AND ${PLAYABLE} AND ${v.track('t.id')}
        ORDER BY COALESCE(t.trackNumber, 99), a.year IS NULL, a.year DESC
        LIMIT ?`, [id, POPULAR_COUNT * 2]);
      const seen = new Set(popular.map((row) => row.id));
      popular = [...popular, ...openers.filter((row) => !seen.has(row.id))].slice(0, POPULAR_COUNT);
    }
    const similarIds = await this.similar.similarIds(id, 10);
    const similar = similarIds.length
      ? (await this.artistRows(`${artistSelect(v)} WHERE ar.id IN (${similarIds.map(() => '?').join(',')}) AND ${v.artist('ar.id')}`, similarIds))
        .sort((a, b) => similarIds.indexOf(a.id) - similarIds.indexOf(b.id))
      : [];
    return { ...artist, albums, popular, similar };
  }

  // ---------- radios ----------

  /** The seed (track / album / artist) is checked by the controller; the queue only draws visible tracks. */
  async radio(userId: string, typeRaw: unknown, idRaw: unknown, scope: IAccessScope = ACCESS_ALL) {
    const v = musicVisibility(scope);
    const types: RadioType[] = ['track', 'album', 'artist', 'playlist', 'mix', 'mood'];
    const type = types.find((t) => t === typeRaw);
    if (!type || typeof idRaw !== 'string' || !idRaw) throw new BadRequestException('type and id are required');
    const built = await this.radios.build(userId, type, idRaw, v);
    return { name: built.name, kind: built.kind, tracks: await this.tracksByIds(built.trackIds, v) };
  }

  /** Albums by artists similar to this album's artist ("Sonically similar" on the album page). */
  async albumSimilar(albumId: string, scope: IAccessScope = ACCESS_ALL) {
    const v = musicVisibility(scope);
    const [album] = await this.db.query('SELECT artistId FROM albums WHERE id = ?', [albumId]);
    if (!album) throw new NotFoundException('Album not found');
    const ids = await this.similar.similarIds(album.artistId, 8);
    if (!ids.length) return [];
    return this.albumRows(`${albumSelect(v)} WHERE a.artistId IN (${ids.map(() => '?').join(',')}) AND ${v.album('a.id')} ORDER BY RANDOM() LIMIT 12`, ids);
  }

  /** Track rows in the given order (radio queues). */
  private async tracksByIds(ids: string[], v: IMusicVisibility = MUSIC_VISIBLE_ALL) {
    if (!ids.length) return [];
    const rows = await this.trackRows(`${TRACK_SELECT} WHERE t.id IN (${ids.map(() => '?').join(',')}) AND ${v.track('t.id')}`, ids);
    const byId = new Map(rows.map((r) => [r.id, r]));
    return ids.map((id) => byId.get(id)).filter((r): r is NonNullable<typeof r> => !!r);
  }

  // ---------- tracks ----------

  async tracks(query: Record<string, unknown>, scope: IAccessScope = ACCESS_ALL) {
    const v = musicVisibility(scope);
    const offset = intParam(query.offset, 0, 0, 1_000_000);
    const limit = intParam(query.limit, 100, 1, PAGE_MAX);
    const q = searchNeedle(query.q);
    const genre = typeof query.genre === 'string' ? query.genre.trim() : '';
    const artistId = typeof query.artistId === 'string' ? query.artistId : '';
    // sort=album: album order (oldest album first), for playing an artist's whole catalogue.
    const order = query.sort === 'album'
      ? 'a.year IS NULL, a.year, a.title COLLATE NOCASE, COALESCE(t.discNumber, 1), COALESCE(t.trackNumber, 999)'
      : 't.title COLLATE NOCASE, ar.name COLLATE NOCASE';
    const clauses = [PLAYABLE, v.track('t.id')];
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

  async search(raw: unknown, scope: IAccessScope = ACCESS_ALL) {
    const v = musicVisibility(scope);
    const q = searchNeedle(raw);
    if (!q) return { artists: [], albums: [], tracks: [] };
    const like = likePattern(q);
    const [artists, albums, tracks] = await Promise.all([
      this.artistRows(`
        ${artistSelect(v)}
        WHERE (LOWER(ar.name) LIKE ? ESCAPE '\\' OR LOWER(COALESCE(g.genre, '')) = ?) AND ${v.artist('ar.id')}
        ORDER BY (LOWER(ar.name) = ?) DESC, (LOWER(ar.name) LIKE ? ESCAPE '\\') DESC, trackCount DESC
        LIMIT 6`, [like, q, q, `${q}%`]),
      this.albumRows(`
        ${albumSelect(v)}
        WHERE (LOWER(a.title) LIKE ? ESCAPE '\\' OR LOWER(ar.name) LIKE ? ESCAPE '\\'
           OR EXISTS (SELECT 1 FROM tracks gt WHERE gt.albumId = a.id AND LOWER(gt.genre) = ?)) AND ${v.album('a.id')}
        ORDER BY (LOWER(a.title) = ?) DESC, (LOWER(a.title) LIKE ? ESCAPE '\\') DESC, a.year DESC
        LIMIT 10`, [like, like, q, q, `${q}%`]),
      this.trackRows(`
        ${TRACK_SELECT}
        WHERE ${PLAYABLE} AND ${v.track('t.id')} AND (LOWER(t.title) LIKE ? ESCAPE '\\' OR LOWER(ar.name) LIKE ? ESCAPE '\\' OR LOWER(t.genre) = ?)
        ORDER BY (LOWER(t.title) = ?) DESC, (LOWER(t.title) LIKE ? ESCAPE '\\') DESC, t.title COLLATE NOCASE
        LIMIT 8`, [like, like, q, q, `${q}%`]),
    ]);
    return { artists, albums, tracks };
  }

  async genres(scope: IAccessScope = ACCESS_ALL) {
    const v = musicVisibility(scope);
    const rows = await this.db.query(`
      SELECT t.genre AS name, COUNT(*) AS trackCount
        FROM tracks t
       WHERE t.genre IS NOT NULL AND t.genre <> '' AND ${PLAYABLE} AND ${v.track('t.id')}
       GROUP BY t.genre COLLATE NOCASE
       ORDER BY trackCount DESC
       LIMIT 12`);
    return rows.map((row: { name: string; trackCount: number }) => ({ name: row.name, trackCount: Number(row.trackCount) }));
  }

  // ---------- likes ----------

  async likedIds(userId: string, scope: IAccessScope = ACCESS_ALL) {
    const rows = await this.db.query('SELECT trackId FROM track_likes WHERE userId = ? ORDER BY createdAt DESC', [userId]);
    return { trackIds: accessFilter(scope, 'tracks', rows.map((row: { trackId: string }) => row.trackId) as string[], (id) => id) };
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

  // ---------- ratings (1–5 stars, per profile) ----------

  async ratingList(userId: string, scope: IAccessScope = ACCESS_ALL) {
    const all: Array<{ trackId: string; stars: number }> = await this.db.query(
      'SELECT trackId, stars FROM track_ratings WHERE userId = ? ORDER BY updatedAt DESC', [userId],
    );
    const rows = accessFilter(scope, 'tracks', all, (row) => row.trackId);
    return { ratings: rows.map((row) => ({ trackId: row.trackId, stars: Number(row.stars) })) };
  }

  async ratingSet(userId: string, trackId: string, stars: number) {
    const exists = await this.db.query('SELECT 1 FROM tracks WHERE id = ?', [trackId]);
    if (!exists.length) throw new NotFoundException('Track not found');
    if (!Number.isInteger(stars) || stars < 0 || stars > 5) {
      throw new BadRequestException('stars must be 0–5');
    }
    await this.db.query('DELETE FROM track_ratings WHERE userId = ? AND trackId = ?', [userId, trackId]);
    if (stars > 0) {
      await this.db.query(
        `INSERT INTO track_ratings (id, userId, trackId, stars, createdAt, updatedAt) VALUES (lower(hex(randomblob(16))), ?, ?, ?, datetime('now'), datetime('now'))`,
        [userId, trackId, stars],
      );
    }
    return { trackId, stars };
  }

  // ---------- playlists ----------

  /** Counts, durations and track ids leave out tracks the user can't see (the playlist itself stays). */
  async playlists(userId: string, scope: IAccessScope = ACCESS_ALL) {
    const v = musicVisibility(scope);
    const likedRows: Array<{ trackId: string }> = await this.db.query(
      'SELECT trackId FROM track_likes WHERE userId = ? ORDER BY createdAt DESC', [userId],
    );
    const likedIds = accessFilter(scope, 'tracks', likedRows.map((row) => row.trackId), (id) => id);
    const likedDur = likedIds.length
      ? await this.db.query(`SELECT COALESCE(SUM(t.duration), 0) AS d FROM tracks t WHERE t.id IN (${likedIds.map(() => '?').join(',')})`, likedIds)
      : [{ d: 0 }];
    const own = await this.db.query(`
      SELECT p.id, p.name, p.description,
             (SELECT COUNT(*) FROM playlist_tracks pt WHERE pt.playlistId = p.id AND ${v.track('pt.trackId')}) AS n,
             (SELECT COALESCE(SUM(t.duration), 0) FROM playlist_tracks pt JOIN tracks t ON t.id = pt.trackId
               WHERE pt.playlistId = p.id AND ${v.track('t.id')}) AS d
        FROM playlists p WHERE p.userId = ? ORDER BY p.updatedAt DESC`, [userId]);
    const ownIds = own.map((row: { id: string }) => row.id);
    const listTracks: Array<{ playlistId: string; trackId: string }> = accessFilter(scope, 'tracks', ownIds.length
      ? await this.db.query(
        `SELECT playlistId, trackId FROM playlist_tracks WHERE playlistId IN (${ownIds.map(() => '?').join(',')}) ORDER BY position`,
        ownIds,
      )
      : [], (row: { playlistId: string; trackId: string }) => row.trackId);
    const idsByList = new Map<string, string[]>();
    listTracks.forEach((row) => {
      const ids = idsByList.get(row.playlistId) || [];
      ids.push(row.trackId);
      idsByList.set(row.playlistId, ids);
    });
    return [
      {
        id: 'liked',
        kind: 'liked' as const,
        name: 'Liked tracks',
        description: 'Everything you’ve hearted',
        trackCount: likedIds.length,
        durationSeconds: Math.round(Number(likedDur[0]?.d) || 0),
        trackIds: likedIds,
      },
      ...own.map((row: { id: string; name: string; description: string | null; n: number; d: number }) => ({
        id: row.id,
        kind: 'user' as const,
        name: row.name,
        description: row.description,
        trackCount: Number(row.n) || 0,
        durationSeconds: Math.round(Number(row.d) || 0),
        trackIds: idsByList.get(row.id) || [],
      })),
    ];
  }

  async playlist(userId: string, id: string, scope: IAccessScope = ACCESS_ALL) {
    const v = musicVisibility(scope);
    const list = (await this.playlists(userId, scope)).find((row) => row.id === id);
    if (!list) throw new NotFoundException('Playlist not found');
    const tracks = id === 'liked'
      ? await this.trackRows(`${TRACK_SELECT} JOIN track_likes l ON l.trackId = t.id WHERE l.userId = ? AND ${PLAYABLE} AND ${v.track('t.id')} ORDER BY l.createdAt DESC`, [userId])
      : await this.trackRows(`${TRACK_SELECT} JOIN playlist_tracks pt ON pt.trackId = t.id WHERE pt.playlistId = ? AND ${PLAYABLE} AND ${v.track('t.id')} ORDER BY pt.position`, [id]);
    return { ...list, tracks };
  }

  async playlistCreate(userId: string, nameRaw: unknown, trackIdsRaw: unknown, scope: IAccessScope = ACCESS_ALL) {
    const name = typeof nameRaw === 'string' ? nameRaw.trim() : '';
    if (!name) throw new BadRequestException('Name is required');
    const id = randomUUID();
    await this.db.query(
      `INSERT INTO playlists (id, userId, name, description, createdAt, updatedAt)
       VALUES (?, ?, ?, NULL, datetime('now'), datetime('now'))`,
      [id, userId, name.slice(0, 80)],
    );
    await this.playlistAddTracks(userId, id, trackIdsRaw, scope);
    return this.playlist(userId, id, scope);
  }

  async playlistRename(userId: string, id: string, nameRaw: unknown, scope: IAccessScope = ACCESS_ALL) {
    this.playlistMutable(id);
    const name = typeof nameRaw === 'string' ? nameRaw.trim() : '';
    if (!name) throw new BadRequestException('Name is required');
    await this.playlistOwned(userId, id);
    await this.db.query(
      `UPDATE playlists SET name = ?, updatedAt = datetime('now') WHERE id = ? AND userId = ?`,
      [name.slice(0, 80), id, userId],
    );
    const list = (await this.playlists(userId, scope)).find((row) => row.id === id);
    if (!list) throw new NotFoundException('Playlist not found');
    return list;
  }

  async playlistDelete(userId: string, id: string) {
    this.playlistMutable(id);
    await this.playlistOwned(userId, id);
    await this.db.query('DELETE FROM playlist_tracks WHERE playlistId = ?', [id]);
    await this.db.query('DELETE FROM playlists WHERE id = ? AND userId = ?', [id, userId]);
    return { ok: true };
  }

  async playlistAddTracks(userId: string, id: string, trackIdsRaw: unknown, scope: IAccessScope = ACCESS_ALL) {
    const ids = this.trackIdsClean(trackIdsRaw);
    if (id === 'liked') {
      for (const trackId of ids) await this.likeSet(userId, trackId, true);
      const list = (await this.playlists(userId, scope)).find((row) => row.id === 'liked');
      if (!list) throw new NotFoundException('Playlist not found');
      return list;
    }
    await this.playlistOwned(userId, id);
    const existing: Array<{ trackId: string }> = await this.db.query(
      'SELECT trackId FROM playlist_tracks WHERE playlistId = ?', [id],
    );
    const have = new Set(existing.map((row) => row.trackId));
    const add = ids.filter((trackId) => !have.has(trackId));
    const maxPos = existing.length
      ? Number((await this.db.query('SELECT COALESCE(MAX(position), -1) AS n FROM playlist_tracks WHERE playlistId = ?', [id]))[0]?.n)
      : -1;
    for (let i = 0; i < add.length; i += 1) {
      await this.db.query(
        `INSERT INTO playlist_tracks (id, playlistId, trackId, position)
         VALUES (lower(hex(randomblob(16))), ?, ?, ?)`,
        [id, add[i], maxPos + 1 + i],
      );
    }
    if (add.length) await this.db.query(`UPDATE playlists SET updatedAt = datetime('now') WHERE id = ?`, [id]);
    const list = (await this.playlists(userId, scope)).find((row) => row.id === id);
    if (!list) throw new NotFoundException('Playlist not found');
    return list;
  }

  async playlistRemoveTracks(userId: string, id: string, trackIdsRaw: unknown, scope: IAccessScope = ACCESS_ALL) {
    const ids = this.trackIdsClean(trackIdsRaw);
    if (id === 'liked') {
      for (const trackId of ids) await this.likeSet(userId, trackId, false);
      const liked = (await this.playlists(userId, scope)).find((row) => row.id === 'liked');
      if (!liked) throw new NotFoundException('Playlist not found');
      return liked;
    }
    await this.playlistOwned(userId, id);
    if (ids.length) {
      await this.db.query(
        `DELETE FROM playlist_tracks WHERE playlistId = ? AND trackId IN (${ids.map(() => '?').join(',')})`,
        [id, ...ids],
      );
      const left: Array<{ trackId: string }> = await this.db.query(
        'SELECT trackId FROM playlist_tracks WHERE playlistId = ? ORDER BY position', [id],
      );
      for (let i = 0; i < left.length; i += 1) {
        await this.db.query('UPDATE playlist_tracks SET position = ? WHERE playlistId = ? AND trackId = ?', [i, id, left[i].trackId]);
      }
      await this.db.query(`UPDATE playlists SET updatedAt = datetime('now') WHERE id = ?`, [id]);
    }
    const list = (await this.playlists(userId, scope)).find((row) => row.id === id);
    if (!list) throw new NotFoundException('Playlist not found');
    return list;
  }

  /** Every playable track, for the web Tracks table. */
  async libraryTracks(scope: IAccessScope = ACCESS_ALL) {
    const v = musicVisibility(scope);
    const rows: Array<ITrackRow & { albumYear: number | null; createdAt: string | null; filePath: string | null; rootPath: string | null }> = await this.db.query(`
      SELECT t.id, t.title, t.duration, t.trackNumber, t.discNumber, NULLIF(t.genre, '') AS genre,
             t.albumId, a.title AS albumTitle, a.year AS albumYear, a.createdAt,
             COALESCE(NULLIF(t.coverPath, ''), a.coverPath) AS coverPath,
             CASE WHEN NULLIF(t.coverPath, '') IS NOT NULL THEN t.coverColor ELSE a.coverColor END AS coverColor,
             a.artistId, ar.name AS artistName, t.loudness, t.truePeak,
             f.path AS filePath, r.path AS rootPath
        FROM tracks t
        JOIN albums a ON a.id = t.albumId
        JOIN artists ar ON ar.id = a.artistId
        JOIN media_files f ON f.id = (SELECT f2.id FROM media_files f2 WHERE f2.trackId = t.id AND ${v.file('f2')} LIMIT 1)
        LEFT JOIN library_roots r ON r.id = f.libraryRootId
       WHERE ${PLAYABLE} AND ${v.track('t.id')}`);
    return rows.map((row) => ({
      ...this.trackPublic(row),
      albumYear: row.albumYear ?? null,
      createdAt: isoDate(row.createdAt),
      folder: this.trackFolder(row.filePath, row.rootPath),
    }));
  }

  /** Folder shown in the Tracks table: path under the library root, else the full parent folder. */
  private trackFolder(filePath: string | null, rootPath: string | null) {
    if (!filePath) return null;
    const dir = path.dirname(filePath);
    if (!rootPath) return dir;
    const rel = path.relative(rootPath, dir);
    if (!rel) return path.basename(rootPath) || dir;
    if (rel.startsWith('..')) return dir;
    return rel;
  }

  private playlistMutable(id: string) {
    if (id === 'liked') throw new BadRequestException('Liked tracks can’t be renamed or deleted');
  }

  private async playlistOwned(userId: string, id: string) {
    this.playlistMutable(id);
    const row = await this.db.query('SELECT id FROM playlists WHERE id = ? AND userId = ?', [id, userId]);
    if (!row.length) throw new NotFoundException('Playlist not found');
  }

  private trackIdsClean(raw: unknown) {
    if (!Array.isArray(raw)) return [] as string[];
    return raw.filter((id): id is string => typeof id === 'string' && id.trim().length > 0).slice(0, 2000);
  }

  // ---------- sync (the phone's library copy) ----------

  /**
   * The whole music catalogue for the app's on-phone library copy, as column lists (compact: no
   * repeated keys). `version` is a hash of the content; the app sends it back as If-None-Match and
   * gets 304 when nothing changed. Only playable tracks (with a file) are included.
   */
  async sync(userId: string, scope: IAccessScope = ACCESS_ALL) {
    // Only what this profile may see: the phone keeps its own copy, so nothing hidden may reach it.
    const v = musicVisibility(scope);
    const artists: Array<{ id: string; name: string; genre: string | null; photoPath: string | null }> = await this.db.query(`
      SELECT ar.id, ar.name, g.genre, g.photoPath FROM artists ar
      LEFT JOIN (${artistSelect(v)}) g ON g.id = ar.id
      WHERE EXISTS (SELECT 1 FROM albums a WHERE a.artistId = ar.id AND ${v.album('a.id')})
      ORDER BY ar.name COLLATE NOCASE`);
    const albums: IAlbumRow[] = await this.db.query(`${albumSelect(v)} WHERE ${v.album('a.id')} ORDER BY a.title COLLATE NOCASE`);
    const tracks: Array<ITrackRow & { size: number | null; path: string | null }> = await this.db.query(`
      SELECT q.*, f.size, f.path FROM (${TRACK_SELECT} WHERE ${PLAYABLE} AND ${v.track('t.id')}) q
      JOIN media_files f ON f.id = (SELECT f2.id FROM media_files f2 WHERE f2.trackId = q.id AND ${v.file('f2')} LIMIT 1)`);
    const likes: Array<{ trackId: string }> = accessFilter(scope, 'tracks', await this.db.query(
      'SELECT trackId FROM track_likes WHERE userId = ? ORDER BY createdAt DESC', [userId],
    ), (row: { trackId: string }) => row.trackId);
    const ratings: Array<{ trackId: string; stars: number }> = accessFilter(scope, 'tracks', await this.db.query(
      'SELECT trackId, stars FROM track_ratings WHERE userId = ?', [userId],
    ), (row: { trackId: string; stars: number }) => row.trackId);
    const lists: Array<{ id: string; name: string; description: string | null }> = await this.db.query(
      'SELECT id, name, description FROM playlists WHERE userId = ? ORDER BY updatedAt DESC', [userId],
    );
    const listTracks: Array<{ playlistId: string; trackId: string }> = accessFilter(scope, 'tracks', lists.length
      ? await this.db.query(`SELECT playlistId, trackId FROM playlist_tracks WHERE playlistId IN (${lists.map(() => '?').join(',')}) ORDER BY position`, lists.map((l) => l.id))
      : [], (row: { playlistId: string; trackId: string }) => row.trackId);

    const body = {
      artists: {
        fields: ['id', 'name', 'genre', 'imageUrl'],
        rows: artists.map((a) => [a.id, a.name, a.genre || null, this.imageUrl(a.photoPath)]),
      },
      albums: {
        fields: ['id', 'title', 'year', 'artistId', 'coverUrl', 'coverColor', 'createdAt'],
        rows: albums.map((a) => [a.id, a.title, a.year, a.artistId, this.imageUrl(a.coverPath), a.coverColor || null, isoDate(a.createdAt) ?? null]),
      },
      tracks: {
        fields: ['id', 'albumId', 'artistId', 'title', 'trackNumber', 'discNumber', 'duration', 'genre', 'coverUrl', 'coverColor', 'size', 'loudness', 'peak'],
        rows: tracks.map((t) => [
          t.id, t.albumId, t.artistId, t.title, t.trackNumber, t.discNumber,
          t.duration == null ? null : Math.round(t.duration * 1000) / 1000,
          t.genre || null, this.imageUrl(t.coverPath), t.coverColor || null, t.size ?? null,
          t.loudness ?? null, t.truePeak ?? null,
        ]),
      },
      likes: likes.map((l) => l.trackId),
      ratings: Object.fromEntries(ratings.map((row) => [row.trackId, Number(row.stars)])),
      playlists: lists.map((l) => ({
        id: l.id,
        name: l.name,
        description: l.description,
        trackIds: listTracks.filter((pt) => pt.playlistId === l.id).map((pt) => pt.trackId),
      })),
    };
    const json = JSON.stringify(body);
    const version = createHash('sha1').update(json).digest('hex');
    return { version, json };
  }

  /**
   * How often this profile played each track, for the app's "Most played" sort. Kept apart from
   * the catalogue sync so a listen doesn't make the phone download the whole catalogue again.
   */
  async playCounts(userId: string, scope: IAccessScope = ACCESS_ALL) {
    const rows: Array<{ trackId: string; n: number }> = accessFilter(scope, 'tracks', await this.db.query(
      'SELECT trackId, COUNT(*) AS n FROM music_plays WHERE userId = ? AND trackId IS NOT NULL GROUP BY trackId', [userId],
    ), (row: { trackId: string; n: number }) => row.trackId);
    const json = JSON.stringify({ counts: Object.fromEntries(rows.map((row) => [row.trackId, Number(row.n)])) });
    return { version: createHash('sha1').update(json).digest('hex'), json };
  }

  // ---------- plays ----------

  async playsRecord(userId: string, body: { plays?: unknown }, scope: IAccessScope = ACCESS_ALL) {
    if (!Array.isArray(body?.plays)) throw new BadRequestException('plays must be an array');
    let saved = 0;
    for (const raw of body.plays.slice(0, 500)) {
      const play = raw as { trackId?: unknown; playedAt?: unknown; playedSeconds?: unknown; completed?: unknown };
      const seconds = Number(play.playedSeconds) || 0;
      const completed = play.completed === true;
      if (typeof play.trackId !== 'string' || (!completed && seconds < PLAY_MIN_SECONDS)) continue;
      // Skipped, not refused: the engine resends a rejected batch forever.
      if (!accessSees(scope, 'tracks', play.trackId)) continue;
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
    await this.folderAlbumBackfill();
    const discs = await albumDiscsMerge(this.db);
    if (discs) this.logger.log(`music backfill: ${discs} "CD1" / "CD2" album(s) folded into their album`);
    const rejoined = await albumsSplitMerge(this.db);
    if (rejoined) this.logger.log(`music backfill: rejoined ${rejoined} album(s) split by track artist`);
    await this.genreNormalizeBackfill();
    await this.rareGenreBackfill();
    const albums: Array<{ id: string; coverPath: string | null }> = await this.db.query(
      'SELECT id, coverPath FROM albums WHERE coverColor IS NULL',
    );
    await mapPool(albums, 4, (row) => this.coverColorEnsure(row.id, row.coverPath, null));
    const tracks: Array<{ id: string; path: string }> = await this.db.query(`
      SELECT t.id, (SELECT f.path FROM media_files f WHERE f.trackId = t.id LIMIT 1) AS path
        FROM tracks t WHERE t.genre IS NULL`);
    // A file that isn't reachable (drive offline) is left NULL for the next run, not marked done.
    let offline = 0;
    await mapPool(tracks, 4, async (row) => {
      let genre = '';
      if (row.path && !fs.existsSync(row.path)) {
        offline += 1;
        return;
      }
      if (row.path) {
        try {
          const meta = await parseFile(row.path, { duration: false, skipCovers: true });
          genre = genreForTrack(meta.common.genre?.[0], row.path);
        } catch {
          genre = '';
        }
      }
      await this.db.query('UPDATE tracks SET genre = ? WHERE id = ?', [genre, row.id]);
    });
    if (tracks.length) {
      await this.genreNormalizeBackfill();
      await this.rareGenreBackfill();
    }
    // Album types (soundtrack etc.) for albums added before albums.kind existed, after genres are in.
    const kinds = await albumKindsRefresh(this.db);
    if (kinds) this.logger.log(`music backfill: ${kinds} album type(s) updated`);
    // Each track's own embedded picture (when it differs from the album cover).
    const arts: Array<{ id: string; path: string | null; albumCover: string | null }> = await this.db.query(`
      SELECT t.id, (SELECT f.path FROM media_files f WHERE f.trackId = t.id LIMIT 1) AS path, a.coverPath AS albumCover
        FROM tracks t JOIN albums a ON a.id = t.albumId WHERE t.coverPath IS NULL`);
    let ownArt = 0;
    await mapPool(arts, 3, async (row) => {
      let art: { coverPath: string; coverColor: string } | null = null;
      if (row.path && !fs.existsSync(row.path)) {
        offline += 1;
        return;
      }
      if (row.path) {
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
    if (offline) this.logger.warn(`music backfill: ${offline} track file(s) not reachable, will retry`);
  }

  /** Fold duplicate / overly-specific genre tags into the canonical names. */
  private async genreNormalizeBackfill() {
    const rows: Array<{ genre: string; n: number }> = await this.db.query(`
      SELECT genre, COUNT(*) AS n FROM tracks
       WHERE genre IS NOT NULL AND genre <> ''
       GROUP BY genre COLLATE NOCASE`);
    let tracks = 0;
    let genres = 0;
    for (const row of rows) {
      const next = genreClean(row.genre);
      if (next === row.genre) continue;
      await this.db.query('UPDATE tracks SET genre = ? WHERE genre = ? COLLATE NOCASE', [next, row.genre]);
      tracks += Number(row.n);
      genres += 1;
    }
    if (genres) {
      this.logger.log(
        `music backfill: merged ${genres} genre${genres === 1 ? '' : 's'} on ${tracks} track${tracks === 1 ? '' : 's'}`,
      );
    }
  }

  /** Clear genre tags that only appear on a couple of playable tracks. */
  private async rareGenreBackfill() {
    const rares: Array<{ genre: string }> = await this.db.query(`
      SELECT t.genre AS genre
        FROM tracks t
       WHERE t.genre IS NOT NULL AND t.genre <> '' AND ${PLAYABLE}
       GROUP BY t.genre COLLATE NOCASE
      HAVING COUNT(*) <= ${RARE_GENRE_MAX}`);
    if (!rares.length) return;
    const names = rares.map((row) => row.genre);
    const placeholders = names.map(() => '?').join(',');
    const marked: Array<{ n: number }> = await this.db.query(
      `SELECT COUNT(*) AS n FROM tracks WHERE genre IS NOT NULL AND genre <> '' AND genre COLLATE NOCASE IN (${placeholders})`,
      names,
    );
    await this.db.query(
      `UPDATE tracks SET genre = '' WHERE genre IS NOT NULL AND genre <> '' AND genre COLLATE NOCASE IN (${placeholders})`,
      names,
    );
    const n = Number(marked[0]?.n || 0);
    this.logger.log(
      `music backfill: cleared genre on ${n} track${n === 1 ? '' : 's'} (${rares.length} rare genre${rares.length === 1 ? '' : 's'})`,
    );
  }

  /** Tracks tagged Unknown Artist/Album whose folders are `Artist/Album[/Disc]`. */
  private async folderAlbumBackfill() {
    const rows: Array<{ id: string; path: string | null; rootPath: string | null }> = await this.db.query(`
      SELECT t.id, f.path, r.path AS rootPath
        FROM tracks t
        JOIN albums a ON a.id = t.albumId
        JOIN artists ar ON ar.id = a.artistId
        JOIN media_files f ON f.id = (SELECT f2.id FROM media_files f2 WHERE f2.trackId = t.id LIMIT 1)
        LEFT JOIN library_roots r ON r.id = f.libraryRootId
       WHERE ar.name = 'Unknown Artist' OR a.title = 'Unknown Album'`);
    let moved = 0;
    for (const row of rows) {
      if (!row.path) continue;
      const parsed = albumFromFolder(row.path, row.rootPath);
      if (!parsed) continue;
      const artistId = await this.artistEnsure(parsed.artistName);
      const albumId = await this.albumEnsure(artistId, parsed.albumTitle, parsed.year);
      await this.db.query('UPDATE tracks SET artistId = ?, albumId = ? WHERE id = ?', [artistId, albumId, row.id]);
      await this.db.query('UPDATE music_plays SET albumId = ? WHERE trackId = ?', [albumId, row.id]);
      moved += 1;
    }
    if (!moved) return;
    await this.db.query('DELETE FROM albums WHERE NOT EXISTS (SELECT 1 FROM tracks t WHERE t.albumId = albums.id)');
    await this.db.query(`
      DELETE FROM artists WHERE NOT EXISTS (SELECT 1 FROM albums a WHERE a.artistId = artists.id)
        AND NOT EXISTS (SELECT 1 FROM tracks t WHERE t.artistId = artists.id)`);
    this.logger.log(`music backfill: set artist/album from folders on ${moved} track${moved === 1 ? '' : 's'}`);
  }

  private async artistEnsure(name: string) {
    const existing: Array<{ id: string }> = await this.db.query(
      'SELECT id FROM artists WHERE name = ? COLLATE NOCASE LIMIT 1',
      [name],
    );
    if (existing[0]) return existing[0].id;
    const id = randomUUID();
    await this.db.query('INSERT INTO artists (id, name) VALUES (?, ?)', [id, name]);
    return id;
  }

  private async albumEnsure(artistId: string, title: string, year: number | null) {
    const existing: Array<{ id: string; year: number | null }> = await this.db.query(
      'SELECT id, year FROM albums WHERE artistId = ? AND title = ? COLLATE NOCASE LIMIT 1',
      [artistId, title],
    );
    if (existing[0]) {
      if (year && !existing[0].year) {
        await this.db.query('UPDATE albums SET year = ? WHERE id = ?', [year, existing[0].id]);
      }
      return existing[0].id;
    }
    const id = randomUUID();
    await this.db.query(
      `INSERT INTO albums (id, artistId, title, year, createdAt) VALUES (?, ?, ?, ?, datetime('now'))`,
      [id, artistId, title, year],
    );
    return id;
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
      loudness: row.loudness ?? null,
      peak: row.truePeak ?? null,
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
      imageUrl: this.imageUrl(row.photoPath),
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

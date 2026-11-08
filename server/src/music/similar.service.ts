import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { DataSource } from 'typeorm';
import { dataDirEnsure } from '../config/data-dir';

const DEEZER = 'https://api.deezer.com';
const REFRESH_DAYS = 30;
/** Deezer allows ~50 requests / 5 s; two requests per artist, so one artist every 400 ms is safe. */
const STEP_MS = 400;
const NOT_REAL = new Set(['various artists', 'unknown artist', 'various', 'va']);

/** Comparable artist name: case, accents, "the", "&"/"and" and punctuation don't matter. */
export const artistKey = (name: string) => name
  .normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .toLowerCase()
  .replace(/&/g, ' and ')
  .replace(/^the\s+/, '')
  .replace(/[^\p{L}\p{N}]+/gu, '');

/**
 * Bump when the matching rules change, so every artist is looked up again.
 * 2: exact name first, then most fans (v1 took the first fuzzy hit: Eminem → "Emine'm").
 */
const MATCH_VERSION = 2;

/** Stored photo size (square); the image route serves smaller copies with `?w=`. */
const PHOTO_PX = 600;

interface IDeezerArtist {
  id: number;
  name: string;
  picture_xl?: string;
  nb_fan?: number;
}

/**
 * Similar artists for radios, mixes and "Similar artists": Deezer's related artists (free, no key),
 * kept only when they're in this library. Looked up in the background, once a month per artist.
 */
@Injectable()
export class SimilarService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SimilarService.name);
  private timer: ReturnType<typeof setTimeout> | null = null;
  private running = false;

  constructor(@InjectDataSource() private readonly db: DataSource) {}

  onModuleInit() {
    this.timer = setTimeout(() => void this.backfill(), 30_000);
  }

  onModuleDestroy() {
    if (this.timer) clearTimeout(this.timer);
  }

  /** Library artist ids similar to this one, best first (both directions of the relation). */
  async similarIds(artistId: string, limit = 12): Promise<string[]> {
    const rows: Array<{ id: string }> = await this.db.query(`
      SELECT id FROM (
        SELECT similarArtistId AS id, rank FROM artist_similar WHERE artistId = ?
        UNION ALL
        SELECT artistId AS id, rank + 5 FROM artist_similar WHERE similarArtistId = ?
      ) GROUP BY id ORDER BY MIN(rank) LIMIT ?`, [artistId, artistId, limit]);
    return rows.map((r) => r.id);
  }

  /** Looks up every artist not checked in the last month, slowly, then again in a day. */
  async backfill() {
    if (this.running) return;
    this.running = true;
    try {
      const artists: Array<{ id: string; name: string }> = await this.db.query(`
        SELECT ar.id, ar.name FROM artists ar
        LEFT JOIN artist_external e ON e.artistId = ar.id
        WHERE e.artistId IS NULL OR e.similarFetchedAt < datetime('now', '-${REFRESH_DAYS} days')
           OR COALESCE(e.matchVersion, 0) < ${MATCH_VERSION}`);
      const library: Array<{ id: string; name: string }> = await this.db.query('SELECT id, name FROM artists');
      const byKey = new Map(library.map((a) => [artistKey(a.name), a.id]));
      let linked = 0;
      for (const artist of artists) {
        if (NOT_REAL.has(artist.name.trim().toLowerCase())) {
          await this.mark(artist.id, null);
          continue;
        }
        try {
          linked += await this.lookup(artist, byKey);
        } catch (err) {
          this.logger.warn(`Deezer ${artist.name}: ${err instanceof Error ? err.message : err}`);
          break; // network trouble: try again next round
        }
        await new Promise((r) => setTimeout(r, STEP_MS));
      }
      if (artists.length) this.logger.log(`similar artists: checked ${artists.length}, ${linked} links in the library`);
      await this.photoBackfill();
    } finally {
      this.running = false;
      this.timer = setTimeout(() => void this.backfill(), 24 * 3600_000);
    }
  }

  private async lookup(artist: { id: string; name: string }, byKey: Map<string, string>): Promise<number> {
    const search = await this.get(`/search/artist?q=${encodeURIComponent(artist.name)}&limit=10`);
    const hit = this.bestMatch(artist.name, (search.data as IDeezerArtist[] | undefined) ?? []);
    const [before] = await this.db.query('SELECT deezerId, photoFetchedAt FROM artist_external WHERE artistId = ?', [artist.id]);
    if (!hit) {
      // No match (any earlier one was wrong): no similar artists, no photo.
      await this.db.query('DELETE FROM artist_similar WHERE artistId = ?', [artist.id]);
      await this.mark(artist.id, null);
      if (before?.deezerId) {
        await this.db.query(`UPDATE artist_external SET photoPath = NULL, photoFetchedAt = datetime('now') WHERE artistId = ?`, [artist.id]);
      }
      return 0;
    }
    const related = await this.get(`/artist/${hit.id}/related?limit=50`);
    const ids: string[] = [];
    for (const r of (related.data as Array<{ name: string }> | undefined) ?? []) {
      const id = byKey.get(artistKey(r.name));
      if (id && id !== artist.id && !ids.includes(id)) ids.push(id);
    }
    await this.db.transaction(async (m) => {
      await m.query('DELETE FROM artist_similar WHERE artistId = ?', [artist.id]);
      for (const [rank, id] of ids.entries()) {
        await m.query(
          'INSERT INTO artist_similar (id, artistId, similarArtistId, rank) VALUES (lower(hex(randomblob(16))), ?, ?, ?)',
          [artist.id, id, rank],
        );
      }
    });
    await this.mark(artist.id, String(hit.id));
    // A new match (or none fetched yet) gets its photo; an unchanged match keeps the one we have.
    if (!before?.photoFetchedAt || before.deezerId !== String(hit.id)) await this.photoStore(artist.id, hit.picture_xl);
    return ids.length;
  }

  /**
   * Deezer's hits for a name, best first: an exact (case-insensitive) name, else the most-followed
   * hit whose name is the same ignoring punctuation and accents. Search order alone isn't enough:
   * "Eminem" lists "Emine'm" (920 fans) before Eminem (19 M).
   */
  private bestMatch(name: string, hits: IDeezerArtist[]): IDeezerArtist | null {
    const key = artistKey(name);
    const same = hits.filter((a) => artistKey(a.name) === key);
    const exact = name.trim().toLowerCase();
    const byFans = (list: IDeezerArtist[]) => [...list].sort((a, b) => (b.nb_fan ?? 0) - (a.nb_fan ?? 0))[0] ?? null;
    return byFans(same.filter((a) => a.name.trim().toLowerCase() === exact)) ?? byFans(same);
  }

  /** Photos for artists matched before photos existed (once each; Deezer's page has the picture). */
  private async photoBackfill() {
    const rows: Array<{ artistId: string; deezerId: string }> = await this.db.query(
      'SELECT artistId, deezerId FROM artist_external WHERE deezerId IS NOT NULL AND photoFetchedAt IS NULL',
    );
    let stored = 0;
    for (const row of rows) {
      try {
        const artist = await this.get(`/artist/${encodeURIComponent(row.deezerId)}`) as IDeezerArtist;
        if (await this.photoStore(row.artistId, artist.picture_xl)) stored += 1;
      } catch (err) {
        this.logger.warn(`Deezer photo ${row.deezerId}: ${err instanceof Error ? err.message : err}`);
        break; // network trouble: try again next round
      }
      await new Promise((r) => setTimeout(r, STEP_MS));
    }
    if (rows.length) this.logger.log(`artist photos: checked ${rows.length}, stored ${stored}`);
  }

  /**
   * Saves the photo as a 600 px square JPEG (Deezer's "no picture" placeholder counts as none) and
   * records the lookup. Throws on network trouble so it's retried later.
   */
  private async photoStore(artistId: string, url: string | undefined): Promise<boolean> {
    let relative: string | null = null;
    // Deezer's placeholder for artists without a picture has an empty hash: /images/artist//...
    if (url && !url.includes('/images/artist//')) {
      const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`photo HTTP ${res.status}`);
      const data = Buffer.from(await res.arrayBuffer());
      relative = `music-artists/${artistId}/photo.jpg`;
      const dest = path.join(dataDirEnsure(), 'images', relative);
      await fs.promises.mkdir(path.dirname(dest), { recursive: true });
      try {
        await sharp(data).resize(PHOTO_PX, PHOTO_PX, { fit: 'cover' }).jpeg({ quality: 85 }).toFile(dest);
      } catch {
        relative = null; // not an image
      }
    }
    await this.db.query(
      `UPDATE artist_external SET photoPath = ?, photoFetchedAt = datetime('now') WHERE artistId = ?`,
      [relative, artistId],
    );
    return !!relative;
  }

  /** Records a lookup (keeps the photo columns). */
  private async mark(artistId: string, deezerId: string | null) {
    await this.db.query(
      `INSERT INTO artist_external (artistId, deezerId, similarFetchedAt, matchVersion) VALUES (?, ?, datetime('now'), ?)
       ON CONFLICT(artistId) DO UPDATE SET deezerId = excluded.deezerId, similarFetchedAt = excluded.similarFetchedAt,
         matchVersion = excluded.matchVersion`,
      [artistId, deezerId, MATCH_VERSION],
    );
  }

  private async get(route: string): Promise<{ data?: unknown; error?: unknown }> {
    const res = await fetch(`${DEEZER}${route}`, { signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json() as { data?: unknown; error?: { message?: string } };
    if (json.error) throw new Error(json.error.message || 'Deezer error');
    return json;
  }
}

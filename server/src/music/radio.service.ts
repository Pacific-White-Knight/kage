import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { IMusicVisibility, MUSIC_VISIBLE_ALL } from './music-access';
import { SimilarService } from './similar.service';

export type RadioType = 'track' | 'album' | 'artist' | 'playlist' | 'mix' | 'mood';

/** Mood chips → genre keywords (matched inside the track's genre tag). */
export const MOODS: Record<string, { label: string; genres: string[] }> = {
  chill: { label: 'Chill', genres: ['ambient', 'chill', 'lounge', 'downtempo', 'trip', 'new age', 'acoustic', 'lo-fi', 'lofi', 'easy', 'bossa', 'soft'] },
  focus: { label: 'Focus', genres: ['classical', 'ambient', 'instrumental', 'post-rock', 'score', 'soundtrack', 'piano', 'minimal', 'electronica', 'new age'] },
  energetic: { label: 'Energetic', genres: ['dance', 'house', 'techno', 'trance', 'edm', 'drum', 'metal', 'rock', 'punk', 'hip-hop', 'hip hop', 'rap', 'industrial', 'electro'] },
  'late-night': { label: 'Late night', genres: ['r&b', 'rnb', 'soul', 'jazz', 'trip-hop', 'synthwave', 'lounge', 'downtempo', 'chillwave', 'slow'] },
  melancholy: { label: 'Melancholy', genres: ['alternative', 'indie', 'emo', 'singer', 'blues', 'folk', 'ballad', 'gothic', 'shoegaze', 'grunge'] },
  'feel-good': { label: 'Feel-good', genres: ['pop', 'funk', 'disco', 'soul', 'reggae', 'latin', 'motown', 'boy band', 'swing', 'dance'] },
};

const SIZE = 50;
const PLAYABLE = 'EXISTS (SELECT 1 FROM media_files f WHERE f.trackId = t.id)';

interface IPick { id: string; artistId: string }

/**
 * Rule-based radios (phase 4): the seed's artist, Deezer-related artists that are in the library,
 * and the seed's genre, mixed and spread so the same artist doesn't play twice in a row.
 * Returns track ids; MusicService turns them into IMusicTrack rows.
 */
@Injectable()
export class RadioService {
  constructor(@InjectDataSource() private readonly db: DataSource, private readonly similar: SimilarService) {}

  /** `v`: draw only tracks the listener can see (music-access.ts); the seed itself is checked by the caller. */
  async build(userId: string, type: RadioType, id: string, v: IMusicVisibility = MUSIC_VISIBLE_ALL): Promise<{ name: string; kind: string; trackIds: string[] }> {
    switch (type) {
      case 'track': {
        const [t] = await this.db.query('SELECT t.id, t.title, a.artistId, t.genre FROM tracks t JOIN albums a ON a.id = t.albumId WHERE t.id = ?', [id]);
        if (!t) throw new NotFoundException('Track not found');
        const rest = await this.artistBlend(t.artistId, [t.genre], 0.3, new Set([t.id]), v);
        return { name: `${t.title} radio`, kind: 'Track radio', trackIds: [t.id, ...rest].slice(0, SIZE) };
      }
      case 'album': {
        const [a] = await this.db.query('SELECT id, title, artistId FROM albums WHERE id = ?', [id]);
        if (!a) throw new NotFoundException('Album not found');
        const genres = await this.genresOf('a.id = ?', [id], v);
        return { name: `${a.title} radio`, kind: 'Album radio', trackIds: await this.artistBlend(a.artistId, genres, 0.3, new Set(), v) };
      }
      case 'artist': {
        const [ar] = await this.db.query('SELECT id, name FROM artists WHERE id = ?', [id]);
        if (!ar) throw new NotFoundException('Artist not found');
        const genres = await this.genresOf('a.artistId = ?', [id], v);
        return { name: `${ar.name} radio`, kind: 'Artist radio', trackIds: await this.artistBlend(id, genres, 0.35, new Set(), v) };
      }
      case 'mix': {
        const [ar] = await this.db.query('SELECT id, name FROM artists WHERE id = ?', [id]);
        if (!ar) throw new NotFoundException('Artist not found');
        const genres = await this.genresOf('a.artistId = ?', [id], v);
        return { name: `${ar.name} mix`, kind: 'Mix', trackIds: await this.artistBlend(id, genres, 0.4, new Set(), v) };
      }
      case 'playlist': {
        const name = id === 'liked' ? 'Liked tracks' : (await this.db.query('SELECT name FROM playlists WHERE id = ? AND userId = ?', [id, userId]))[0]?.name;
        if (!name) throw new NotFoundException('Playlist not found');
        const seedSql = id === 'liked'
          ? `SELECT a.artistId, COUNT(*) AS n FROM track_likes l JOIN tracks t ON t.id = l.trackId JOIN albums a ON a.id = t.albumId WHERE l.userId = ? AND ${v.track('t.id')} GROUP BY a.artistId ORDER BY n DESC LIMIT 6`
          : `SELECT a.artistId, COUNT(*) AS n FROM playlist_tracks pt JOIN tracks t ON t.id = pt.trackId JOIN albums a ON a.id = t.albumId WHERE pt.playlistId = ? AND ${v.track('t.id')} GROUP BY a.artistId ORDER BY n DESC LIMIT 6`;
        const seeds: Array<{ artistId: string }> = await this.db.query(seedSql, [id === 'liked' ? userId : id]);
        if (!seeds.length) throw new BadRequestException('This playlist is empty');
        const artistIds = new Set(seeds.map((s) => s.artistId));
        for (const s of seeds.slice(0, 3)) for (const sim of await this.similar.similarIds(s.artistId, 4)) artistIds.add(sim);
        const picks = await this.fromArtists([...artistIds], SIZE * 2, v);
        return { name: `${name} radio`, kind: 'Playlist radio', trackIds: this.spread(picks).slice(0, SIZE) };
      }
      case 'mood': {
        const mood = MOODS[id];
        if (!mood) throw new NotFoundException('Unknown mood');
        const picks = await this.fromGenres(mood.genres, SIZE * 2, false, v);
        if (!picks.length) throw new BadRequestException(`No ${mood.label.toLowerCase()} music found in your genre tags`);
        return { name: mood.label, kind: 'Mood', trackIds: this.spread(picks).slice(0, SIZE) };
      }
      default:
        throw new BadRequestException('Unknown radio type');
    }
  }

  /** Mix of the artist (share), similar artists (most of the rest) and the genre (a little). */
  private async artistBlend(artistId: string, genres: Array<string | null>, share: number, exclude: Set<string>, v: IMusicVisibility) {
    const similarIds = await this.similar.similarIds(artistId, 10);
    const own = (await this.fromArtists([artistId], SIZE, v)).filter((p) => !exclude.has(p.id));
    const sim = similarIds.length ? await this.fromArtists(similarIds, SIZE * 2, v) : [];
    const genreList = genres.filter((g): g is string => !!g);
    const byGenre = genreList.length ? await this.fromGenres(genreList, SIZE, true, v) : [];
    const ownCount = Math.round(SIZE * (sim.length ? share : 0.5));
    const simCount = sim.length ? Math.round(SIZE * 0.5) : 0;
    const chosen = new Map<string, IPick>();
    const take = (list: IPick[], n: number) => {
      for (const p of list) {
        if (n <= 0) break;
        if (!chosen.has(p.id) && !exclude.has(p.id)) {
          chosen.set(p.id, p);
          n -= 1;
        }
      }
    };
    take(own, ownCount);
    take(sim, simCount);
    take(byGenre, SIZE - chosen.size);
    take(sim, SIZE - chosen.size);
    take(own, SIZE - chosen.size);
    return this.spread([...chosen.values()]);
  }

  private async fromArtists(artistIds: string[], limit: number, v: IMusicVisibility): Promise<IPick[]> {
    if (!artistIds.length) return [];
    return this.db.query(`
      SELECT t.id, a.artistId FROM tracks t JOIN albums a ON a.id = t.albumId
       WHERE a.artistId IN (${artistIds.map(() => '?').join(',')}) AND ${PLAYABLE} AND ${v.track('t.id')}
       ORDER BY RANDOM() LIMIT ?`, [...artistIds, limit]);
  }

  private async fromGenres(genres: string[], limit: number, exact: boolean, v: IMusicVisibility): Promise<IPick[]> {
    const clauses = genres.map(() => (exact ? 'LOWER(t.genre) = ?' : "LOWER(t.genre) LIKE ? ESCAPE '\\'"));
    const params = genres.map((g) => (exact ? g.toLowerCase() : `%${g.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`));
    return this.db.query(`
      SELECT t.id, a.artistId FROM tracks t JOIN albums a ON a.id = t.albumId
       WHERE (${clauses.join(' OR ')}) AND ${PLAYABLE} AND ${v.track('t.id')}
       ORDER BY RANDOM() LIMIT ?`, [...params, limit]);
  }

  private async genresOf(where: string, params: unknown[], v: IMusicVisibility): Promise<string[]> {
    const rows: Array<{ genre: string }> = await this.db.query(`
      SELECT t.genre, COUNT(*) AS n FROM tracks t JOIN albums a ON a.id = t.albumId
       WHERE ${where} AND ${v.track('t.id')} AND t.genre IS NOT NULL AND t.genre <> '' GROUP BY t.genre ORDER BY n DESC LIMIT 2`, params);
    return rows.map((r) => r.genre);
  }

  /** Shuffle-like order where the same artist doesn't play twice in a row when avoidable. */
  private spread(picks: IPick[]): string[] {
    const pool = [...picks].sort(() => Math.random() - 0.5);
    const out: IPick[] = [];
    while (pool.length) {
      const last = out[out.length - 1]?.artistId;
      const i = pool.findIndex((p) => p.artistId !== last);
      out.push(pool.splice(i >= 0 ? i : 0, 1)[0]);
    }
    return out.map((p) => p.id);
  }
}

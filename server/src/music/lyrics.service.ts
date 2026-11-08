import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import fs from 'fs';
import { parseFile } from 'music-metadata';
import { DataSource } from 'typeorm';

/** One synced line: `t` is seconds from the start. */
export interface ILyricLine {
  t: number;
  text: string;
}

export interface ILyrics {
  /** Time-synced lines (empty when only plain lyrics exist). */
  lines: ILyricLine[];
  plain: string | null;
  instrumental: boolean;
  source: 'tags' | 'lrclib' | '';
}

const LRCLIB = 'https://lrclib.net/api/get';
const USER_AGENT = 'KageAmp/0.2 (self-hosted music server)';
/** Nothing found: ask LRCLIB again after this long (it keeps growing). */
const RETRY_EMPTY_DAYS = 14;

/** "[01:02.34] text" (several stamps per line allowed) → sorted lines. */
export const lrcParse = (lrc: string): ILyricLine[] => {
  const lines: ILyricLine[] = [];
  for (const raw of lrc.split(/\r?\n/)) {
    const stamps = [...raw.matchAll(/\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g)];
    if (!stamps.length) continue;
    const text = raw.replace(/\[[^\]]*\]/g, '').trim();
    for (const s of stamps) {
      const t = Number(s[1]) * 60 + Number(s[2].replace(':', '.'));
      if (Number.isFinite(t)) lines.push({ t, text: text || '♪' });
    }
  }
  return lines.sort((a, b) => a.t - b.t);
};

const looksLikeLrc = (text: string) => /\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\]/.test(text);

/** Lyrics from the file's tags, then LRCLIB; cached per track in track_lyrics. */
@Injectable()
export class LyricsService {
  private readonly logger = new Logger(LyricsService.name);
  private readonly inflight = new Map<string, Promise<ILyrics>>();

  constructor(@InjectDataSource() private readonly db: DataSource) {}

  async lyrics(trackId: string): Promise<ILyrics> {
    const pending = this.inflight.get(trackId);
    if (pending) return pending;
    const job = this.load(trackId).finally(() => this.inflight.delete(trackId));
    this.inflight.set(trackId, job);
    return job;
  }

  private async load(trackId: string): Promise<ILyrics> {
    const cached: Array<{ synced: string | null; plain: string | null; instrumental: number; source: string; fetchedAt: string }> =
      await this.db.query('SELECT synced, plain, instrumental, source, fetchedAt FROM track_lyrics WHERE trackId = ?', [trackId]);
    const row = cached[0];
    const stale = row && !row.source && Date.now() - new Date(`${row.fetchedAt.replace(' ', 'T')}Z`).getTime() > RETRY_EMPTY_DAYS * 86_400_000;
    if (row && !stale) return this.shape(row.synced, row.plain, !!row.instrumental, row.source);

    const tracks: Array<{ title: string; duration: number | null; album: string; artist: string; path: string | null }> = await this.db.query(`
      SELECT t.title, t.duration, a.title AS album, ar.name AS artist,
             (SELECT f.path FROM media_files f WHERE f.trackId = t.id LIMIT 1) AS path
        FROM tracks t JOIN albums a ON a.id = t.albumId JOIN artists ar ON ar.id = a.artistId
       WHERE t.id = ?`, [trackId]);
    const track = tracks[0];
    if (!track) throw new NotFoundException('Track not found');

    let synced: string | null = null;
    let plain: string | null = null;
    let instrumental = false;
    let source: ILyrics['source'] = '';

    // 1. Lyrics embedded in the file.
    if (track.path && fs.existsSync(track.path)) {
      try {
        const meta = await parseFile(track.path, { duration: false, skipCovers: true });
        const text = (meta.common.lyrics ?? []).map((l) => (typeof l === 'string' ? l : String((l as { text?: string }).text ?? ''))).join('\n').trim();
        if (text) {
          source = 'tags';
          if (looksLikeLrc(text)) synced = text;
          else plain = text;
        }
      } catch {
        /* unreadable tags: try LRCLIB */
      }
    }

    // 2. LRCLIB (free, no key). Prefer it when the tags only had plain text and it has synced lines.
    if (!synced) {
      const found = await this.lrclib(track.artist, track.title, track.album, track.duration).catch((err) => {
        this.logger.warn(`LRCLIB ${track.artist} – ${track.title}: ${err instanceof Error ? err.message : err}`);
        return null;
      });
      if (found) {
        if (found.syncedLyrics) {
          synced = found.syncedLyrics;
          plain = plain ?? found.plainLyrics ?? null;
          source = 'lrclib';
        } else if (!plain && found.plainLyrics) {
          plain = found.plainLyrics;
          source = 'lrclib';
        }
        instrumental = !!found.instrumental;
      }
    }

    await this.db.query(
      `INSERT OR REPLACE INTO track_lyrics (trackId, synced, plain, instrumental, source, fetchedAt)
       VALUES (?, ?, ?, ?, ?, datetime('now'))`,
      [trackId, synced, plain, instrumental ? 1 : 0, source],
    );
    return this.shape(synced, plain, instrumental, source);
  }

  private async lrclib(artist: string, title: string, album: string, duration: number | null) {
    const query = (withAlbum: boolean) => {
      const params = new URLSearchParams({ artist_name: artist, track_name: title });
      if (withAlbum) params.set('album_name', album);
      if (duration) params.set('duration', String(Math.round(duration)));
      return `${LRCLIB}?${params}`;
    };
    for (const url of [query(true), query(false)]) {
      const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(10_000) });
      if (res.status === 404) continue;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json() as { syncedLyrics?: string | null; plainLyrics?: string | null; instrumental?: boolean };
    }
    return null;
  }

  private shape(synced: string | null, plain: string | null, instrumental: boolean, source: string): ILyrics {
    return {
      lines: synced ? lrcParse(synced) : [],
      plain: plain || (synced ? lrcParse(synced).map((l) => l.text).join('\n') : null),
      instrumental,
      source: (source === 'tags' || source === 'lrclib') ? source : '',
    };
  }
}

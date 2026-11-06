import { Injectable, Logger } from '@nestjs/common';
import fs from 'fs';
import path from 'path';
import { dataDirEnsure } from '../config/data-dir';

const MB = 'https://musicbrainz.org/ws/2';
const COVER = 'https://coverartarchive.org';
const USER_AGENT = 'MediaNinja/0.1 (https://github.com/media-ninja)';

export interface IMbReleaseHit {
  id: string;
  title: string;
  artist: string;
  year: number | null;
}

@Injectable()
export class MusicBrainzService {
  private readonly logger = new Logger(MusicBrainzService.name);
  private lastRequestAt = 0;

  async searchRelease(artist: string, album: string): Promise<IMbReleaseHit[]> {
    const query = `artist:"${this.escape(artist)}" AND release:"${this.escape(album)}"`;
    const data = await this.get<any>(`/release/?query=${encodeURIComponent(query)}&limit=8&fmt=json`);
    return (data.releases || []).map((row: any) => this.releaseHit(row, artist));
  }

  async releaseGet(releaseId: string): Promise<IMbReleaseHit | null> {
    try {
      const row = await this.get<any>(`/release/${encodeURIComponent(releaseId)}?fmt=json&inc=artist-credits`);
      return this.releaseHit(row, '');
    } catch {
      return null;
    }
  }

  async coverList(releaseId: string): Promise<Array<{ path: string; url: string; width: number; height: number; language: string | null }>> {
    await this.throttle();
    const res = await fetch(`${COVER}/release/${releaseId}`, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    });
    if (!res.ok) return [];
    const data = await res.json() as { images?: Array<any> };
    return (data.images || []).map((row) => ({
      path: row.image || row.id,
      url: row.thumbnails?.['250'] || row.thumbnails?.small || row.image,
      width: row.thumbnails ? 250 : 0,
      height: 0,
      language: null,
    }));
  }

  async coverDownload(releaseId: string, destRelative: string): Promise<string | null> {
    await this.throttle();
    const dest = path.join(dataDirEnsure(), 'images', destRelative);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    try {
      const res = await fetch(`${COVER}/release/${releaseId}/front-500`, {
        headers: { 'User-Agent': USER_AGENT },
        redirect: 'follow',
      });
      if (!res.ok) return null;
      const buffer = Buffer.from(await res.arrayBuffer());
      fs.writeFileSync(dest, buffer);
      return destRelative;
    } catch (err) {
      this.logger.warn(`Cover Art Archive failed for ${releaseId}: ${String(err)}`);
      return null;
    }
  }

  private releaseHit(row: any, fallbackArtist: string): IMbReleaseHit {
    return {
      id: row.id,
      title: row.title,
      artist: row['artist-credit']?.[0]?.name || fallbackArtist,
      year: row.date ? Number(String(row.date).slice(0, 4)) : null,
    };
  }

  private escape(value: string): string {
    return value.replace(/"/g, '\\"');
  }

  private async get<T>(pathname: string): Promise<T> {
    await this.throttle();
    const res = await fetch(`${MB}${pathname}`, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } });
    if (!res.ok) throw new Error(`MusicBrainz ${res.status}`);
    return res.json() as Promise<T>;
  }

  private async throttle() {
    const wait = 1100 - (Date.now() - this.lastRequestAt);
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    this.lastRequestAt = Date.now();
  }
}

import { Injectable, Logger } from '@nestjs/common';
import fs from 'fs';
import path from 'path';
import { dataDirEnsure } from '../config/data-dir';

const MB = 'https://musicbrainz.org/ws/2';
const COVER = 'https://coverartarchive.org';
const USER_AGENT = 'Kage/0.1 (https://github.com/Pacific-White-Knight/kage)';

export interface IMbReleaseHit {
  id: string;
  title: string;
  artist: string;
  year: number | null;
  releaseGroupId: string | null;
  /** Release group lists "Soundtrack" as a secondary type; undefined when MusicBrainz didn't say. */
  soundtrack?: boolean;
}

@Injectable()
export class MusicBrainzService {
  private readonly logger = new Logger(MusicBrainzService.name);
  private lastRequestAt = 0;
  private throttleQueue: Promise<void> = Promise.resolve();

  async searchRelease(artist: string, album: string): Promise<IMbReleaseHit[]> {
    const query = `artist:"${this.escape(artist)}" AND release:"${this.escape(album)}"`;
    const data = await this.get<any>(`/release/?query=${encodeURIComponent(query)}&limit=8&fmt=json`);
    return (data.releases || []).map((row: any) => this.releaseHit(row, artist));
  }

  async releaseGet(releaseId: string): Promise<IMbReleaseHit | null> {
    try {
      const row = await this.get<any>(`/release/${encodeURIComponent(releaseId)}?fmt=json&inc=artist-credits+release-groups`);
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

  async coverDownload(
    mbid: string,
    destRelative: string,
    kind: 'release' | 'release-group' = 'release',
  ): Promise<string | null> {
    const dest = path.join(dataDirEnsure(), 'images', destRelative);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    const maxTries = 4;
    for (let attempt = 0; attempt < maxTries; attempt += 1) {
      await this.throttle();
      try {
        const res = await fetch(`${COVER}/${kind}/${mbid}/front-500`, {
          headers: { 'User-Agent': USER_AGENT },
          redirect: 'follow',
        });
        if (res.ok) {
          const buffer = Buffer.from(await res.arrayBuffer());
          fs.writeFileSync(dest, buffer);
          return destRelative;
        }
        if (res.status === 404) return null;
        const lastError = `Cover Art Archive ${res.status}`;
        if (res.status !== 503 && res.status !== 429 && res.status !== 500) {
          this.logger.warn(`Cover Art Archive failed for ${mbid}: ${lastError}`);
          return null;
        }
        if (attempt < maxTries - 1) {
          this.logger.warn(`${lastError}, retry ${attempt + 1}/${maxTries - 1}`);
          await new Promise((resolve) => setTimeout(resolve, 1000 * (2 ** attempt)));
        }
      } catch (err) {
        this.logger.warn(`Cover Art Archive failed for ${mbid}: ${String(err)}`);
        if (attempt < maxTries - 1) await new Promise((resolve) => setTimeout(resolve, 1000 * (2 ** attempt)));
      }
    }
    return null;
  }

  async coverDownloadBest(hits: IMbReleaseHit[], destRelative: string): Promise<{ path: string; releaseId: string } | null> {
    const seen = new Set<string>();
    for (const hit of hits) {
      if (!hit.id || seen.has(`release:${hit.id}`)) continue;
      seen.add(`release:${hit.id}`);
      const fromRelease = await this.coverDownload(hit.id, destRelative, 'release');
      if (fromRelease) return { path: fromRelease, releaseId: hit.id };
      if (hit.releaseGroupId && !seen.has(`group:${hit.releaseGroupId}`)) {
        seen.add(`group:${hit.releaseGroupId}`);
        const fromGroup = await this.coverDownload(hit.releaseGroupId, destRelative, 'release-group');
        if (fromGroup) return { path: fromGroup, releaseId: hit.id };
      }
    }
    return null;
  }

  private releaseHit(row: any, fallbackArtist: string): IMbReleaseHit {
    const group = row['release-group'];
    const secondary: unknown[] = Array.isArray(group?.['secondary-types']) ? group['secondary-types'] : [];
    return {
      soundtrack: group ? secondary.includes('Soundtrack') : undefined,
      id: row.id,
      title: row.title,
      artist: row['artist-credit']?.[0]?.name || fallbackArtist,
      year: row.date ? Number(String(row.date).slice(0, 4)) : null,
      releaseGroupId: row['release-group']?.id || null,
    };
  }

  private escape(value: string): string {
    return value.replace(/"/g, '\\"');
  }

  private async get<T>(pathname: string): Promise<T> {
    const maxTries = 4;
    let lastError = 'MusicBrainz request failed';
    for (let attempt = 0; attempt < maxTries; attempt += 1) {
      await this.throttle();
      const res = await fetch(`${MB}${pathname}`, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } });
      if (res.ok) return res.json() as Promise<T>;
      lastError = `MusicBrainz ${res.status}`;
      if (res.status !== 503 && res.status !== 429) throw new Error(lastError);
      if (attempt < maxTries - 1) {
        const wait = 1000 * (2 ** attempt);
        this.logger.warn(`${lastError}, retry ${attempt + 1}/${maxTries - 1} in ${wait}ms`);
        await new Promise((resolve) => setTimeout(resolve, wait));
      }
    }
    throw new Error(lastError);
  }

  /**
   * MusicBrainz and the Cover Art Archive allow about one request a second; more get 503s.
   * Callers queue up here one after another: two lookups running at once used to read the same
   * lastRequestAt, sleep the same time and fire together.
   */
  private throttle(): Promise<void> {
    const turn = this.throttleQueue.then(async () => {
      const wait = 1100 - (Date.now() - this.lastRequestAt);
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      this.lastRequestAt = Date.now();
    });
    this.throttleQueue = turn.catch(() => undefined);
    return turn;
  }
}

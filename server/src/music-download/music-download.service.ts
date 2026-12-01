import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { In, Repository } from 'typeorm';
import { promisify } from 'util';
import { ActivityLogService } from '../activity/activity-log.service';
import { LibraryRoot, MusicDownload } from '../entities';
import type { MusicDownloadTarget } from '../entities/music-download.entity';
import { FfmpegService } from '../ffmpeg/ffmpeg.service';
import { soundtrackCoreTitle } from '../music/soundtrack-link';
import { LibraryJobService } from '../scan/library-job.service';
import { ScanService } from '../scan/scan.service';
import {
  YouTubeDownloaderError, YouTubeFailureKind, ageRestricted, youtubeAudio, youtubeDownloaderHealthy, youtubePlaylist, youtubeSearch,
} from './youtube-downloader.client';
import { IYouTubePick, youtubeRank, youtubeTrackTitle } from './youtube-match';

const run = promisify(execFile);
const DEEZER = 'https://api.deezer.com';
/** Gap between tracks: gentle on YouTube. */
const STEP_MS = 2500;
const SCAN_DELAY_MS = 5000;
/** While the downloader is down: how often to check whether it's back. */
const HEALTH_RETRY_MS = 30_000;

/** Why the whole queue stopped: the downloader (see YouTubeFailureKind) or the library drive. */
export interface IMusicDownloadPause {
  kind: Exclude<YouTubeFailureKind, 'track'> | 'storage';
  message: string;
  /** ISO time it stopped. */
  since: string;
  /** Resumes by itself when the cause clears (downloader back up). */
  autoResume: boolean;
}

/** A file system error that's about the library drive, not this one track. */
const storageProblem = (err: unknown) => {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  return code === 'ENOSPC' || code === 'EACCES' || code === 'EPERM' || code === 'EROFS' || code === 'ENOTCONN' || code === 'EIO'
    || (code === 'ENOENT' && /mkdir|copyfile/i.test(String((err as NodeJS.ErrnoException).syscall)));
};

interface IDeezerAlbum {
  id: number;
  title: string;
  release_date?: string;
  cover_xl?: string;
  cover_big?: string;
  artist?: { name?: string };
  error?: unknown;
}

interface IDeezerTrack {
  id: number;
  title: string;
  duration?: number;
  track_position?: number;
  disk_number?: number;
  artist?: { name?: string };
  album?: { id?: number };
}

/** A file or folder name Windows accepts: "Dune: Part Two" → "Dune - Part Two". */
const nameSafe = (value: string, fallback: string) => {
  const cleaned = value
    .replace(/\s*:\s*/g, ' - ')
    .replace(/[<>"/\\|?*\u0000-\u001f]/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/, '')
    .trim();
  return (cleaned || fallback).slice(0, 120);
};

const pad2 = (n: number) => String(n).padStart(2, '0');

export interface IMusicDownloadItem {
  id: string;
  status: MusicDownload['status'];
  title: string;
  artist: string;
  trackNumber: number;
  discNumber: number;
  duration: number;
  youtubeId: string | null;
  youtubeTitle: string | null;
  error: string | null;
}

export interface IMusicDownloadGroup {
  groupId: string;
  title: string;
  artist: string;
  coverUrl: string | null;
  target: MusicDownloadTarget;
  folder: string;
  total: number;
  done: number;
  failed: number;
  /** Still to do (queued or in progress). */
  pending: number;
  /** Fetching right now. */
  active: boolean;
  createdAt: string;
  items: IMusicDownloadItem[];
}

/**
 * Music from YouTube, one track at a time: Deezer gives the album's tracks (names, numbers,
 * lengths, cover); each track is searched on YouTube through the youtube-downloader service,
 * the upload of the same length is downloaded as audio, tagged with ffmpeg and filed in a music
 * library, which is rescanned when the album is done. A bot check / rate limit pauses the queue.
 */
@Injectable()
export class MusicDownloadService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MusicDownloadService.name);
  private running = false;
  private stopped = false;
  /** Why the queue is paused; null = running. */
  private paused: IMusicDownloadPause | null = null;
  private healthTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly coverCache = new Map<string, string | null>();
  private readonly scanTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(
    @InjectRepository(MusicDownload) private readonly rows: Repository<MusicDownload>,
    @InjectRepository(LibraryRoot) private readonly roots: Repository<LibraryRoot>,
    private readonly ffmpeg: FfmpegService,
    private readonly scan: ScanService,
    private readonly jobs: LibraryJobService,
    private readonly activity: ActivityLogService,
  ) {}

  async onModuleInit() {
    // Interrupted by a restart: back in the queue.
    await this.rows.update({ status: In(['searching', 'downloading']) }, { status: 'queued' });
    this.kick();
  }

  onModuleDestroy() {
    this.stopped = true;
    this.scanTimers.forEach((timer) => clearTimeout(timer));
    if (this.healthTimer) clearTimeout(this.healthTimer);
  }

  /** Queue a Deezer album (tracks already done or queued for it are left alone). */
  async albumQueue(deezerAlbumId: number, target: MusicDownloadTarget) {
    if (!Number.isInteger(deezerAlbumId) || deezerAlbumId <= 0) throw new BadRequestException('Bad album id');
    const album = await this.deezer<IDeezerAlbum>(`/album/${deezerAlbumId}`);
    if (album.error || !album.title) throw new NotFoundException('Album not found on Deezer');
    const tracksData = await this.deezer<{ data?: IDeezerTrack[] }>(`/album/${deezerAlbumId}/tracks?limit=300`);
    const tracks = (tracksData.data || []).filter((track) => track?.id && track.title);
    if (!tracks.length) throw new NotFoundException('Album has no tracks on Deezer');

    const groupId = `dz-album:${deezerAlbumId}`;
    const existing = await this.rows.find({ where: { groupId } });
    const year = Number(String(album.release_date || '').slice(0, 4)) || null;
    const albumArtist = album.artist?.name || tracks[0].artist?.name || 'Unknown Artist';
    const folder = existing[0]?.folder || await this.folderFor(target, album.title, albumArtist, year);
    const discCount = Math.max(1, ...tracks.map((track) => track.disk_number || 1));
    const have = new Set(existing.map((row) => row.deezerTrackId));
    const fresh = tracks.filter((track) => !have.has(track.id)).map((track) => {
      const disc = track.disk_number || 1;
      const number = track.track_position || tracks.indexOf(track) + 1;
      return this.rows.create({
        groupId,
        groupTitle: album.title,
        status: 'queued',
        target,
        deezerAlbumId,
        deezerTrackId: track.id,
        title: track.title,
        artist: track.artist?.name || albumArtist,
        album: album.title,
        albumArtist,
        trackNumber: number,
        trackCount: tracks.filter((row) => (row.disk_number || 1) === disc).length,
        discNumber: disc,
        discCount,
        year,
        duration: track.duration || 0,
        coverUrl: album.cover_xl || album.cover_big || null,
        folder,
        fileName: `${discCount > 1 ? `${disc}-` : ''}${pad2(number)} - ${nameSafe(track.title, 'Track')}.m4a`,
      });
    });
    if (fresh.length) await this.rows.save(fresh);
    // Asking again retries what failed.
    await this.rows.update({ groupId, status: 'failed' }, { status: 'queued', error: null });
    this.activity.push('info', 'music-download', `Queued "${album.title}" (${tracks.length} tracks) → ${folder}`);
    this.kick();
    return this.group(groupId);
  }

  /**
   * Queue a YouTube playlist as an album (the soundtrack card's pick when Deezer has none): its
   * videos are known, so nothing is searched. Soundtracks are named after the film, so they link
   * back to it: "<Film> (<Year>)/NN - Title.m4a", album "<Film> (Original Motion Picture Soundtrack)".
   */
  async playlistQueue(input: { playlistId: string; filmTitle: string; year: number | null; artist: string; coverUrl: string | null; target: MusicDownloadTarget }) {
    if (!/^[A-Za-z0-9_-]{10,64}$/.test(input.playlistId)) throw new BadRequestException('Bad playlist id');
    const filmTitle = String(input.filmTitle || '').trim().slice(0, 200);
    if (!filmTitle) throw new BadRequestException('Film title missing');
    const playlist = await youtubePlaylist(input.playlistId);
    const entries = playlist.entries.filter((entry) => entry.videoId && entry.title);
    if (!entries.length) throw new NotFoundException('That playlist is empty or private');

    const groupId = `yt-playlist:${input.playlistId}`;
    const existing = await this.rows.find({ where: { groupId } });
    const artist = String(input.artist || '').trim().slice(0, 200) || playlist.channel || 'Unknown Artist';
    const album = input.target === 'soundtrack' ? `${filmTitle} (Original Motion Picture Soundtrack)` : (playlist.title || filmTitle);
    const folder = existing[0]?.folder || await this.folderFor(input.target, filmTitle, artist, input.year, { plain: true });
    const have = new Set(existing.map((row) => row.youtubeId));
    const fresh = entries.filter((entry) => !have.has(entry.videoId)).map((entry) => {
      const number = entries.indexOf(entry) + 1;
      const title = youtubeTrackTitle(entry.title, filmTitle, [artist]);
      return this.rows.create({
        groupId,
        groupTitle: album,
        status: 'queued',
        target: input.target,
        deezerAlbumId: null,
        deezerTrackId: null,
        title,
        artist,
        album,
        albumArtist: artist,
        trackNumber: number,
        trackCount: entries.length,
        discNumber: 1,
        discCount: 1,
        year: input.year,
        duration: entry.duration || 0,
        coverUrl: input.coverUrl || playlist.thumbnail || null,
        folder,
        fileName: `${pad2(number)} - ${nameSafe(title, 'Track')}.m4a`,
        youtubeId: entry.videoId,
        youtubeTitle: entry.title,
      });
    });
    if (fresh.length) await this.rows.save(fresh);
    await this.rows.update({ groupId, status: 'failed' }, { status: 'queued', error: null });
    this.activity.push('info', 'music-download', `Queued "${album}" from YouTube (${entries.length} tracks) → ${folder}`);
    this.kick();
    return this.group(groupId);
  }

  async list() {
    const rows = await this.rows.find({ order: { createdAt: 'DESC', discNumber: 'ASC', trackNumber: 'ASC' } });
    const groups = new Map<string, MusicDownload[]>();
    for (const row of rows) groups.set(row.groupId, [...(groups.get(row.groupId) || []), row]);
    return {
      paused: this.paused,
      groups: [...groups.values()].map((items) => this.groupShape(items)),
    };
  }

  async group(groupId: string): Promise<IMusicDownloadGroup | null> {
    const items = await this.rows.find({ where: { groupId }, order: { discNumber: 'ASC', trackNumber: 'ASC' } });
    return items.length ? this.groupShape(items) : null;
  }

  pausedGet() {
    return this.paused;
  }

  async retry(groupId: string) {
    await this.rows.update({ groupId, status: 'failed' }, { status: 'queued', error: null });
    this.kick();
    return this.group(groupId);
  }

  /** Forget a request: what's still waiting is dropped; downloaded files stay in the library. */
  async remove(groupId: string) {
    await this.rows.delete({ groupId, status: In(['queued', 'failed', 'done']) });
  }

  resume() {
    this.paused = null;
    if (this.healthTimer) clearTimeout(this.healthTimer);
    this.healthTimer = null;
    this.kick();
  }

  /** Stop the queue (tracks stay queued) and say why, in the log and on the Downloads page. */
  private pause(kind: IMusicDownloadPause['kind'], message: string) {
    const autoResume = kind === 'unreachable';
    if (this.paused?.kind !== kind) this.activity.push('warn', 'music-download', `Paused: ${message}`);
    this.paused = { kind, message, since: this.paused?.kind === kind ? this.paused.since : new Date().toISOString(), autoResume };
    if (autoResume) this.healthWatch();
  }

  /** Downloader down: check every 30 s and carry on when it answers. */
  private healthWatch() {
    if (this.healthTimer || this.stopped) return;
    this.healthTimer = setTimeout(() => {
      this.healthTimer = null;
      void youtubeDownloaderHealthy().then((ok) => {
        if (this.paused?.kind !== 'unreachable') return;
        if (ok) {
          this.activity.push('info', 'music-download', 'YouTube downloader is back: resuming');
          this.resume();
        } else {
          this.healthWatch();
        }
      });
    }, HEALTH_RETRY_MS);
  }

  private groupShape(items: MusicDownload[]): IMusicDownloadGroup {
    const first = items[0];
    const count = (status: MusicDownload['status']) => items.filter((row) => row.status === status).length;
    const sorted = [...items].sort((a, b) => a.discNumber - b.discNumber || a.trackNumber - b.trackNumber);
    return {
      groupId: first.groupId,
      title: first.groupTitle,
      artist: first.albumArtist,
      coverUrl: first.coverUrl,
      target: first.target,
      folder: first.folder,
      total: items.length,
      done: count('done'),
      failed: count('failed'),
      pending: count('queued') + count('searching') + count('downloading'),
      active: items.some((row) => row.status === 'searching' || row.status === 'downloading'),
      createdAt: new Date(first.createdAt).toISOString(),
      items: sorted.map((row) => ({
        id: row.id,
        status: row.status,
        title: row.title,
        artist: row.artist,
        trackNumber: row.trackNumber,
        discNumber: row.discNumber,
        duration: row.duration,
        youtubeId: row.youtubeId,
        youtubeTitle: row.youtubeTitle,
        error: row.error,
      })),
    };
  }

  /** "<soundtracks>/Dune - Part Two (2024)" or "<music>/Hans Zimmer/Dune - Part Two". */
  private async folderFor(target: MusicDownloadTarget, albumTitle: string, artist: string, year: number | null, opts: { plain?: boolean } = {}) {
    const roots = (await this.roots.find({ where: { kind: 'music' as LibraryRoot['kind'] } }))
      .sort((a, b) => a.path.length - b.path.length);
    if (!roots.length) throw new BadRequestException('No music library to save into: add one in Settings > Libraries');
    if (target === 'soundtrack') {
      const root = roots.find((row) => /movie sound\s?tracks?|film sound\s?tracks?/i.test(row.path))
        || roots.find((row) => /sound\s?tracks?/i.test(row.path)) || roots[0];
      const film = opts.plain ? albumTitle : (soundtrackCoreTitle(albumTitle) || albumTitle);
      const name = nameSafe(`${film}${year ? ` (${year})` : ''}`, 'Soundtrack');
      let folder = path.join(root.path, name);
      // Another album of the same film already there (score vs songs): its own folder.
      if (fs.existsSync(folder) && fs.readdirSync(folder).length) folder = path.join(root.path, nameSafe(`${name} - ${artist}`, name));
      return folder;
    }
    const root = roots.find((row) => /[\\/]music$/i.test(row.path)) || roots[0];
    return path.join(root.path, nameSafe(artist, 'Unknown Artist'), nameSafe(albumTitle, 'Unknown Album'));
  }

  private kick() {
    if (this.running || this.paused || this.stopped) return;
    this.running = true;
    void this.loop()
      .catch((err) => {
        // Never let the worker take the server down (database busy etc.): log it and try later.
        this.logger.error(`Music download queue stopped: ${err instanceof Error ? err.stack || err.message : err}`);
        this.activity.push('error', 'music-download', `Queue error: ${err instanceof Error ? err.message : err}`);
        setTimeout(() => this.kick(), HEALTH_RETRY_MS);
      })
      .finally(() => { this.running = false; });
  }

  private async loop() {
    while (!this.stopped && !this.paused) {
      const row = await this.rows.findOne({ where: { status: 'queued' }, order: { createdAt: 'ASC', discNumber: 'ASC', trackNumber: 'ASC' } });
      if (!row) return;
      await this.process(row);
      await new Promise((resolve) => setTimeout(resolve, STEP_MS));
    }
  }

  private async process(row: MusicDownload) {
    const save = (change: Partial<MusicDownload>) => this.rows.update({ id: row.id }, { ...change, updatedAt: new Date() });
    const dest = path.join(row.folder, row.fileName);
    try {
      if (fs.existsSync(dest)) {
        await save({ status: 'done', filePath: dest, error: null });
        this.scanSoon(row);
        return;
      }
      const want = { title: row.title, artist: row.artist, albumArtist: row.albumArtist, duration: row.duration };
      /** Uploads of this track found by searching (same title words and length), best first. */
      const searchRanked = async (): Promise<IYouTubePick[]> => {
        let ranked = youtubeRank(await youtubeSearch(`${row.artist} - ${row.title}`), want);
        if (!ranked.length && row.albumArtist !== row.artist) ranked = youtubeRank(await youtubeSearch(`${row.albumArtist} ${row.title}`), want);
        if (!ranked.length) ranked = youtubeRank(await youtubeSearch(`${row.title} ${row.artist} topic`), want);
        return ranked;
      };
      const asCandidate = (pick: IYouTubePick) => ({ videoId: pick.result.videoId, title: pick.result.title });

      // A playlist's track: its video is known. Otherwise search; the next-best upload is tried
      // when one is age-restricted (only a signed-in account could download it).
      const fromPlaylist = row.groupId.startsWith('yt-playlist:') && Boolean(row.youtubeId);
      let candidates: Array<{ videoId: string; title: string | null }>;
      if (fromPlaylist) {
        candidates = [{ videoId: row.youtubeId as string, title: row.youtubeTitle }];
      } else {
        await save({ status: 'searching', attempts: row.attempts + 1 });
        candidates = (await searchRanked()).slice(0, 3).map(asCandidate);
        if (!candidates.length) {
          await save({ status: 'failed', error: 'No matching upload on YouTube (same title and length)' });
          this.scanSoon(row);
          return;
        }
      }
      let searched = !fromPlaylist;
      let audio: Awaited<ReturnType<typeof youtubeAudio>> | null = null;
      let videoId = '';
      for (let i = 0; i < candidates.length && !audio; i += 1) {
        const candidate = candidates[i];
        await save({
          status: 'downloading',
          youtubeId: candidate.videoId,
          youtubeTitle: candidate.title,
          ...(i === 0 && fromPlaylist ? { attempts: row.attempts + 1 } : null),
        });
        try {
          audio = await youtubeAudio(`https://www.youtube.com/watch?v=${candidate.videoId}`);
          videoId = candidate.videoId;
        } catch (err) {
          if (!ageRestricted(err)) throw err;
          this.logger.log(`${row.artist} - ${row.title}: ${candidate.videoId} is age-restricted, trying another upload`);
          // The playlist's own upload is age-restricted: look for the same track elsewhere.
          if (!searched) {
            searched = true;
            const others = (await searchRanked()).filter((pick) => !candidates.some((c) => c.videoId === pick.result.videoId));
            candidates.push(...others.slice(0, 3).map(asCandidate));
          }
        }
      }
      if (!audio) {
        await save({
          status: 'failed',
          error: 'Age-restricted on YouTube: every matching upload needs a signed-in account',
        });
        this.scanSoon(row);
        return;
      }
      await this.fileWrite(row, audio.buffer, audio.ext, videoId, dest);
      await save({ status: 'done', filePath: dest, error: null });
      this.scanSoon(row);
    } catch (err) {
      const message = (err instanceof Error ? err.message : String(err)).slice(0, 600);
      // Problems with the downloader or the drive stop the queue: the track goes back to waiting
      // (this try doesn't count), instead of every track after it failing the same way.
      const kind: IMusicDownloadPause['kind'] | null = err instanceof YouTubeDownloaderError && err.kind !== 'track'
        ? err.kind
        : storageProblem(err) ? 'storage' : null;
      if (kind) {
        this.pause(kind, kind === 'storage' ? `Can't write to ${row.folder}: ${message}` : message);
        await save({ status: 'queued', attempts: row.attempts, error: null });
        return;
      }
      this.logger.warn(`${row.artist} - ${row.title}: ${message}`);
      await save({ status: 'failed', error: message });
      this.scanSoon(row);
    }
  }

  /** Tag the download (Deezer's names, numbers, cover; the YouTube id as its source) and file it. */
  private async fileWrite(row: MusicDownload, buffer: Buffer, ext: string, youtubeId: string, dest: string) {
    const { ffmpeg } = await this.ffmpeg.resolve();
    if (!ffmpeg) throw new Error('ffmpeg not found');
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'mn-music-'));
    try {
      const input = path.join(work, `in${ext}`);
      const output = path.join(work, 'out.m4a');
      fs.writeFileSync(input, buffer);
      const cover = await this.coverFile(row);
      const args = ['-hide_banner', '-loglevel', 'error', '-y', '-i', input];
      if (cover) args.push('-i', cover);
      args.push('-map', '0:a:0');
      if (cover) args.push('-map', '1:v:0', '-c:v', 'copy', '-disposition:v:0', 'attached_pic');
      // YouTube's AAC (.m4a) is kept as is; Opus (.webm) becomes AAC.
      args.push(...(ext === '.m4a' || ext === '.mp4' ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '192k']));
      const meta: Record<string, string> = {
        title: row.title,
        artist: row.artist,
        album: row.album,
        album_artist: row.albumArtist,
        track: `${row.trackNumber}/${row.trackCount}`,
        disc: `${row.discNumber}/${row.discCount}`,
        comment: row.deezerTrackId
          ? `Source: YouTube ${youtubeId} · Deezer track ${row.deezerTrackId}`
          : `Source: YouTube ${youtubeId} · playlist ${row.groupId.replace(/^yt-playlist:/, '')}`,
      };
      if (row.year) meta.date = String(row.year);
      if (row.target === 'soundtrack') meta.genre = 'Soundtrack';
      for (const [key, value] of Object.entries(meta)) args.push('-metadata', `${key}=${value}`);
      args.push('-movflags', '+faststart', output);
      await run(ffmpeg, args, { windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
      fs.mkdirSync(row.folder, { recursive: true });
      fs.copyFileSync(output, dest);
      // Folder art for the library (and players that only read cover.jpg).
      const folderCover = path.join(row.folder, 'cover.jpg');
      if (cover && !fs.existsSync(folderCover)) fs.copyFileSync(cover, folderCover);
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  }

  /**
   * The album cover, downloaded once per album and cut to a square JPEG (Deezer covers already are;
   * YouTube thumbnails are 16:9, so the middle is kept).
   */
  private async coverFile(row: MusicDownload): Promise<string | null> {
    if (!row.coverUrl) return null;
    const cached = this.coverCache.get(row.groupId);
    if (cached !== undefined && (!cached || fs.existsSync(cached))) return cached;
    let file: string | null = null;
    const stem = path.join(os.tmpdir(), `mn-cover-${row.groupId.replace(/[^a-z0-9]+/gi, '-')}`);
    try {
      const res = await fetch(row.coverUrl, { signal: AbortSignal.timeout(20_000) });
      if (res.ok) {
        const raw = `${stem}.src`;
        fs.writeFileSync(raw, Buffer.from(await res.arrayBuffer()));
        const { ffmpeg } = await this.ffmpeg.resolve();
        if (ffmpeg) {
          await run(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-i', raw, '-vf', "crop='min(iw,ih)':'min(iw,ih)'", '-frames:v', '1', '-q:v', '2', `${stem}.jpg`], { windowsHide: true });
          file = `${stem}.jpg`;
        }
        fs.rmSync(raw, { force: true });
      }
    } catch { /* no cover */ }
    this.coverCache.set(row.groupId, file);
    return file;
  }

  /** When an album has nothing left to fetch, rescan its library so it shows up. */
  private scanSoon(row: MusicDownload) {
    const existing = this.scanTimers.get(row.groupId);
    if (existing) clearTimeout(existing);
    this.scanTimers.set(row.groupId, setTimeout(() => {
      this.scanTimers.delete(row.groupId);
      void this.scanIfDone(row).catch((err) => this.logger.warn(`Library scan after download: ${err instanceof Error ? err.message : err}`));
    }, SCAN_DELAY_MS));
  }

  private async scanIfDone(row: MusicDownload, tries = 0): Promise<void> {
    const pending = await this.rows.count({ where: { groupId: row.groupId, status: In(['queued', 'searching', 'downloading']) } });
    if (pending) return;
    const done = await this.rows.count({ where: { groupId: row.groupId, status: 'done' } });
    if (!done) return;
    const roots = await this.roots.find({ where: { kind: 'music' as LibraryRoot['kind'] } });
    const root = roots.find((r) => path.resolve(row.folder).toLowerCase().startsWith(path.resolve(r.path).toLowerCase() + path.sep));
    if (!root) return;
    if (this.jobs.isRunning()) {
      // Another scan is busy: try again in a minute (a few times).
      if (tries < 10) setTimeout(() => { void this.scanIfDone(row, tries + 1); }, 60_000);
      return;
    }
    this.activity.push('info', 'music-download', `"${row.groupTitle}" downloaded (${done} tracks): scanning ${root.path}`);
    void this.scan.scanStart({ rootId: root.id });
  }

  private async deezer<T>(pathname: string): Promise<T> {
    const res = await fetch(`${DEEZER}${pathname}`, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new BadRequestException(`Deezer HTTP ${res.status}`);
    return res.json() as Promise<T>;
  }
}

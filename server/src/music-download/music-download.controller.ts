import { Body, Controller, Delete, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { AdminGuard } from '../auth/admin.guard';
import { AuthGuard } from '../auth/auth.guard';
import { MusicDownloadService } from './music-download.service';
import { YOUTUBE_DOWNLOADER_URL, youtubeDownloaderHealthy } from './youtube-downloader.client';
import { youtubeCookiesRemove, youtubeCookiesSave, youtubeCookiesStatus } from './youtube-cookies';

/** Music downloads from YouTube (admins): queue a Deezer album, follow it, retry, forget. */
@Controller('api/music-downloads')
@UseGuards(AuthGuard, AdminGuard)
export class MusicDownloadController {
  constructor(private readonly downloads: MusicDownloadService) {}

  /** Every request, newest first, with its tracks; `paused` says why the queue stopped. */
  @Get()
  async list() {
    return { ...(await this.downloads.list()), downloaderOk: await youtubeDownloaderHealthy(), downloaderUrl: YOUTUBE_DOWNLOADER_URL };
  }

  /** One album's progress (the soundtrack card's "Get album"); null when never requested. */
  @Get('album')
  async album(@Query('deezerAlbumId') deezerAlbumId: string) {
    const group = await this.downloads.group(`dz-album:${Number(deezerAlbumId) || 0}`);
    return { group, paused: this.downloads.pausedGet() };
  }

  /** Same for any request by its group id ("dz-album:123", "yt-playlist:PL…"). */
  @Get('group')
  async groupGet(@Query('id') id: string) {
    const group = /^(dz-album:\d+|yt-playlist:[A-Za-z0-9_-]{10,64})$/.test(String(id || '')) ? await this.downloads.group(id) : null;
    return { group, paused: this.downloads.pausedGet() };
  }

  /** A YouTube playlist as an album: { playlistId, filmTitle, year, artist, coverUrl, target }. */
  @Post('playlist')
  playlistQueue(@Body() body: { playlistId?: unknown; filmTitle?: unknown; year?: unknown; artist?: unknown; coverUrl?: unknown; target?: unknown }) {
    const coverUrl = typeof body?.coverUrl === 'string' && /^https:\/\/[^\s]+$/.test(body.coverUrl) ? body.coverUrl : null;
    return this.downloads.playlistQueue({
      playlistId: String(body?.playlistId || ''),
      filmTitle: String(body?.filmTitle || ''),
      year: Number(body?.year) || null,
      artist: String(body?.artist || ''),
      coverUrl,
      target: body?.target === 'music' ? 'music' : 'soundtrack',
    });
  }

  /** { deezerAlbumId, target: 'soundtrack' | 'music' }. */
  @Post('album')
  albumQueue(@Body() body: { deezerAlbumId?: unknown; target?: unknown }) {
    return this.downloads.albumQueue(Number(body?.deezerAlbumId), body?.target === 'music' ? 'music' : 'soundtrack');
  }

  /** The signed-in YouTube session (Settings > Downloader): whether it's set, never its contents. */
  @Get('youtube-cookies')
  cookiesStatus() {
    return youtubeCookiesStatus();
  }

  /** { text }: a cookies.txt (Netscape) exported from a browser signed in to YouTube. */
  @Put('youtube-cookies')
  cookiesSave(@Body() body: { text?: unknown }) {
    return youtubeCookiesSave(typeof body?.text === 'string' ? body.text.slice(0, 2_000_000) : '');
  }

  @Delete('youtube-cookies')
  cookiesRemove() {
    return youtubeCookiesRemove();
  }

  @Post('resume')
  resume() {
    this.downloads.resume();
    return { ok: true };
  }

  @Post('groups/:groupId/retry')
  retry(@Param('groupId') groupId: string) {
    return this.downloads.retry(groupId);
  }

  @Delete('groups/:groupId')
  async remove(@Param('groupId') groupId: string) {
    await this.downloads.remove(groupId);
    return { ok: true };
  }
}

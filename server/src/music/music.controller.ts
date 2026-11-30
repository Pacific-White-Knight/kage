import { Body, Controller, Delete, Get, Headers, NotFoundException, Param, Post, Put, Query, Res, UseGuards } from '@nestjs/common';
import { Response } from 'express';
import { AccessService, accessSees } from '../access/access.service';
import { AuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { IAuthUser } from '../auth/auth.types';
import { LyricsService } from './lyrics.service';
import { MusicService } from './music.service';

/**
 * Music endpoints for the KageAmp app (GET /api/music/albums lives in LibraryController).
 * Everything is limited to the libraries shared with the caller (AccessService): lists, counts
 * and the phone's sync leave hidden music out; a hidden track / album / artist is a 404.
 */
@Controller('api/music')
@UseGuards(AuthGuard)
export class MusicController {
  constructor(
    private readonly music: MusicService,
    private readonly lyrics: LyricsService,
    private readonly access: AccessService,
  ) {}

  /** Playlist / like writes with several tracks: every one must be visible. */
  private async tracksAssert(user: IAuthUser, raw: unknown) {
    const scope = await this.access.scope(user);
    if (scope.all || !Array.isArray(raw)) return scope;
    if (raw.some((id) => typeof id === 'string' && !accessSees(scope, 'tracks', id))) throw new NotFoundException('Track not found');
    return scope;
  }

  /** Synced (and plain) lyrics: from the file's tags, else LRCLIB; cached. */
  @Get('tracks/:id/lyrics')
  async trackLyrics(@Param('id') id: string, @CurrentUser() user: IAuthUser) {
    await this.access.trackAssert(user, id);
    return this.lyrics.lyrics(id);
  }

  /** ?type=track|album|artist|playlist|mix|mood&id= → {name, kind, tracks} */
  @Get('radio')
  async radio(@Query('type') type: string, @Query('id') id: string, @CurrentUser() user: IAuthUser) {
    if (typeof id === 'string' && id) {
      if (type === 'track') await this.access.trackAssert(user, id);
      if (type === 'album') await this.access.assert(user, 'albums', id);
      if (type === 'artist' || type === 'mix') await this.access.assert(user, 'artists', id);
    }
    return this.music.radio(user.id, type, id, await this.access.scope(user));
  }

  @Get('albums/:id/similar')
  async albumSimilar(@Param('id') id: string, @CurrentUser() user: IAuthUser) {
    return this.music.albumSimilar(id, await this.access.assert(user, 'albums', id));
  }

  @Get('home')
  async home(@CurrentUser() user: IAuthUser) {
    return this.music.home(user.id, await this.access.scope(user));
  }

  /** ?offset&limit&q */
  /**
   * The full catalogue for the app's library copy. Send the last ETag as If-None-Match:
   * 304 when unchanged, otherwise {version, artists, albums, tracks, likes, ratings, playlists}.
   */
  @Get('sync')
  async sync(@CurrentUser() user: IAuthUser, @Headers('if-none-match') since: string | undefined, @Res() res: Response) {
    const { version, json } = await this.music.sync(user.id, await this.access.scope(user));
    res.setHeader('ETag', `"${version}"`);
    res.setHeader('Cache-Control', 'no-cache');
    if (since && since.replace(/"/g, '') === version) {
      res.status(304).end();
      return;
    }
    res.type('application/json').send(`{"version":"${version}",${json.slice(1)}`);
  }

  /** { counts: { trackId: plays } } for this profile; ETag / If-None-Match like sync. */
  @Get('play-counts')
  async playCounts(@CurrentUser() user: IAuthUser, @Headers('if-none-match') since: string | undefined, @Res() res: Response) {
    const { version, json } = await this.music.playCounts(user.id, await this.access.scope(user));
    res.setHeader('ETag', `"${version}"`);
    res.setHeader('Cache-Control', 'no-cache');
    if (since && since.replace(/"/g, '') === version) {
      res.status(304).end();
      return;
    }
    res.type('application/json').send(json);
  }

  @Get('artists')
  async artists(@Query() query: Record<string, unknown>, @CurrentUser() user: IAuthUser) {
    return this.music.artists(query, await this.access.scope(user));
  }

  @Get('artists/:id')
  async artist(@Param('id') id: string, @CurrentUser() user: IAuthUser) {
    return this.music.artist(user.id, id, await this.access.assert(user, 'artists', id));
  }

  /** ?offset&limit&q&genre&artistId&sort=title|album (default A–Z by title) */
  @Get('tracks')
  async tracks(@Query() query: Record<string, unknown>, @CurrentUser() user: IAuthUser) {
    return this.music.tracks(query, await this.access.scope(user));
  }

  @Get('search')
  async search(@Query('q') q: string, @CurrentUser() user: IAuthUser) {
    return this.music.search(q, await this.access.scope(user));
  }

  @Get('genres')
  async genres(@CurrentUser() user: IAuthUser) {
    return this.music.genres(await this.access.scope(user));
  }

  @Get('likes')
  async likes(@CurrentUser() user: IAuthUser) {
    return this.music.likedIds(user.id, await this.access.scope(user));
  }

  @Put('likes/:trackId')
  async like(@Param('trackId') trackId: string, @Body() body: { liked?: boolean }, @CurrentUser() user: IAuthUser) {
    await this.access.trackAssert(user, trackId);
    return this.music.likeSet(user.id, trackId, body?.liked !== false);
  }

  @Get('ratings')
  async ratings(@CurrentUser() user: IAuthUser) {
    return this.music.ratingList(user.id, await this.access.scope(user));
  }

  /** { stars: 1–5 } to set, { stars: 0 } to clear. */
  @Put('ratings/:trackId')
  async rating(@Param('trackId') trackId: string, @Body() body: { stars?: number }, @CurrentUser() user: IAuthUser) {
    await this.access.trackAssert(user, trackId);
    return this.music.ratingSet(user.id, trackId, Number(body?.stars));
  }

  /** All playable tracks with album year/date, for the web Tracks table. */
  @Get('library-tracks')
  async libraryTracks(@CurrentUser() user: IAuthUser) {
    return this.music.libraryTracks(await this.access.scope(user));
  }

  @Get('playlists')
  async playlists(@CurrentUser() user: IAuthUser) {
    return this.music.playlists(user.id, await this.access.scope(user));
  }

  @Post('playlists')
  async playlistCreate(@Body() body: { name?: string; trackIds?: string[] }, @CurrentUser() user: IAuthUser) {
    const scope = await this.tracksAssert(user, body?.trackIds);
    return this.music.playlistCreate(user.id, body?.name, body?.trackIds, scope);
  }

  @Get('playlists/:id')
  async playlist(@Param('id') id: string, @CurrentUser() user: IAuthUser) {
    return this.music.playlist(user.id, id, await this.access.scope(user));
  }

  @Put('playlists/:id')
  async playlistRename(@Param('id') id: string, @Body() body: { name?: string }, @CurrentUser() user: IAuthUser) {
    return this.music.playlistRename(user.id, id, body?.name, await this.access.scope(user));
  }

  @Delete('playlists/:id')
  playlistDelete(@Param('id') id: string, @CurrentUser() user: IAuthUser) {
    return this.music.playlistDelete(user.id, id);
  }

  @Post('playlists/:id/tracks')
  async playlistAddTracks(@Param('id') id: string, @Body() body: { trackIds?: string[] }, @CurrentUser() user: IAuthUser) {
    const scope = await this.tracksAssert(user, body?.trackIds);
    return this.music.playlistAddTracks(user.id, id, body?.trackIds, scope);
  }

  /** Removing is allowed for any id (a hidden track already in a playlist can be taken out). */
  @Post('playlists/:id/tracks/remove')
  async playlistRemoveTracks(@Param('id') id: string, @Body() body: { trackIds?: string[] }, @CurrentUser() user: IAuthUser) {
    return this.music.playlistRemoveTracks(user.id, id, body?.trackIds, await this.access.scope(user));
  }

  @Get('stations/:key')
  async station(@Param('key') key: string, @CurrentUser() user: IAuthUser) {
    return this.music.stationTracks(user.id, key, await this.access.scope(user));
  }

  /** { plays: IMusicPlayReport[] } from the app's audio engine (batched, retried). Hidden tracks are skipped. */
  @Post('plays')
  async plays(@Body() body: { plays?: unknown }, @CurrentUser() user: IAuthUser) {
    return this.music.playsRecord(user.id, body, await this.access.scope(user));
  }
}

import { Body, Controller, Delete, Get, Headers, Param, Post, Put, Query, Res, UseGuards } from '@nestjs/common';
import { Response } from 'express';
import { AuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { IAuthUser } from '../auth/auth.types';
import { LyricsService } from './lyrics.service';
import { MusicService } from './music.service';

/** Music endpoints for the KageAmp app (GET /api/music/albums lives in LibraryController). */
@Controller('api/music')
@UseGuards(AuthGuard)
export class MusicController {
  constructor(private readonly music: MusicService, private readonly lyrics: LyricsService) {}

  /** Synced (and plain) lyrics: from the file's tags, else LRCLIB; cached. */
  @Get('tracks/:id/lyrics')
  trackLyrics(@Param('id') id: string) {
    return this.lyrics.lyrics(id);
  }

  /** ?type=track|album|artist|playlist|mix|mood&id= → {name, kind, tracks} */
  @Get('radio')
  radio(@Query('type') type: string, @Query('id') id: string, @CurrentUser() user: IAuthUser) {
    return this.music.radio(user.id, type, id);
  }

  @Get('albums/:id/similar')
  albumSimilar(@Param('id') id: string) {
    return this.music.albumSimilar(id);
  }

  @Get('home')
  home(@CurrentUser() user: IAuthUser) {
    return this.music.home(user.id);
  }

  /** ?offset&limit&q */
  /**
   * The full catalogue for the app's library copy. Send the last ETag as If-None-Match:
   * 304 when unchanged, otherwise {version, artists, albums, tracks, likes, ratings, playlists}.
   */
  @Get('sync')
  async sync(@CurrentUser() user: IAuthUser, @Headers('if-none-match') since: string | undefined, @Res() res: Response) {
    const { version, json } = await this.music.sync(user.id);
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
    const { version, json } = await this.music.playCounts(user.id);
    res.setHeader('ETag', `"${version}"`);
    res.setHeader('Cache-Control', 'no-cache');
    if (since && since.replace(/"/g, '') === version) {
      res.status(304).end();
      return;
    }
    res.type('application/json').send(json);
  }

  @Get('artists')
  artists(@Query() query: Record<string, unknown>) {
    return this.music.artists(query);
  }

  @Get('artists/:id')
  artist(@Param('id') id: string, @CurrentUser() user: IAuthUser) {
    return this.music.artist(user.id, id);
  }

  /** ?offset&limit&q&genre&artistId&sort=title|album (default A–Z by title) */
  @Get('tracks')
  tracks(@Query() query: Record<string, unknown>) {
    return this.music.tracks(query);
  }

  @Get('search')
  search(@Query('q') q: string) {
    return this.music.search(q);
  }

  @Get('genres')
  genres() {
    return this.music.genres();
  }

  @Get('likes')
  likes(@CurrentUser() user: IAuthUser) {
    return this.music.likedIds(user.id);
  }

  @Put('likes/:trackId')
  like(@Param('trackId') trackId: string, @Body() body: { liked?: boolean }, @CurrentUser() user: IAuthUser) {
    return this.music.likeSet(user.id, trackId, body?.liked !== false);
  }

  @Get('ratings')
  ratings(@CurrentUser() user: IAuthUser) {
    return this.music.ratingList(user.id);
  }

  /** { stars: 1–5 } to set, { stars: 0 } to clear. */
  @Put('ratings/:trackId')
  rating(@Param('trackId') trackId: string, @Body() body: { stars?: number }, @CurrentUser() user: IAuthUser) {
    return this.music.ratingSet(user.id, trackId, Number(body?.stars));
  }

  /** All playable tracks with album year/date, for the web Tracks table. */
  @Get('library-tracks')
  libraryTracks() {
    return this.music.libraryTracks();
  }

  @Get('playlists')
  playlists(@CurrentUser() user: IAuthUser) {
    return this.music.playlists(user.id);
  }

  @Post('playlists')
  playlistCreate(@Body() body: { name?: string; trackIds?: string[] }, @CurrentUser() user: IAuthUser) {
    return this.music.playlistCreate(user.id, body?.name, body?.trackIds);
  }

  @Get('playlists/:id')
  playlist(@Param('id') id: string, @CurrentUser() user: IAuthUser) {
    return this.music.playlist(user.id, id);
  }

  @Put('playlists/:id')
  playlistRename(@Param('id') id: string, @Body() body: { name?: string }, @CurrentUser() user: IAuthUser) {
    return this.music.playlistRename(user.id, id, body?.name);
  }

  @Delete('playlists/:id')
  playlistDelete(@Param('id') id: string, @CurrentUser() user: IAuthUser) {
    return this.music.playlistDelete(user.id, id);
  }

  @Post('playlists/:id/tracks')
  playlistAddTracks(@Param('id') id: string, @Body() body: { trackIds?: string[] }, @CurrentUser() user: IAuthUser) {
    return this.music.playlistAddTracks(user.id, id, body?.trackIds);
  }

  @Post('playlists/:id/tracks/remove')
  playlistRemoveTracks(@Param('id') id: string, @Body() body: { trackIds?: string[] }, @CurrentUser() user: IAuthUser) {
    return this.music.playlistRemoveTracks(user.id, id, body?.trackIds);
  }

  @Get('stations/:key')
  station(@Param('key') key: string, @CurrentUser() user: IAuthUser) {
    return this.music.stationTracks(user.id, key);
  }

  /** { plays: IMusicPlayReport[] } from the app's audio engine (batched, retried). */
  @Post('plays')
  plays(@Body() body: { plays?: unknown }, @CurrentUser() user: IAuthUser) {
    return this.music.playsRecord(user.id, body);
  }
}

import { Body, Controller, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { IAuthUser } from '../auth/auth.types';
import { MusicService } from './music.service';

/** Music endpoints for the KageAmp app (GET /api/music/albums lives in LibraryController). */
@Controller('api/music')
@UseGuards(AuthGuard)
export class MusicController {
  constructor(private readonly music: MusicService) {}

  @Get('home')
  home(@CurrentUser() user: IAuthUser) {
    return this.music.home(user.id);
  }

  /** ?offset&limit&q */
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

  @Get('playlists')
  playlists(@CurrentUser() user: IAuthUser) {
    return this.music.playlists(user.id);
  }

  @Get('playlists/:id')
  playlist(@Param('id') id: string, @CurrentUser() user: IAuthUser) {
    return this.music.playlist(user.id, id);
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

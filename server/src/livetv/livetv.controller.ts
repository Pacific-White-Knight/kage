import { Body, Controller, Delete, ForbiddenException, Get, NotFoundException, Param, Post, Put, Query, Req, Res, UseGuards } from '@nestjs/common';
import type { Request, Response } from 'express';
import { AdminGuard } from '../auth/admin.guard';
import { AuthGuard } from '../auth/auth.guard';
import type { IAuthUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { relayRaw, relayServe, relayVerify } from './livetv-relay';
import { LiveRecorderService } from './livetv-recorder';
import { LiveRemuxService } from './livetv-remux';
import { LiveTvService } from './livetv.service';

/** Live TV: the guide and channel streams for everyone signed in; sources for admins. */
@Controller('api/livetv')
@UseGuards(AuthGuard)
export class LiveTvController {
  constructor(
    private readonly livetv: LiveTvService,
    private readonly remux: LiveRemuxService,
    private readonly recorder: LiveRecorderService,
  ) {}

  /** Recordings (scheduled, recording, recorded) and series rules: everyone's, it's one household's recorder. */
  @Get('recordings')
  recordings(@CurrentUser() user: IAuthUser) {
    return this.recorder.view(user.id);
  }

  @Get('recordings/storage')
  storage() {
    return this.recorder.storage();
  }

  /** { channelId, start }: record that program. */
  @Post('recordings')
  record(@Body() body: { channelId?: unknown; start?: unknown }, @CurrentUser() user: IAuthUser) {
    return this.recorder.record(user.id, body ?? {});
  }

  /** Cancels a scheduled recording (skips a series airing) or stops one in progress. */
  @Post('recordings/:id/cancel')
  cancel(@Param('id') id: string) {
    return this.recorder.cancel(id);
  }

  /** Deletes a finished recording and its file. */
  @Delete('recordings/:id')
  recordingDelete(@Param('id') id: string) {
    return this.recorder.remove(id);
  }

  /** { channelId, start }: record every airing of that program's title on that channel. */
  @Post('series')
  seriesAdd(@Body() body: { channelId?: unknown; start?: unknown }, @CurrentUser() user: IAuthUser) {
    return this.recorder.seriesAdd(user.id, body ?? {});
  }

  @Delete('series/:id')
  seriesRemove(@Param('id') id: string) {
    return this.recorder.seriesRemove(id);
  }

  @Get('recording-settings')
  @UseGuards(AdminGuard)
  recordingSettings() {
    return this.recorder.settingsView();
  }

  /** { recordingsDir (blank: the default), recordingLimit } */
  @Put('recording-settings')
  @UseGuards(AdminGuard)
  recordingSettingsSave(@Body() body: { recordingsDir?: unknown; recordingLimit?: unknown }) {
    return this.recorder.settingsSave(body ?? {});
  }

  /** Every channel in guide order, with what's on now. */
  @Get('channels')
  channels(@CurrentUser() user: IAuthUser) {
    return this.livetv.channelList(user.id);
  }

  /** { favorite: boolean }: the signed-in user's star on a channel. */
  @Put('channels/:id/favorite')
  favorite(@Param('id') id: string, @Body() body: { favorite?: unknown }, @CurrentUser() user: IAuthUser) {
    return this.livetv.favoriteSet(user.id, id, body?.favorite === true);
  }

  /** ?channels=id,id,…&from=&to= (epoch ms, at most 12 hours): those channels' programs. */
  @Get('programs')
  programs(@Query('channels') channels: string, @Query('from') from: string, @Query('to') to: string) {
    return this.livetv.programsFor(channels, from, to);
  }

  /** The channel's HLS playlist, through the relay. */
  @Get('channels/:id/stream.m3u8')
  async stream(@Param('id') id: string, @Req() req: Request, @Res() res: Response) {
    const channel = await this.livetv.channelGet(id);
    await relayServe(channel, channel.streamUrl, req, res, true);
  }

  /** An MPEG-TS channel as it comes (409 when the channel is HLS after all). */
  @Get('channels/:id/stream.ts')
  async streamRaw(@Param('id') id: string, @Req() req: Request, @Res() res: Response) {
    const channel = await this.livetv.channelGet(id);
    await relayRaw(channel, channel.streamUrl, req, res);
  }

  /** The fallback: the channel repackaged as HLS by ffmpeg on the server (livetv-remux.ts). */
  @Get('channels/:id/remux/index.m3u8')
  async remuxPlaylist(@Param('id') id: string, @Res() res: Response) {
    const channel = await this.livetv.channelGet(id);
    const playlist = await this.remux.playlist(channel, channel.streamUrl);
    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
    res.setHeader('Cache-Control', 'no-store');
    res.send(playlist);
  }

  @Get('channels/:id/remux/:file')
  remuxSegment(@Param('id') id: string, @Param('file') file: string, @Res() res: Response) {
    const found = this.remux.segment(id, file);
    if (!found) throw new NotFoundException('That segment is gone');
    res.setHeader('Cache-Control', 'private, max-age=60');
    res.type('video/mp2t').sendFile(found);
  }

  /** A playlist, segment or key a channel's playlist pointed at (signed by the relay). */
  @Get('relay/:id')
  async relay(@Param('id') id: string, @Query('u') u: string, @Query('s') s: string, @Query('k') k: string, @Req() req: Request, @Res() res: Response) {
    const url = relayVerify(id, String(u || ''), String(s || ''), String(k || ''));
    if (!url) {
      if (k) throw new NotFoundException('That stream link has expired. Reload the channel.');
      throw new ForbiddenException('Not a relay link');
    }
    const channel = await this.livetv.channelGet(id);
    await relayServe(channel, url, req, res, false);
  }

  @Put('channels/:id')
  @UseGuards(AdminGuard)
  channelUpdate(@Param('id') id: string, @Body() body: { hidden?: unknown }) {
    return this.livetv.channelHide(id, body?.hidden === true);
  }

  @Get('presets')
  @UseGuards(AdminGuard)
  presets() {
    return this.livetv.presets();
  }

  @Get('sources')
  @UseGuards(AdminGuard)
  sources() {
    return this.livetv.sourceList();
  }

  /** { preset, region } (a built-in service) or { name, playlistUrl, guideUrl }. */
  @Post('sources')
  @UseGuards(AdminGuard)
  sourceCreate(@Body() body: { preset?: unknown; region?: unknown; name?: unknown; playlistUrl?: unknown; guideUrl?: unknown }) {
    return this.livetv.sourceCreate(body ?? {});
  }

  @Put('sources/:id')
  @UseGuards(AdminGuard)
  sourceUpdate(@Param('id') id: string, @Body() body: { name?: unknown; enabled?: unknown; playlistUrl?: unknown; guideUrl?: unknown }) {
    return this.livetv.sourceUpdate(id, body ?? {});
  }

  @Delete('sources/:id')
  @UseGuards(AdminGuard)
  sourceDelete(@Param('id') id: string) {
    return this.livetv.sourceDelete(id);
  }

  /** Starts a refresh; the source list shows `refreshing` until it's done. */
  @Post('sources/:id/refresh')
  @UseGuards(AdminGuard)
  refresh(@Param('id') id: string) {
    void this.livetv.refresh(id).catch(() => undefined);
    return { ok: true };
  }

  /** Puts the channels hidden from the guide back. */
  @Post('sources/:id/unhide')
  @UseGuards(AdminGuard)
  unhide(@Param('id') id: string) {
    return this.livetv.unhideAll(id);
  }
}

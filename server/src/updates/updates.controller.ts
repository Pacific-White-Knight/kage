import { BadRequestException, Body, Controller, Get, MessageEvent, NotFoundException, Param, Post, Put, Res, Sse, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { map, Observable, startWith, throttleTime, asyncScheduler } from 'rxjs';
import { AdminGuard } from '../auth/admin.guard';
import { AuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import type { IAuthUser } from '../auth/auth.types';
import { ReleaseNotesService } from './release-notes.service';
import { FEED_APPS, FeedApp, feedAppIsServer } from './update-feed';
import { UpdatesService } from './updates.service';

@Controller('api/updates')
export class UpdatesController {
  constructor(
    private readonly updates: UpdatesService,
    private readonly notes: ReleaseNotesService,
  ) {}

  /** Settings → Updates: this server's version, the newest release, the apps. */
  @Get()
  @UseGuards(AuthGuard, AdminGuard)
  status() {
    return this.updates.status();
  }

  /** status() whenever it changes (download progress at most twice a second). */
  @Sse('stream')
  @UseGuards(AuthGuard, AdminGuard)
  stream(): Observable<MessageEvent> {
    return this.updates.changes$.pipe(
      throttleTime(500, asyncScheduler, { leading: true, trailing: true }),
      startWith(undefined),
      map(() => ({ data: this.updates.status() }) as MessageEvent),
    );
  }

  @Post('check')
  @UseGuards(AuthGuard, AdminGuard)
  async check() {
    await this.updates.check();
    return this.updates.status();
  }

  @Put('settings')
  @UseGuards(AuthGuard, AdminGuard)
  settings(@Body() body: { auto?: boolean }) {
    this.updates.settingsSave(body || {});
    return this.updates.status();
  }

  /** `now`: don't wait until nothing is playing or recording. */
  @Post('server/install')
  @UseGuards(AuthGuard, AdminGuard)
  async serverInstall(@Body() body: { now?: boolean }) {
    try {
      await this.updates.serverInstallStart({ now: Boolean(body?.now) });
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : String(err));
    }
    return this.updates.status();
  }

  @Post('server/cancel')
  @UseGuards(AuthGuard, AdminGuard)
  serverCancel() {
    this.updates.serverInstallCancel();
    return this.updates.status();
  }

  /** "What's new": the release notes this user hasn't been shown. */
  @Get('notes')
  @UseGuards(AuthGuard)
  notesUnseen(@CurrentUser() user: IAuthUser) {
    return this.notes.unseen(user.id);
  }

  @Post('notes/seen')
  @UseGuards(AuthGuard)
  async notesSeen(@CurrentUser() user: IAuthUser, @Body() body: { ids?: unknown }) {
    await this.notes.seen(user.id, Array.isArray(body?.ids) ? body.ids.filter((id): id is string => typeof id === 'string') : []);
    return { ok: true };
  }

  /** Every release note this server has (Settings → Release notes). */
  @Get('notes/history')
  @UseGuards(AuthGuard)
  notesHistory() {
    return this.notes.history();
  }

  /**
   * The apps' newest versions, asked by the apps themselves. No sign-in: the desktop app asks
   * before anyone signs in, and the release publishes the same thing.
   */
  @Get('apps')
  apps() {
    return this.updates.apps();
  }

  /** The app's installer or APK, from this server's copy (fetched from the release once). */
  @Get('apps/:app/download')
  async download(@Param('app') app: string, @Res() res: Response) {
    if (!FEED_APPS.includes(app as FeedApp) || feedAppIsServer(app as FeedApp)) throw new NotFoundException('No such app');
    let file: { path: string; name: string };
    try {
      file = await this.updates.appFile(app as FeedApp);
    } catch (err) {
      throw new NotFoundException(err instanceof Error ? err.message : 'Not available');
    }
    res.download(file.path, file.name);
  }
}

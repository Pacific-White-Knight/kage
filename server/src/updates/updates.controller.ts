import { Body, Controller, Get, NotFoundException, Param, Post, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { AdminGuard } from '../auth/admin.guard';
import { AuthGuard } from '../auth/auth.guard';
import { FEED_APPS, FeedApp } from './update-feed';
import { UpdatesService } from './updates.service';

@Controller('api/updates')
export class UpdatesController {
  constructor(private readonly updates: UpdatesService) {}

  /** Settings → Updates: this server's version, the newest release, the apps. */
  @Get()
  @UseGuards(AuthGuard, AdminGuard)
  status() {
    return this.updates.status();
  }

  @Post('check')
  @UseGuards(AuthGuard, AdminGuard)
  async check() {
    await this.updates.check();
    return this.updates.status();
  }

  /** `now`: don't wait until nothing is playing or recording. */
  @Post('server/install')
  @UseGuards(AuthGuard, AdminGuard)
  async serverInstall(@Body() body: { now?: boolean }) {
    await this.updates.serverInstallStart(Boolean(body?.now));
    return this.updates.status();
  }

  @Post('server/cancel')
  @UseGuards(AuthGuard, AdminGuard)
  serverCancel() {
    this.updates.serverInstallCancel();
    return this.updates.status();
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
    if (!FEED_APPS.includes(app as FeedApp) || app === 'server') throw new NotFoundException('No such app');
    let file: { path: string; name: string };
    try {
      file = await this.updates.appFile(app as FeedApp);
    } catch (err) {
      throw new NotFoundException(err instanceof Error ? err.message : 'Not available');
    }
    res.download(file.path, file.name);
  }
}

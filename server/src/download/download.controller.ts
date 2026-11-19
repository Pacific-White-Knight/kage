import { BadRequestException, Body, Controller, Delete, Get, MessageEvent, Param, Post, Put, Sse, UseGuards } from '@nestjs/common';
import { Observable, map, startWith } from 'rxjs';
import { AdminGuard } from '../auth/admin.guard';
import { AuthGuard } from '../auth/auth.guard';
import { DownloadService } from './download.service';
import { searchSourcesRead, searchSourcesWrite } from './download-config';
import { DownloadProgressService } from './download-progress.service';

@Controller('api/downloads')
@UseGuards(AuthGuard, AdminGuard)
export class DownloadController {
  constructor(
    private readonly downloads: DownloadService,
    private readonly progress: DownloadProgressService,
  ) {}

  @Get()
  list() {
    return this.downloads.snapshot();
  }

  @Sse('progress')
  stream(): Observable<MessageEvent> {
    const first = this.progress.snapshotGet();
    const source$ = first ? this.progress.progress$.pipe(startWith(first)) : this.progress.progress$;
    return source$.pipe(map((data) => ({ data }) as MessageEvent));
  }

  @Get('settings')
  settings() {
    return this.downloads.settingsGet();
  }

  @Put('settings')
  settingsSave(@Body() body: {
    downloadDir?: string;
    moviesDir?: string;
    tvDir?: string;
    musicDir?: string;
    packageLimit?: number;
    chunkLimit?: number;
    sevenZipPath?: string;
  }) {
    return this.downloads.settingsSave(body);
  }

  @Get('sevenzip')
  sevenZip() {
    return this.downloads.sevenZipStatus();
  }

  @Put('hosts/:hostId')
  accountSave(@Param('hostId') hostId: string, @Body() body: { username?: string; password?: string }) {
    return this.downloads.accountSave(hostId, body);
  }

  @Post('hosts/:hostId/test')
  accountTest(
    @Param('hostId') hostId: string,
    @Body() body: { username?: string; password?: string; code?: string },
  ) {
    return this.downloads.accountTest(hostId, body);
  }

  /** Settings > Search sites, and the detail pages' "Find download". */
  @Get('search-sources')
  searchSources() {
    return searchSourcesRead();
  }

  @Put('search-sources')
  searchSourcesSave(@Body() body: { sources?: unknown }) {
    if (!Array.isArray(body?.sources)) throw new BadRequestException('sources must be a list');
    return searchSourcesWrite(body.sources);
  }

  @Post('passwords')
  passwordAdd(@Body() body: { password?: string }) {
    return this.downloads.passwordAdd(body?.password || '');
  }

  @Delete('passwords/:index')
  passwordRemove(@Param('index') index: string) {
    return this.downloads.passwordRemove(Number(index));
  }

  @Post('inbox/scan')
  inboxScan() {
    return this.downloads.inboxScan();
  }

  @Post('intake/:id/propose')
  intakePropose(@Param('id') id: string, @Body() body: { title?: string; year?: number | null; destPath?: string }) {
    return this.downloads.intakePropose(id, body);
  }

  @Post('intake/:id/file')
  intakeFile(@Param('id') id: string, @Body() body: { destPath?: string }) {
    return this.downloads.intakeFile(id, body?.destPath);
  }

  @Post('intake/:id/skip')
  intakeSkip(@Param('id') id: string) {
    return this.downloads.intakeSkip(id);
  }

  @Delete('intake/:id')
  intakeDismiss(@Param('id') id: string) {
    return this.downloads.intakeDismiss(id);
  }

  @Post('intake/:id/group-propose')
  intakeGroupPropose(@Param('id') id: string, @Body() body: { title?: string; year?: number | null; tmdbId?: number | null }) {
    return this.downloads.intakeGroupPropose(id, body);
  }

  @Post('intake/:id/group-file')
  intakeGroupFile(@Param('id') id: string) {
    return this.downloads.intakeGroupFile(id);
  }

  @Post('intake/:id/group-skip')
  intakeGroupSkip(@Param('id') id: string) {
    return this.downloads.intakeGroupSkip(id);
  }

  @Delete('intake/:id/group')
  intakeGroupDismiss(@Param('id') id: string) {
    return this.downloads.intakeGroupDismiss(id);
  }

  @Post()
  add(@Body() body: { text?: string; urls?: string[]; source?: 'paste' | 'clipboard'; archivePassword?: string }) {
    return this.downloads.packageAdd(body);
  }

  @Post(':id/start')
  start(@Param('id') id: string) {
    return this.downloads.packageStart(id);
  }

  @Post(':id/cancel')
  cancel(@Param('id') id: string) {
    return this.downloads.packageCancel(id);
  }

  @Post(':id/recheck')
  recheck(@Param('id') id: string) {
    return this.downloads.packageRecheck(id);
  }

  @Post(':id/password')
  password(@Param('id') id: string, @Body() body: { password?: string }) {
    return this.downloads.packagePassword(id, body?.password || '');
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.downloads.packageDelete(id);
  }

  @Delete(':id/parts/:partId')
  partRemove(@Param('id') id: string, @Param('partId') partId: string) {
    return this.downloads.partDelete(id, partId);
  }
}

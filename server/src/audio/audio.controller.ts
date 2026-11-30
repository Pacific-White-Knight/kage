import { Body, Controller, Delete, Get, Param, Post, Put, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { AdminGuard } from '../auth/admin.guard';
import { AuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../auth/current-user.decorator';
import { IAuthUser } from '../auth/auth.types';
import { AccessService, accessFilter } from '../access/access.service';
import { AudioService } from './audio.service';

const imageUpload = FileInterceptor('file', { storage: memoryStorage(), limits: { fileSize: 12 * 1024 * 1024 } });

/**
 * Audio libraries (audiobooks, radio, comedy). Progress per part goes through the usual
 * PUT /api/progress and PUT /api/watched with itemKind 'audio'; parts stream from
 * GET /api/audio-library/parts/:id/stream (PlaybackController).
 */
@Controller('api/audio-library')
@UseGuards(AuthGuard)
export class AudioController {
  constructor(private readonly audio: AudioService, private readonly access: AccessService) {}

  /** Collections in libraries not shared with this profile are left out (continue list too). */
  @Get('collections')
  async list(@CurrentUser() user: IAuthUser) {
    const [scope, data] = await Promise.all([this.access.scope(user), this.audio.list(user.id)]);
    if (scope.all) return data;
    return {
      collections: accessFilter(scope, 'collections', data.collections, (card) => card.id),
      continueIds: accessFilter(scope, 'collections', data.continueIds, (id) => id),
    };
  }

  @Get('collections/:id')
  async get(@Param('id') id: string, @CurrentUser() user: IAuthUser) {
    await this.access.assert(user, 'collections', id);
    return this.audio.get(id, user.id);
  }

  @Put('collections/:id/played')
  async played(@Param('id') id: string, @CurrentUser() user: IAuthUser, @Body() body: { played?: boolean }) {
    await this.access.assert(user, 'collections', id);
    return this.audio.playedSet(id, user.id, body?.played !== false);
  }

  @Post('collections/:id/cover')
  @UseGuards(AdminGuard)
  @UseInterceptors(imageUpload)
  coverUpload(@Param('id') id: string, @UploadedFile() file: { buffer: Buffer; mimetype?: string }) {
    return this.audio.coverUpload(id, file);
  }

  @Delete('collections/:id/cover')
  @UseGuards(AdminGuard)
  coverReset(@Param('id') id: string) {
    return this.audio.coverReset(id);
  }
}

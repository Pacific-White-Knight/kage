import { Body, Controller, Delete, Get, Param, Post, Query, UseGuards } from '@nestjs/common';
import { AdminGuard } from '../auth/admin.guard';
import { AuthGuard } from '../auth/auth.guard';
import { ProvidersService } from './providers.service';

@Controller('api/providers')
@UseGuards(AuthGuard, AdminGuard)
export class ProvidersController {
  constructor(private readonly providers: ProvidersService) {}

  @Get()
  list() {
    return this.providers.list();
  }

  @Get('search')
  search(@Query('q') q = '', @Query('kind') kind = 'movie') {
    return this.providers.search(q, kind);
  }

  @Get(':id')
  detail(@Param('id') id: string) {
    return this.providers.detail(id);
  }

  @Post(':id/connect')
  connect(
    @Param('id') id: string,
    @Body() body: { accountLabel?: string; libraryText?: string; replace?: boolean },
  ) {
    return this.providers.connect(id, body || {});
  }

  @Post(':id/sync')
  sync(
    @Param('id') id: string,
    @Body() body: { libraryText?: string; replace?: boolean },
  ) {
    return this.providers.sync(id, body || {});
  }

  @Post(':id/titles')
  addTitle(@Param('id') id: string, @Body() body: { tmdbId?: number; kind?: string }) {
    return this.providers.addTmdb(id, Number(body?.tmdbId), body?.kind || 'movie');
  }

  @Delete(':id/titles/:titleId')
  removeTitle(@Param('id') id: string, @Param('titleId') titleId: string) {
    return this.providers.removeTitle(id, titleId);
  }

  @Delete(':id')
  disconnect(@Param('id') id: string) {
    return this.providers.disconnect(id);
  }
}

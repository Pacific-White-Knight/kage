import { Controller, Delete, Get, MessageEvent, Query, Sse, UseGuards } from '@nestjs/common';
import { Observable, map } from 'rxjs';
import { AdminGuard } from '../auth/admin.guard';
import { AuthGuard } from '../auth/auth.guard';
import { ActivityLogService } from './activity-log.service';

@Controller('api')
@UseGuards(AuthGuard, AdminGuard)
export class ActivityController {
  constructor(private readonly activity: ActivityLogService) {}

  @Get('logs')
  list(
    @Query('level') level?: string,
    @Query('q') q?: string,
    @Query('after') after?: string,
    @Query('limit') limit?: string,
  ) {
    return this.activity.list({
      level,
      q,
      after: after ? Number(after) : undefined,
      limit: limit ? Number(limit) : undefined,
    });
  }

  @Sse('logs/stream')
  stream(): Observable<MessageEvent> {
    return this.activity.live$.pipe(map((data) => ({ data }) as MessageEvent));
  }

  @Delete('logs')
  clear() {
    this.activity.clear();
    return { ok: true };
  }
}

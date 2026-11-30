import { BadRequestException, Body, ConflictException, Controller, Get, NotFoundException, Param, Post, Put, UseGuards } from '@nestjs/common';
import { AdminGuard } from '../auth/admin.guard';
import { AuthGuard } from '../auth/auth.guard';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Series } from '../entities';
import { TaskSchedulerService } from './task-scheduler.service';

@Controller('api')
@UseGuards(AuthGuard, AdminGuard)
export class TaskController {
  constructor(
    private readonly scheduler: TaskSchedulerService,
    @InjectRepository(Series) private readonly series: Repository<Series>,
  ) {}

  @Get('tasks')
  tasks() {
    return this.scheduler.snapshot();
  }

  @Put('tasks')
  tasksSave(@Body() body: {
    windowStart?: number;
    windowEnd?: number;
    pauseOnStream?: boolean;
    tasks?: Array<{ id: string; enabled: boolean; cadence: string }>;
  }) {
    return this.scheduler.save(body || {});
  }

  /** Detects one show's intros or credits (body `kind`; both when left out) again, all its episodes, now. */
  @Post('series/:id/detect')
  async seriesDetect(@Param('id') id: string, @Body() body: { kind?: 'intro' | 'credits' }) {
    const show = await this.series.findOne({ where: { id }, select: { id: true, title: true } });
    if (!show) throw new NotFoundException('Show not found');
    const kinds: Array<'intro' | 'credits'> = body?.kind === 'intro' || body?.kind === 'credits' ? [body.kind] : ['intro', 'credits'];
    if (await this.scheduler.runForSeries(show.id, show.title, kinds) === 'busy') throw new ConflictException('A library job is already running');
    return { ok: true };
  }

  @Post('tasks/:id/run')
  async taskRun(@Param('id') id: string) {
    const result = await this.scheduler.runNow(id);
    if (result === 'missing') throw new NotFoundException('Unknown task');
    if (result === 'stub') throw new BadRequestException('This task is not implemented yet');
    if (result === 'busy') throw new ConflictException('A library job is already running');
    return { ok: true };
  }
}

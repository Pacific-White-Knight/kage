import { BadRequestException, Body, ConflictException, Controller, Get, NotFoundException, Param, Post, Put, UseGuards } from '@nestjs/common';
import { AdminGuard } from '../auth/admin.guard';
import { AuthGuard } from '../auth/auth.guard';
import { TaskSchedulerService } from './task-scheduler.service';

@Controller('api')
@UseGuards(AuthGuard, AdminGuard)
export class TaskController {
  constructor(private readonly scheduler: TaskSchedulerService) {}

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

  @Post('tasks/:id/run')
  async taskRun(@Param('id') id: string) {
    const result = await this.scheduler.runNow(id);
    if (result === 'missing') throw new NotFoundException('Unknown task');
    if (result === 'stub') throw new BadRequestException('This task is not implemented yet');
    if (result === 'busy') throw new ConflictException('A library job is already running');
    return { ok: true };
  }
}

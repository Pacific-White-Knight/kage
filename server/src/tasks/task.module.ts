import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import {
  Episode, MediaFile, MediaSegment, PlaybackState, ScheduledTask, SchedulerSettings,
  Season, SegmentAnalysis, TaskRun, TranscodeSession,
} from '../entities';
import { ScanModule } from '../scan/scan.module';
import { EpisodeStillsService } from './episode-stills.service';
import { SegmentDetectService } from './segment-detect.service';
import { TaskController } from './task.controller';
import { TaskSchedulerService } from './task-scheduler.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ScheduledTask, SchedulerSettings, MediaSegment, SegmentAnalysis,
      Season, Episode, MediaFile, PlaybackState, TaskRun, TranscodeSession,
    ]),
    AuthModule,
    ScanModule,
  ],
  controllers: [TaskController],
  providers: [TaskSchedulerService, SegmentDetectService, EpisodeStillsService],
  exports: [TaskSchedulerService, SegmentDetectService],
})
export class TaskModule {}

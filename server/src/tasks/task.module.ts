import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import {
  Episode, MediaFile, MediaSegment, Movie, PlaybackState, ScheduledTask, SchedulerSettings,
  Season, SegmentAnalysis, Series, TaskRun, TranscodeSession,
} from '../entities';
import { LiveTvModule } from '../livetv/livetv.module';
import { ScanModule } from '../scan/scan.module';
import { DbBackupService } from './db-backup.service';
import { EpisodeStillsService } from './episode-stills.service';
import { MetadataRefreshService } from './metadata-refresh.service';
import { SegmentDetectService } from './segment-detect.service';
import { TaskController } from './task.controller';
import { TaskSchedulerService } from './task-scheduler.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ScheduledTask, SchedulerSettings, MediaSegment, SegmentAnalysis,
      Season, Episode, MediaFile, PlaybackState, TaskRun, TranscodeSession, Movie, Series,
    ]),
    AuthModule,
    ScanModule,
    LiveTvModule,
  ],
  controllers: [TaskController],
  providers: [TaskSchedulerService, SegmentDetectService, EpisodeStillsService, DbBackupService, MetadataRefreshService],
  exports: [TaskSchedulerService, SegmentDetectService],
})
export class TaskModule {}

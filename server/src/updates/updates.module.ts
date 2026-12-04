import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { DownloadIntake } from '../entities/download-intake.entity';
import { DownloadPackage } from '../entities/download-package.entity';
import { LiveTvRecording } from '../entities/live-tv.entity';
import { PlaybackState } from '../entities/playback-state.entity';
import { SchedulerSettings } from '../entities/scheduler-settings.entity';
import { User } from '../entities/user.entity';
import { ScanModule } from '../scan/scan.module';
import { KeepAwakeService } from './keep-awake.service';
import { ReleaseNotesService } from './release-notes.service';
import { UpdatesController } from './updates.controller';
import { UpdatesService } from './updates.service';

@Module({
  imports: [
    AuthModule,
    ScanModule,
    TypeOrmModule.forFeature([LiveTvRecording, PlaybackState, DownloadPackage, DownloadIntake, SchedulerSettings, User]),
  ],
  controllers: [UpdatesController],
  providers: [UpdatesService, ReleaseNotesService, KeepAwakeService],
})
export class UpdatesModule {}

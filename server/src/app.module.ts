import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import path from 'path';
import { ActivityModule } from './activity/activity.module';
import { AppController } from './app.controller';
import { AuthModule } from './auth/auth.module';
import { dataDirEnsure } from './config/data-dir';
import {
  Album, Artist, Episode, LibraryRoot, MediaFile, MediaSegment, Movie, PlaybackState,
  ScheduledTask, SchedulerSettings, Season, SegmentAnalysis, Series, Session, Track,
  TranscodeSession, User,
} from './entities';
import { LibraryModule } from './library/library.module';
import { MetadataModule } from './metadata/metadata.module';
import { PlaybackModule } from './playback/playback.module';
import { ScanModule } from './scan/scan.module';
import { TaskModule } from './tasks/task.module';

@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      useFactory: () => {
        const dir = dataDirEnsure();
        return {
          type: 'better-sqlite3' as const,
          database: path.join(dir, 'media-ninja.sqlite'),
          entities: [
            User, Session, LibraryRoot, Movie, Series, Season, Episode,
            Artist, Album, Track, MediaFile, PlaybackState, TranscodeSession,
            MediaSegment, SegmentAnalysis, ScheduledTask, SchedulerSettings,
          ],
          synchronize: true,
          enableWAL: true,
        };
      },
    }),
    ActivityModule,
    AuthModule,
    MetadataModule,
    ScanModule,
    LibraryModule,
    PlaybackModule,
    TaskModule,
  ],
  controllers: [AppController],
})
export class AppModule {}

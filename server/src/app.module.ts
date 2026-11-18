import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import path from 'path';
import { ActivityModule } from './activity/activity.module';
import { AppController } from './app.controller';
import { AudioModule } from './audio/audio.module';
import { AuthModule } from './auth/auth.module';
import { dataDirEnsure } from './config/data-dir';
import {
  Album, Artist, ArtistExternal, AudioCollection, AudioPart, ArtistSimilar, DownloadIntake, DownloadPackage, DownloadPart, Episode, LibraryRoot, MediaFile, MediaSegment, Movie,
  MusicPlay, PlaybackState, Playlist, PlaylistTrack, ScheduledTask, SchedulerSettings, Season, SegmentAnalysis, Series, TaskRun,
  Session, TmdbCollection, Track, TrackLike, TrackLyrics, TrackRating, TranscodeSession, User,
} from './entities';
import { DownloadModule } from './download/download.module';
import { LibraryModule } from './library/library.module';
import { MetadataModule } from './metadata/metadata.module';
import { MusicModule } from './music/music.module';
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
            MediaSegment, SegmentAnalysis, ScheduledTask, SchedulerSettings, TaskRun,
            TrackLike, TrackRating, MusicPlay, Playlist, PlaylistTrack, TrackLyrics, ArtistSimilar, ArtistExternal,
            DownloadPackage, DownloadPart, DownloadIntake,
            AudioCollection, AudioPart, TmdbCollection,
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
    MusicModule,
    PlaybackModule,
    TaskModule,
    DownloadModule,
    AudioModule,
  ],
  controllers: [AppController],
})
export class AppModule {}

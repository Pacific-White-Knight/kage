import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import path from 'path';
import { ActivityModule } from './activity/activity.module';
import { UpdatesModule } from './updates/updates.module';
import { AppController } from './app.controller';
import { AccessModule } from './access/access.module';
import { AudioModule } from './audio/audio.module';
import { AuthModule } from './auth/auth.module';
import { databasePathGet, dataDirEnsure } from './config/data-dir';
import {
  Album, Artist, ArtistExternal, AudioCollection, AudioPart, ArtistSimilar, DownloadIntake, DownloadPackage, DownloadPart, Episode, LibraryRoot, LibraryRootUser, MediaFile, MediaSegment, Movie,
  MusicPlay, PlaybackState, Playlist, PlaylistTrack, ScheduledTask, SchedulerSettings, Season, SegmentAnalysis, Series, TaskRun,
  Session, TmdbCollection, Track, TrackLike, TrackLyrics, TrackRating, TranscodeSession, User, SoundtrackChoice, MusicDownload,
  LiveTvChannel, LiveTvFavorite, LiveTvProgram, LiveTvRecording, LiveTvSeriesRule, LiveTvSettings, LiveTvSource,
} from './entities';
import { DownloadModule } from './download/download.module';
import { MusicDownloadModule } from './music-download/music-download.module';
import { LibraryModule } from './library/library.module';
import { LiveTvModule } from './livetv/livetv.module';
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
          database: databasePathGet(dir),
          entities: [
            User, Session, LibraryRoot, Movie, Series, Season, Episode,
            Artist, Album, Track, MediaFile, PlaybackState, TranscodeSession,
            MediaSegment, SegmentAnalysis, ScheduledTask, SchedulerSettings, TaskRun,
            TrackLike, TrackRating, MusicPlay, Playlist, PlaylistTrack, TrackLyrics, ArtistSimilar, ArtistExternal,
            DownloadPackage, DownloadPart, DownloadIntake,
            AudioCollection, AudioPart, TmdbCollection, LibraryRootUser, SoundtrackChoice, MusicDownload,
            LiveTvSource, LiveTvChannel, LiveTvProgram, LiveTvFavorite, LiveTvRecording, LiveTvSeriesRule, LiveTvSettings,
          ],
          synchronize: true,
          enableWAL: true,
        };
      },
    }),
    AccessModule,
    ActivityModule,
    AuthModule,
    MetadataModule,
    ScanModule,
    LibraryModule,
    MusicModule,
    MusicDownloadModule,
    PlaybackModule,
    TaskModule,
    DownloadModule,
    AudioModule,
    LiveTvModule,
    UpdatesModule,
  ],
  controllers: [AppController],
})
export class AppModule {}

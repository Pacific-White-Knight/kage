import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { Episode, LiveTvRecording, MediaFile, MediaSegment, Movie, Season, Series, Track, TranscodeSession } from '../entities';
import { LibraryModule } from '../library/library.module';
import { ScanModule } from '../scan/scan.module';
import { PlaybackController } from './playback.controller';
import { TranscodeService } from './transcode.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([MediaFile, Track, TranscodeSession, MediaSegment, Episode, Season, Movie, Series, LiveTvRecording]),
    AuthModule,
    LibraryModule,
    ScanModule,
  ],
  controllers: [PlaybackController],
  providers: [TranscodeService],
})
export class PlaybackModule {}

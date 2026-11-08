import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  Album, Artist, Episode, LibraryRoot, MediaFile, MediaSegment, Movie, PlaybackState, Season, SegmentAnalysis, Series, Track,
} from '../entities';
import { FfmpegService } from '../ffmpeg/ffmpeg.service';
import { MetadataModule } from '../metadata/metadata.module';
import { LibraryJobService } from './library-job.service';
import { MatchService } from './match.service';
import { MovieMatcher } from './matchers/movie.matcher';
import { TvMatcher } from './matchers/tv.matcher';
import { ScanService } from './scan.service';
import { TitleSweepService } from './title-sweep.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      LibraryRoot, MediaFile, Movie, Series, Season, Episode, Artist, Album, Track, MediaSegment, SegmentAnalysis, PlaybackState,
    ]),
    MetadataModule,
  ],
  providers: [
    LibraryJobService,
    ScanService,
    MatchService,
    MovieMatcher,
    TvMatcher,
    FfmpegService,
    TitleSweepService,
  ],
  exports: [ScanService, MatchService, FfmpegService, LibraryJobService, MovieMatcher, TvMatcher, TitleSweepService],
})
export class ScanModule {}

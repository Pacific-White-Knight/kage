import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import {
  LibraryRoot, LiveTvChannel, LiveTvFavorite, LiveTvProgram, LiveTvRecording, LiveTvSeriesRule, LiveTvSettings, LiveTvSource, MediaFile,
  PlaybackState, Series,
} from '../entities';
import { MetadataModule } from '../metadata/metadata.module';
import { ScanModule } from '../scan/scan.module';
import { LiveOrganizeService } from './livetv-organize';
import { LiveRecorderService } from './livetv-recorder';
import { LiveRemuxService } from './livetv-remux';
import { LiveTvController } from './livetv.controller';
import { LiveTvService } from './livetv.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      LiveTvSource, LiveTvChannel, LiveTvProgram, LiveTvFavorite, LiveTvRecording, LiveTvSeriesRule, LiveTvSettings,
      LibraryRoot, MediaFile, PlaybackState, Series,
    ]),
    AuthModule,
    ScanModule,
    MetadataModule,
  ],
  controllers: [LiveTvController],
  providers: [LiveTvService, LiveRemuxService, LiveRecorderService, LiveOrganizeService],
  exports: [LiveOrganizeService],
})
export class LiveTvModule {}

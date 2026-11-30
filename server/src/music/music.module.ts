import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SoundtrackChoice } from '../entities';
import { AuthModule } from '../auth/auth.module';
import { ScanModule } from '../scan/scan.module';
import { LoudnessService } from './loudness.service';
import { LyricsService } from './lyrics.service';
import { RadioService } from './radio.service';
import { SimilarService } from './similar.service';
import { MusicController } from './music.controller';
import { SoundtrackLookupService } from './soundtrack-lookup.service';
import { MusicService } from './music.service';

@Module({
  imports: [AuthModule, ScanModule, TypeOrmModule.forFeature([SoundtrackChoice])],
  controllers: [MusicController],
  providers: [MusicService, LyricsService, SimilarService, RadioService, LoudnessService, SoundtrackLookupService],
  exports: [MusicService, SoundtrackLookupService],
})
export class MusicModule {}

import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ScanModule } from '../scan/scan.module';
import { LoudnessService } from './loudness.service';
import { LyricsService } from './lyrics.service';
import { RadioService } from './radio.service';
import { SimilarService } from './similar.service';
import { MusicController } from './music.controller';
import { MusicService } from './music.service';

@Module({
  imports: [AuthModule, ScanModule],
  controllers: [MusicController],
  providers: [MusicService, LyricsService, SimilarService, RadioService, LoudnessService],
  exports: [MusicService],
})
export class MusicModule {}

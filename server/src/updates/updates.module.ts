import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { LiveTvRecording } from '../entities/live-tv.entity';
import { PlaybackState } from '../entities/playback-state.entity';
import { UpdatesController } from './updates.controller';
import { UpdatesService } from './updates.service';

@Module({
  imports: [AuthModule, TypeOrmModule.forFeature([LiveTvRecording, PlaybackState])],
  controllers: [UpdatesController],
  providers: [UpdatesService],
})
export class UpdatesModule {}

import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { AudioCollection, AudioPart, PlaybackState } from '../entities';
import { ScanModule } from '../scan/scan.module';
import { AudioController } from './audio.controller';
import { AudioService } from './audio.service';

@Module({
  imports: [TypeOrmModule.forFeature([AudioCollection, AudioPart, PlaybackState]), AuthModule, ScanModule],
  controllers: [AudioController],
  providers: [AudioService],
})
export class AudioModule {}

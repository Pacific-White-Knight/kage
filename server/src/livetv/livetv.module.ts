import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { LiveTvChannel, LiveTvFavorite, LiveTvProgram, LiveTvSource } from '../entities';
import { LiveTvController } from './livetv.controller';
import { LiveTvService } from './livetv.service';

@Module({
  imports: [TypeOrmModule.forFeature([LiveTvSource, LiveTvChannel, LiveTvProgram, LiveTvFavorite]), AuthModule],
  controllers: [LiveTvController],
  providers: [LiveTvService],
})
export class LiveTvModule {}

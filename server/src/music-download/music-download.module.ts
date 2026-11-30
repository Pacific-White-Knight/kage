import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { LibraryRoot, MusicDownload } from '../entities';
import { ScanModule } from '../scan/scan.module';
import { MusicDownloadController } from './music-download.controller';
import { MusicDownloadService } from './music-download.service';

@Module({
  imports: [TypeOrmModule.forFeature([MusicDownload, LibraryRoot]), AuthModule, ScanModule],
  controllers: [MusicDownloadController],
  providers: [MusicDownloadService],
})
export class MusicDownloadModule {}

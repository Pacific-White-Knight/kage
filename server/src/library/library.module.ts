import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import {
  Album, Artist, Episode, LibraryRoot, LibraryRootUser, MediaFile, Movie, PlaybackState, Season, Series, TmdbCollection, Track,
} from '../entities';
import { MetadataModule } from '../metadata/metadata.module';
import { MusicModule } from '../music/music.module';
import { ScanModule } from '../scan/scan.module';
import { LibraryController } from './library.controller';
import { LibraryService } from './library.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      LibraryRoot, LibraryRootUser, MediaFile, Movie, Series, Season, Episode, Artist, Album, Track, PlaybackState, TmdbCollection,
    ]),
    AuthModule,
    ScanModule,
    MetadataModule,
    MusicModule,
  ],
  controllers: [LibraryController],
  providers: [LibraryService],
  exports: [LibraryService],
})
export class LibraryModule {}

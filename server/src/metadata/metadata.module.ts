import { Module } from '@nestjs/common';
import { TmdbService } from './tmdb.service';
import { MusicBrainzService } from './musicbrainz.service';
import { RatingsService } from './ratings.service';

@Module({
  providers: [TmdbService, MusicBrainzService, RatingsService],
  exports: [TmdbService, MusicBrainzService, RatingsService],
})
export class MetadataModule {}

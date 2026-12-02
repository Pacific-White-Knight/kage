import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import {
  Episode, MediaFile, Movie, PlaybackState, ProviderConnection, ProviderTitle, Series,
} from '../entities';
import { MetadataModule } from '../metadata/metadata.module';
import { ScanModule } from '../scan/scan.module';
import { ProvidersController } from './providers.controller';
import { ProvidersService } from './providers.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ProviderConnection, ProviderTitle, Movie, Series, Episode, MediaFile, PlaybackState,
    ]),
    AuthModule,
    MetadataModule,
    ScanModule,
  ],
  controllers: [ProvidersController],
  providers: [ProvidersService],
})
export class ProvidersModule {}

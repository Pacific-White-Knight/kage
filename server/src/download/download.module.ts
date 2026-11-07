import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule } from '../auth/auth.module';
import { DownloadIntake, DownloadPackage, DownloadPart, LibraryRoot } from '../entities';
import { ScanModule } from '../scan/scan.module';
import { DownloadController } from './download.controller';
import { DownloadPoolService } from './download-pool.service';
import { DownloadProgressService } from './download-progress.service';
import { DownloadService } from './download.service';
import { ExtractService } from './extract.service';
import { HostRegistry } from './hosts/host-registry';
import { HostSessionService } from './hosts/host-session.service';
import { InboxService } from './inbox.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([DownloadPackage, DownloadPart, DownloadIntake, LibraryRoot]),
    AuthModule,
    ScanModule,
  ],
  controllers: [DownloadController],
  providers: [
    HostRegistry,
    HostSessionService,
    DownloadProgressService,
    ExtractService,
    DownloadPoolService,
    DownloadService,
    InboxService,
  ],
})
export class DownloadModule {}

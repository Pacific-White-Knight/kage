import { Global, Module } from '@nestjs/common';
import { AccessService } from './access.service';

/** Global: library, music, audio and playback all filter by it. */
@Global()
@Module({
  providers: [AccessService],
  exports: [AccessService],
})
export class AccessModule {}

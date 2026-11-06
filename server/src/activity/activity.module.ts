import { Global, Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ActivityController } from './activity.controller';
import { ActivityLogService } from './activity-log.service';
import { ActivityLogger } from './activity.logger';

@Global()
@Module({
  imports: [AuthModule],
  controllers: [ActivityController],
  providers: [ActivityLogService, ActivityLogger],
  exports: [ActivityLogService, ActivityLogger],
})
export class ActivityModule {}

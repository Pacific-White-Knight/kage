import { Module } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Session, User, PlaybackState } from '../entities';
import { AUTH_THROTTLE, AuthThrottlerGuard } from './auth-throttle';
import { AuthController } from './auth.controller';
import { AuthGuard } from './auth.guard';
import { AdminGuard } from './admin.guard';
import { AuthService } from './auth.service';

@Module({
  imports: [TypeOrmModule.forFeature([User, Session, PlaybackState]), ThrottlerModule.forRoot(AUTH_THROTTLE)],
  controllers: [AuthController],
  providers: [AuthService, AuthGuard, AdminGuard, AuthThrottlerGuard],
  exports: [AuthService, AuthGuard, AdminGuard, TypeOrmModule],
})
export class AuthModule {}

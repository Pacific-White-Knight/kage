import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { UserRole } from '../common/enums';
import { IRequestWithUser } from './auth.types';

@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<IRequestWithUser>();
    if (req.user?.role !== UserRole.ADMIN) throw new ForbiddenException('Admin only');
    return true;
  }
}

import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { AuthService } from './auth.service';
import { IRequestWithUser } from './auth.types';

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private readonly authService: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<IRequestWithUser>();
    const token = this.authService.tokenFromRequest(req.cookies, req.headers.authorization);
    if (!token) throw new UnauthorizedException();
    req.user = await this.authService.sessionValidate(token);
    return true;
  }
}

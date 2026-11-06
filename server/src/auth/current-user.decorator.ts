import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { IAuthUser, IRequestWithUser } from './auth.types';

export const CurrentUser = createParamDecorator((data: unknown, ctx: ExecutionContext): IAuthUser => {
  const req = ctx.switchToHttp().getRequest<IRequestWithUser>();
  return req.user as IAuthUser;
});

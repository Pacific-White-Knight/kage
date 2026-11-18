import { ExecutionContext, Injectable, Logger } from '@nestjs/common';
import { ThrottlerGuard, ThrottlerLimitDetail, ThrottlerModuleOptions } from '@nestjs/throttler';
import { addressNormalize } from '../common/network';

const WINDOW_MS = 60_000;
const ATTEMPTS = 5;

/** The client's address as the socket sees it (no proxy headers are trusted). */
export const requestAddress = (req: { socket?: { remoteAddress?: string }; ip?: string }): string => (
  addressNormalize(req.socket?.remoteAddress || req.ip || '')
);

/** The account a sign-in attempt is aimed at: the username for login/setup, the target profile for a switch. */
const accountKey = (body: unknown): string => {
  const row = (body && typeof body === 'object' ? body : {}) as { username?: unknown; userId?: unknown };
  if (typeof row.username === 'string') return `user:${row.username.trim().toLowerCase().slice(0, 80)}`;
  if (typeof row.userId === 'string') return `profile:${row.userId.trim().slice(0, 80)}`;
  return 'none';
};

/** 5 attempts a minute per address and per account, counted separately for login, setup and switch. */
export const AUTH_THROTTLE: ThrottlerModuleOptions = {
  errorMessage: 'Too many attempts. Wait a minute and try again.',
  throttlers: [
    { name: 'address', ttl: WINDOW_MS, limit: ATTEMPTS, getTracker: (req) => `ip:${requestAddress(req)}` },
    { name: 'account', ttl: WINDOW_MS, limit: ATTEMPTS, getTracker: (req) => accountKey(req.body) },
  ],
};

/** ThrottlerGuard that writes blocked attempts to the activity log. Used only on the auth routes. */
@Injectable()
export class AuthThrottlerGuard extends ThrottlerGuard {
  private readonly authLog = new Logger('Auth');

  protected async throwThrottlingException(context: ExecutionContext, detail: ThrottlerLimitDetail): Promise<void> {
    const req = context.switchToHttp().getRequest();
    const route = String(req.originalUrl || req.url || '').split('?')[0];
    this.authLog.warn(`Rate limit hit on ${route} from ${requestAddress(req)} (${detail.tracker})`);
    return super.throwThrottlingException(context, detail);
  }
}

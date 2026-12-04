import { UserRole } from '../common/enums';

export const SESSION_COOKIE = 'kage_session';
/** The cookie's name before the rename to Kage: still signs in, and GET /auth/me swaps it for SESSION_COOKIE. */
export const LEGACY_SESSION_COOKIE = 'mn_session';
export const SESSION_DAYS = 30;
/** Phone/car sessions (login with client: 'app'). */
export const APP_SESSION_DAYS = 365;

export interface IAuthUser {
  id: string;
  username: string;
  role: UserRole;
}

export interface IRequestWithUser {
  user?: IAuthUser;
  cookies?: Record<string, string>;
  headers: Record<string, string | string[] | undefined>;
}

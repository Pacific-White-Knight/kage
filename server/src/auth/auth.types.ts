import { UserRole } from '../common/enums';

export const SESSION_COOKIE = 'mn_session';
export const SESSION_DAYS = 30;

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

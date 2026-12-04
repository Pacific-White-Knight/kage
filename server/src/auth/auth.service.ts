import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';
import { Repository } from 'typeorm';
import { UserRole } from '../common/enums';
import { PlaybackState, Session, User } from '../entities';
import { APP_SESSION_DAYS, IAuthUser, LEGACY_SESSION_COOKIE, SESSION_COOKIE, SESSION_DAYS } from './auth.types';

const BCRYPT_ROUNDS = 10;
const MEMBER_PASSWORD_MIN = 4;
const ADMIN_PASSWORD_MIN = 12;

@Injectable()
export class AuthService {
  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Session) private readonly sessions: Repository<Session>,
    @InjectRepository(PlaybackState) private readonly states: Repository<PlaybackState>,
  ) {}

  private readonly logger = new Logger('Auth');

  async setupRequired(): Promise<boolean> {
    return (await this.users.count()) === 0;
  }

  async usersPublicList(): Promise<Array<{ id: string; username: string; role: UserRole }>> {
    const rows = await this.users.find({ order: { username: 'ASC' } });
    return rows.map((user) => ({ id: user.id, username: user.username, role: user.role }));
  }

  async setup(username: string, password: string, deviceName: string | null = null): Promise<{ user: IAuthUser; token: string }> {
    if (!(await this.setupRequired())) {
      throw new ConflictException('An admin account already exists');
    }
    this.credentialsValidate(username, password, UserRole.ADMIN);
    const user = this.users.create({
      username: username.trim(),
      passwordHash: await bcrypt.hash(password, BCRYPT_ROUNDS),
      role: UserRole.ADMIN,
    });
    await this.users.save(user);
    const token = await this.sessionCreate(user.id, deviceName);
    return { user: this.userPublic(user), token };
  }

  async login(
    username: string,
    password: string,
    deviceName: string | null = null,
    ip = '',
  ): Promise<{ user: IAuthUser; token: string }> {
    const name = (typeof username === 'string' ? username : '').trim();
    const user = name ? await this.users.findOne({ where: { username: name } }) : null;
    const ok = user ? await bcrypt.compare(typeof password === 'string' ? password : '', user.passwordHash) : false;
    if (!user || !ok) {
      this.logger.warn(`Failed sign-in for "${name.slice(0, 80)}" from ${ip || 'unknown address'}${user ? '' : ' (no such user)'}`);
      throw new UnauthorizedException('Invalid username or password');
    }
    const token = await this.sessionCreate(user.id, deviceName);
    return { user: this.userPublic(user), token };
  }

  async logout(token: string | null): Promise<void> {
    if (!token) return;
    await this.sessions.delete({ token });
  }

  async sessionValidate(token: string): Promise<IAuthUser> {
    const session = await this.sessions.findOne({ where: { token }, relations: ['user'] });
    if (!session || !session.user) throw new UnauthorizedException();
    if (new Date(session.expiresAt).getTime() < Date.now()) {
      await this.sessions.delete({ id: session.id });
      throw new UnauthorizedException();
    }
    return this.userPublic(session.user);
  }

  async memberCreate(username: string, password: string, role: UserRole = UserRole.MEMBER): Promise<IAuthUser> {
    this.credentialsValidate(username, password, role);
    const existing = await this.users.findOne({ where: { username: username.trim() } });
    if (existing) throw new ConflictException('That username is already taken');
    const user = this.users.create({
      username: username.trim(),
      passwordHash: await bcrypt.hash(password, BCRYPT_ROUNDS),
      role,
    });
    await this.users.save(user);
    return this.userPublic(user);
  }

  async memberDelete(id: string, actorId: string): Promise<void> {
    if (id === actorId) throw new BadRequestException('You cannot delete your own account');
    const user = await this.users.findOne({ where: { id } });
    if (!user) throw new NotFoundException('User not found');
    if (user.role === UserRole.ADMIN) {
      const adminCount = await this.users.count({ where: { role: UserRole.ADMIN } });
      if (adminCount <= 1) throw new ForbiddenException('Cannot delete the last admin');
    }
    await this.sessions.delete({ userId: id });
    await this.states.delete({ userId: id });
    await this.users.delete({ id });
  }

  async passwordSet(id: string, password: string): Promise<void> {
    const user = await this.users.findOne({ where: { id } });
    if (!user) throw new NotFoundException('User not found');
    this.passwordValidate(password, user.role);
    user.passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    await this.users.save(user);
  }

  /**
   * Moves the session to another profile. Member profiles are free to pick. An admin profile needs
   * that admin's password, and app sessions (phone, tablet, TV: long-lived Bearer tokens) never
   * become admin by switching; signing in as the admin on the device still works.
   */
  async switchProfile(token: string | null, userId: string, password: string | undefined, ip = ''): Promise<IAuthUser> {
    if (!token) throw new UnauthorizedException();
    const session = await this.sessions.findOne({ where: { token } });
    if (!session) throw new UnauthorizedException();
    const target = await this.users.findOne({ where: { id: (typeof userId === 'string' ? userId : '').trim() } });
    if (!target) throw new NotFoundException('User not found');
    if (target.id === session.userId) return this.userPublic(target);
    if (target.role === UserRole.ADMIN) {
      if (session.deviceName) {
        throw new ForbiddenException(`${target.username} is an admin profile. Sign out and sign in as ${target.username} to use it on this device.`);
      }
      if (!password) throw new ForbiddenException(`Enter ${target.username}'s password to switch to this profile`);
      const ok = await bcrypt.compare(String(password), target.passwordHash);
      if (!ok) {
        this.logger.warn(`Failed profile switch to admin "${target.username}" from ${ip || 'unknown address'}`);
        throw new ForbiddenException('Wrong password');
      }
    }
    session.userId = target.id;
    await this.sessions.save(session);
    return this.userPublic(target);
  }

  tokenFromRequest(cookies: Record<string, string> | undefined, authorization: string | string[] | undefined): string | null {
    const cookieToken = cookies?.[SESSION_COOKIE] || cookies?.[LEGACY_SESSION_COOKIE];
    if (cookieToken) return cookieToken;
    const header = Array.isArray(authorization) ? authorization[0] : authorization;
    if (header && header.toLowerCase().startsWith('bearer ')) return header.slice(7).trim();
    return null;
  }

  private async sessionCreate(userId: string, deviceName: string | null = null): Promise<string> {
    const token = randomBytes(32).toString('hex');
    // App sessions (phone, car) must not expire mid-drive; browser sessions keep the normal window.
    const days = deviceName ? APP_SESSION_DAYS : SESSION_DAYS;
    const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
    const session = this.sessions.create({ token, userId, expiresAt, deviceName });
    await this.sessions.save(session);
    return token;
  }

  private credentialsValidate(username: string, password: string, role: UserRole) {
    if (typeof username !== 'string' || username.trim().length < 1) throw new BadRequestException('Username is required');
    this.passwordValidate(password, role);
  }

  /** Admins need 12+ characters (an admin can read config and API keys); members 4+. Checked when a password is set. */
  private passwordValidate(password: string, role: UserRole) {
    const min = role === UserRole.ADMIN ? ADMIN_PASSWORD_MIN : MEMBER_PASSWORD_MIN;
    if (typeof password !== 'string' || password.length < min) {
      throw new BadRequestException(`${role === UserRole.ADMIN ? 'Admin passwords' : 'Passwords'} must be at least ${min} characters`);
    }
  }

  private userPublic(user: User): IAuthUser {
    return { id: user.id, username: user.username, role: user.role };
  }
}

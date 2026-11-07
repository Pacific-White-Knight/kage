import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import bcrypt from 'bcrypt';
import { randomBytes } from 'crypto';
import { Repository } from 'typeorm';
import { UserRole } from '../common/enums';
import { PlaybackState, Session, User } from '../entities';
import { APP_SESSION_DAYS, IAuthUser, SESSION_DAYS } from './auth.types';

const BCRYPT_ROUNDS = 10;

@Injectable()
export class AuthService {
  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Session) private readonly sessions: Repository<Session>,
    @InjectRepository(PlaybackState) private readonly states: Repository<PlaybackState>,
  ) {}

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
    this.credentialsValidate(username, password);
    const user = this.users.create({
      username: username.trim(),
      passwordHash: await bcrypt.hash(password, BCRYPT_ROUNDS),
      role: UserRole.ADMIN,
    });
    await this.users.save(user);
    const token = await this.sessionCreate(user.id, deviceName);
    return { user: this.userPublic(user), token };
  }

  async login(username: string, password: string, deviceName: string | null = null): Promise<{ user: IAuthUser; token: string }> {
    const user = await this.users.findOne({ where: { username: (username || '').trim() } });
    if (!user) throw new UnauthorizedException('Invalid username or password');
    const ok = await bcrypt.compare(password || '', user.passwordHash);
    if (!ok) throw new UnauthorizedException('Invalid username or password');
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
    this.credentialsValidate(username, password);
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
    if (!password || password.length < 4) throw new BadRequestException('Password must be at least 4 characters');
    const user = await this.users.findOne({ where: { id } });
    if (!user) throw new NotFoundException('User not found');
    user.passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    await this.users.save(user);
  }

  async switchProfile(token: string | null, userId: string): Promise<IAuthUser> {
    if (!token) throw new UnauthorizedException();
    const session = await this.sessions.findOne({ where: { token } });
    if (!session) throw new UnauthorizedException();
    const target = await this.users.findOne({ where: { id: (userId || '').trim() } });
    if (!target) throw new NotFoundException('User not found');
    session.userId = target.id;
    await this.sessions.save(session);
    return this.userPublic(target);
  }

  tokenFromRequest(cookies: Record<string, string> | undefined, authorization: string | string[] | undefined): string | null {
    const cookieToken = cookies?.mn_session;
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

  private credentialsValidate(username: string, password: string) {
    if (!username || username.trim().length < 1) throw new BadRequestException('Username is required');
    if (!password || password.length < 4) throw new BadRequestException('Password must be at least 4 characters');
  }

  private userPublic(user: User): IAuthUser {
    return { id: user.id, username: user.username, role: user.role };
  }
}

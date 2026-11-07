import { Body, Controller, Delete, Get, Param, Post, Put, Req, Res, UseGuards } from '@nestjs/common';
import { Request, Response } from 'express';
import { UserRole } from '../common/enums';
import { AdminGuard } from './admin.guard';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { CurrentUser } from './current-user.decorator';
import { IAuthUser, SESSION_COOKIE, SESSION_DAYS } from './auth.types';

interface IAuthBody {
  username: string;
  password: string;
  /** 'app' for the mobile app and desktop shells. */
  client?: string;
  deviceName?: string;
}

const appDeviceName = (body: IAuthBody): string | null => {
  if (body?.client !== 'app') return null;
  return (body.deviceName || '').trim().slice(0, 80) || 'App';
};

@Controller('api/auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Get('status')
  async status() {
    const setupRequired = await this.authService.setupRequired();
    const users = setupRequired ? [] : await this.authService.usersPublicList();
    return { setupRequired, users };
  }

  @Post('setup')
  async setup(
    @Body() body: IAuthBody,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.setup(body.username, body.password, appDeviceName(body));
    return this.authRespond(body, res, result);
  }

  @Post('login')
  async login(
    @Body() body: IAuthBody,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.login(body.username, body.password, appDeviceName(body));
    return this.authRespond(body, res, result);
  }

  /** Browsers get the httpOnly cookie; apps (`client: 'app'`) get the token in the body for a Bearer header. */
  private authRespond(body: IAuthBody, res: Response, result: { user: IAuthUser; token: string }) {
    if (appDeviceName(body)) return { user: result.user, token: result.token };
    this.cookieSet(res, result.token);
    return { user: result.user };
  }

  @Post('logout')
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const token = this.authService.tokenFromRequest(req.cookies, req.headers.authorization);
    await this.authService.logout(token);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  }

  @Get('me')
  @UseGuards(AuthGuard)
  me(@CurrentUser() user: IAuthUser) {
    return { user };
  }

  @Post('switch')
  @UseGuards(AuthGuard)
  async switchProfile(@Req() req: Request, @Body() body: { userId?: string }) {
    const token = this.authService.tokenFromRequest(req.cookies, req.headers.authorization);
    const user = await this.authService.switchProfile(token, body?.userId || '');
    return { user };
  }

  @Get('users')
  @UseGuards(AuthGuard, AdminGuard)
  users() {
    return this.authService.usersPublicList();
  }

  @Post('users')
  @UseGuards(AuthGuard, AdminGuard)
  createUser(@Body() body: { username: string; password: string; role?: UserRole }) {
    return this.authService.memberCreate(body.username, body.password, body.role || UserRole.MEMBER);
  }

  @Put('users/:id/password')
  @UseGuards(AuthGuard, AdminGuard)
  setPassword(@Param('id') id: string, @Body() body: { password: string }) {
    return this.authService.passwordSet(id, body.password);
  }

  @Delete('users/:id')
  @UseGuards(AuthGuard, AdminGuard)
  deleteUser(@Param('id') id: string, @CurrentUser() user: IAuthUser) {
    return this.authService.memberDelete(id, user.id);
  }

  private cookieSet(res: Response, token: string) {
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: 'lax',
      path: '/',
      maxAge: SESSION_DAYS * 24 * 60 * 60 * 1000,
    });
  }
}

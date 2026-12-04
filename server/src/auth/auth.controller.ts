import { Body, Controller, Delete, ForbiddenException, Get, Param, Post, Put, Req, Res, UseGuards } from '@nestjs/common';
import { Request, Response } from 'express';
import { UserRole } from '../common/enums';
import { addressIsPrivate } from '../common/network';
import { AdminGuard } from './admin.guard';
import { AuthThrottlerGuard, requestAddress } from './auth-throttle';
import { AuthGuard } from './auth.guard';
import { AuthService } from './auth.service';
import { CurrentUser } from './current-user.decorator';
import { IAuthUser, LEGACY_SESSION_COOKIE, SESSION_COOKIE, SESSION_DAYS } from './auth.types';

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

  /** First-run admin account. Only from this PC, the home network or Tailscale, never the internet. */
  @Post('setup')
  @UseGuards(AuthThrottlerGuard)
  async setup(
    @Body() body: IAuthBody,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (!addressIsPrivate(requestAddress(req))) {
      throw new ForbiddenException('Setup is only allowed from the home network');
    }
    const result = await this.authService.setup(body.username, body.password, appDeviceName(body));
    return this.authRespond(body, res, result);
  }

  @Post('login')
  @UseGuards(AuthThrottlerGuard)
  async login(
    @Body() body: IAuthBody,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.login(body?.username, body?.password, appDeviceName(body), requestAddress(req));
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
    res.clearCookie(LEGACY_SESSION_COOKIE, { path: '/' });
    return { ok: true };
  }

  /**
   * A cookie session gets its cookie sent again (the session itself still expires on its own date).
   * The Qt desktop app depends on it: Qt 6.8 never hands back cookies saved by an earlier run
   * (loadAllCookies is a no-op), so it can only pass the session to mpv for streaming once it sees
   * the cookie set again.
   */
  @Get('me')
  @UseGuards(AuthGuard)
  me(@CurrentUser() user: IAuthUser, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const cookieToken = req.cookies?.[SESSION_COOKIE] || req.cookies?.[LEGACY_SESSION_COOKIE];
    if (cookieToken) this.cookieSet(res, cookieToken);
    if (req.cookies?.[LEGACY_SESSION_COOKIE]) res.clearCookie(LEGACY_SESSION_COOKIE, { path: '/' });
    return { user };
  }

  /** `password` is needed only when the target is an admin profile. */
  @Post('switch')
  @UseGuards(AuthThrottlerGuard, AuthGuard)
  async switchProfile(@Req() req: Request, @Body() body: { userId?: string; password?: string }) {
    const token = this.authService.tokenFromRequest(req.cookies, req.headers.authorization);
    const user = await this.authService.switchProfile(token, body?.userId || '', body?.password, requestAddress(req));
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

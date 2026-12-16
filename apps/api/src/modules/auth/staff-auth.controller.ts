import { BadRequestException, Controller, Get, HttpCode, Post, Req, Res, UnauthorizedException, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { loginSchema, LoginInput, staffChangePasswordSchema, StaffChangePasswordInput } from '@b2b/shared';
import { PrismaService } from '../../prisma/prisma.service.js';
import { ApiZodBody, ZBody } from '../../common/pipes/zod.pipe.js';
import { StaffAuthGuard } from '../../common/guards/staff-auth.guard.js';
import { CurrentStaff, StaffPrincipal } from '../../common/decorators/auth.decorators.js';
import { AuditService } from '../audit/audit.service.js';
import { RequestContext } from '../../common/context/request-context.js';
import { TokenService } from './token.service.js';
import { COOKIE } from './token.util.js';
import { dummyHash, hashPassword, verifyPassword } from './password.js';
import { assertNotLocked, failedLoginUpdate, successfulLoginUpdate } from './login-protection.js';

@ApiTags('admin/auth')
@Controller('admin/auth')
export class StaffAuthController {
  constructor(private readonly prisma: PrismaService, private readonly tokens: TokenService, private readonly audit: AuditService) {}

  @Post('login')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiZodBody(loginSchema)
  async login(@ZBody(loginSchema) body: LoginInput, @Res({ passthrough: true }) res: Response) {
    const staff = await this.prisma.staffUser.findFirst({ where: { email: body.email, deletedAt: null }, include: { role: true } });
    assertNotLocked(staff);
    const ok = await verifyPassword(staff?.passwordHash ?? (await dummyHash()), body.password);
    if (!staff || !ok || !staff.isActive) {
      if (staff) {
        const update = failedLoginUpdate(staff);
        await this.prisma.staffUser.update({ where: { id: staff.id }, data: update });
        await this.audit.log({ action: update.lockedUntil ? 'staff.login_locked' : 'staff.login_failed', entityType: 'StaffUser', entityId: staff.id });
      }
      throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: 'Email hoặc mật khẩu không đúng' });
    }
    RequestContext.setActor({ type: 'STAFF', id: staff.id });
    const tokens = await this.tokens.issue('STAFF', staff.id);
    this.tokens.setCookies(res, 'STAFF', tokens);
    await this.prisma.staffUser.update({ where: { id: staff.id }, data: successfulLoginUpdate() });
    await this.audit.log({ action: 'staff.login', entityType: 'StaffUser', entityId: staff.id });
    return {
      accessToken: tokens.accessToken,
      user: { id: staff.id, email: staff.email, fullName: staff.fullName, role: staff.role.code, permissions: staff.role.permissions },
    };
  }

  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { tokens } = await this.tokens.rotate('STAFF', req.cookies?.[COOKIE.staffRefresh] ?? req.body?.refreshToken);
    this.tokens.setCookies(res, 'STAFF', tokens);
    return { accessToken: tokens.accessToken };
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.tokens.revoke(req.cookies?.[COOKIE.staffRefresh]);
    this.tokens.clearCookies(res, 'STAFF');
  }

  @Get('me')
  @UseGuards(StaffAuthGuard)
  me(@CurrentStaff() staff: StaffPrincipal) {
    return staff;
  }

  @Post('change-password')
  @HttpCode(200)
  @UseGuards(StaffAuthGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiZodBody(staffChangePasswordSchema)
  async changePassword(@CurrentStaff() me: StaffPrincipal, @ZBody(staffChangePasswordSchema) body: StaffChangePasswordInput, @Res({ passthrough: true }) res: Response) {
    const staff = await this.prisma.staffUser.findUniqueOrThrow({ where: { id: me.id } });
    if (!(await verifyPassword(staff.passwordHash, body.currentPassword))) {
      throw new BadRequestException({ code: 'WRONG_PASSWORD', message: 'Mật khẩu hiện tại không đúng' });
    }
    await this.prisma.staffUser.update({ where: { id: me.id }, data: { passwordHash: await hashPassword(body.newPassword), passwordChangedAt: new Date() } });
    // Sign out every other device; this one gets a fresh session.
    await this.tokens.revokeAll('STAFF', me.id);
    this.tokens.setCookies(res, 'STAFF', await this.tokens.issue('STAFF', me.id));
    await this.audit.log({ action: 'staff.change_password', entityType: 'StaffUser', entityId: me.id });
    return { ok: true };
  }
}

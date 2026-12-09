import { BadRequestException, ConflictException, Controller, Get, HttpCode, Patch, Post, Req, Res, UnauthorizedException, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { loginSchema, LoginInput, registerSchema, RegisterInput, vnPhone } from '@b2b/shared';
import { PrismaService } from '../../prisma/prisma.service.js';
import { ApiZodBody, ZBody } from '../../common/pipes/zod.pipe.js';
import { CustomerAuthGuard } from '../../common/guards/customer-auth.guard.js';
import { CurrentCustomer, CustomerPrincipal } from '../../common/decorators/auth.decorators.js';
import { randomToken, sha256 } from '../../common/utils/crypto.js';
import { env } from '../../config/env.js';
import { escapeHtml, layout, MailService } from '../notifications/mail.service.js';
import { TokenService } from './token.service.js';
import { COOKIE } from './token.util.js';
import { dummyHash, hashPassword, verifyPassword } from './password.js';

const forgotSchema = z.object({ email: z.string().trim().toLowerCase().email() });
const resetSchema = z.object({ token: z.string().min(10), password: z.string().min(8).max(128) });
const verifySchema = z.object({ token: z.string().min(10) });
const profileSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  phone: vnPhone.optional(),
  companyName: z.string().trim().max(200).nullish(),
  taxCode: z.string().trim().max(20).nullish(),
  address: z.string().trim().max(300).nullish(),
  ward: z.string().trim().max(100).nullish(),
  district: z.string().trim().max(100).nullish(),
  province: z.string().trim().max(100).nullish(),
});
const changePasswordSchema = z.object({ currentPassword: z.string().min(1), newPassword: z.string().min(8).max(128) });

const PROFILE_SELECT = {
  id: true, email: true, fullName: true, phone: true, companyName: true, taxCode: true,
  address: true, ward: true, district: true, province: true, emailVerifiedAt: true, createdAt: true,
} as const;

@ApiTags('store/auth')
@Controller('store/auth')
export class CustomerAuthController {
  constructor(private readonly prisma: PrismaService, private readonly tokens: TokenService, private readonly mail: MailService) {}

  @Post('register')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiZodBody(registerSchema)
  async register(@ZBody(registerSchema) body: RegisterInput, @Res({ passthrough: true }) res: Response) {
    const existing = await this.prisma.customer.findUnique({ where: { email: body.email } });
    if (existing?.passwordHash) throw new ConflictException({ code: 'EMAIL_TAKEN', message: 'Email đã được đăng ký' });
    const data = {
      email: body.email,
      fullName: body.fullName,
      phone: body.phone,
      companyName: body.companyName,
      passwordHash: await hashPassword(body.password),
      type: 'CUSTOMER' as const,
      source: 'register',
    };
    // A lead created by a guest order with the same email is upgraded to an account.
    const customer = existing
      ? await this.prisma.customer.update({ where: { id: existing.id }, data })
      : await this.prisma.customer.create({ data });
    await this.sendVerification(customer.id, customer.email!, customer.fullName);
    const tokens = await this.tokens.issue('CUSTOMER', customer.id);
    this.tokens.setCookies(res, 'CUSTOMER', tokens);
    return { accessToken: tokens.accessToken, user: { id: customer.id, email: customer.email, fullName: customer.fullName } };
  }

  @Post('login')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiZodBody(loginSchema)
  async login(@ZBody(loginSchema) body: LoginInput, @Res({ passthrough: true }) res: Response) {
    const c = await this.prisma.customer.findFirst({ where: { email: body.email, deletedAt: null } });
    const ok = await verifyPassword(c?.passwordHash ?? (await dummyHash()), body.password);
    if (!c || !c.passwordHash || !ok || !c.isActive) {
      throw new UnauthorizedException({ code: 'INVALID_CREDENTIALS', message: 'Email hoặc mật khẩu không đúng' });
    }
    const tokens = await this.tokens.issue('CUSTOMER', c.id);
    this.tokens.setCookies(res, 'CUSTOMER', tokens);
    await this.prisma.customer.update({ where: { id: c.id }, data: { lastLoginAt: new Date() } });
    return { accessToken: tokens.accessToken, user: { id: c.id, email: c.email, fullName: c.fullName } };
  }

  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { tokens } = await this.tokens.rotate('CUSTOMER', req.cookies?.[COOKIE.customerRefresh] ?? req.body?.refreshToken);
    this.tokens.setCookies(res, 'CUSTOMER', tokens);
    return { accessToken: tokens.accessToken };
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.tokens.revoke(req.cookies?.[COOKIE.customerRefresh]);
    this.tokens.clearCookies(res, 'CUSTOMER');
  }

  @Post('verify-email')
  @HttpCode(200)
  async verifyEmail(@ZBody(verifySchema) body: z.infer<typeof verifySchema>) {
    const t = await this.consumeToken(body.token, 'EMAIL_VERIFY');
    await this.prisma.customer.update({ where: { id: t.customerId }, data: { emailVerifiedAt: new Date() } });
    return { ok: true };
  }

  @Post('forgot-password')
  @HttpCode(200)
  @Throttle({ default: { limit: 3, ttl: 60_000 } })
  async forgot(@ZBody(forgotSchema) body: z.infer<typeof forgotSchema>) {
    const c = await this.prisma.customer.findFirst({ where: { email: body.email, deletedAt: null, isActive: true } });
    if (c?.passwordHash) {
      const token = randomToken();
      await this.prisma.customerToken.create({
        data: { tokenHash: sha256(token), purpose: 'PASSWORD_RESET', customerId: c.id, expiresAt: new Date(Date.now() + 3600_000) },
      });
      const link = `${env().WEB_URL}/dat-lai-mat-khau?token=${token}`;
      this.mail.send({
        to: c.email!,
        subject: 'Đặt lại mật khẩu',
        html: layout('Đặt lại mật khẩu', `<p>Xin chào ${escapeHtml(c.fullName)},</p><p>Nhấn vào liên kết sau để đặt lại mật khẩu (hiệu lực 1 giờ):</p><p><a href="${link}">${link}</a></p>`),
      });
    }
    // Always the same answer – do not reveal which emails exist.
    return { ok: true };
  }

  @Post('reset-password')
  @HttpCode(200)
  async reset(@ZBody(resetSchema) body: z.infer<typeof resetSchema>) {
    const t = await this.consumeToken(body.token, 'PASSWORD_RESET');
    await this.prisma.customer.update({ where: { id: t.customerId }, data: { passwordHash: await hashPassword(body.password) } });
    await this.tokens.revokeAll('CUSTOMER', t.customerId);
    return { ok: true };
  }

  @Get('me')
  @UseGuards(CustomerAuthGuard)
  me(@CurrentCustomer() c: CustomerPrincipal) {
    return this.prisma.customer.findUniqueOrThrow({ where: { id: c.id }, select: PROFILE_SELECT });
  }

  @Patch('me')
  @UseGuards(CustomerAuthGuard)
  @ApiZodBody(profileSchema)
  updateMe(@CurrentCustomer() c: CustomerPrincipal, @ZBody(profileSchema) body: z.infer<typeof profileSchema>) {
    return this.prisma.customer.update({ where: { id: c.id }, data: body, select: PROFILE_SELECT });
  }

  @Post('change-password')
  @HttpCode(200)
  @UseGuards(CustomerAuthGuard)
  async changePassword(@CurrentCustomer() c: CustomerPrincipal, @ZBody(changePasswordSchema) body: z.infer<typeof changePasswordSchema>) {
    const customer = await this.prisma.customer.findUniqueOrThrow({ where: { id: c.id } });
    if (!customer.passwordHash || !(await verifyPassword(customer.passwordHash, body.currentPassword))) {
      throw new BadRequestException({ code: 'WRONG_PASSWORD', message: 'Mật khẩu hiện tại không đúng' });
    }
    await this.prisma.customer.update({ where: { id: c.id }, data: { passwordHash: await hashPassword(body.newPassword) } });
    return { ok: true };
  }

  private async sendVerification(customerId: string, email: string, name: string) {
    const token = randomToken();
    await this.prisma.customerToken.create({
      data: { tokenHash: sha256(token), purpose: 'EMAIL_VERIFY', customerId, expiresAt: new Date(Date.now() + 3 * 86_400_000) },
    });
    const link = `${env().WEB_URL}/xac-thuc-email?token=${token}`;
    this.mail.send({
      to: email,
      subject: 'Xác thực email tài khoản',
      html: layout('Chào mừng bạn!', `<p>Xin chào ${escapeHtml(name)},</p><p>Vui lòng xác thực email của bạn:</p><p><a href="${link}">${link}</a></p>`),
    });
  }

  private async consumeToken(token: string, purpose: 'EMAIL_VERIFY' | 'PASSWORD_RESET') {
    const t = await this.prisma.customerToken.findUnique({ where: { tokenHash: sha256(token) } });
    if (!t || t.purpose !== purpose || t.usedAt || t.expiresAt < new Date()) {
      throw new BadRequestException({ code: 'INVALID_TOKEN', message: 'Liên kết không hợp lệ hoặc đã hết hạn' });
    }
    await this.prisma.customerToken.update({ where: { id: t.id }, data: { usedAt: new Date() } });
    return t;
  }
}

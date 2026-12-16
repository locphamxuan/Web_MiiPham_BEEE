import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import type { CookieOptions, Response } from 'express';
import { PrismaService } from '../../prisma/prisma.service.js';
import { env } from '../../config/env.js';
import { randomToken, sha256 } from '../../common/utils/crypto.js';
import { RequestContext } from '../../common/context/request-context.js';
import { COOKIE } from './token.util.js';

type Subject = 'STAFF' | 'CUSTOMER';

@Injectable()
export class TokenService {
  constructor(private readonly jwt: JwtService, private readonly prisma: PrismaService) {}

  async issue(subjectType: Subject, subjectId: string) {
    const accessToken = await this.jwt.signAsync({ sub: subjectId, typ: subjectType === 'STAFF' ? 'staff' : 'customer' });
    const refreshToken = randomToken(48);
    const ctx = RequestContext.get();
    await this.prisma.refreshToken.create({
      data: {
        tokenHash: sha256(refreshToken),
        subjectType,
        subjectId,
        expiresAt: new Date(Date.now() + env().JWT_REFRESH_TTL_DAYS * 86_400_000),
        userAgent: ctx.userAgent?.slice(0, 300),
        ip: ctx.ip,
      },
    });
    return { accessToken, refreshToken };
  }

  /** Rotates a refresh token. Reuse of a revoked token revokes every session of the subject. */
  async rotate(subjectType: Subject, refreshToken: string | undefined) {
    if (!refreshToken) throw new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Vui lòng đăng nhập' });
    const record = await this.prisma.refreshToken.findUnique({ where: { tokenHash: sha256(refreshToken) } });
    if (!record || record.subjectType !== subjectType) {
      throw new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Vui lòng đăng nhập' });
    }
    if (record.revokedAt) {
      await this.revokeAll(subjectType, record.subjectId);
      throw new UnauthorizedException({ code: 'TOKEN_REUSED', message: 'Phiên đăng nhập không hợp lệ, vui lòng đăng nhập lại' });
    }
    if (record.expiresAt < new Date()) throw new UnauthorizedException({ code: 'TOKEN_EXPIRED', message: 'Phiên đăng nhập đã hết hạn' });
    const revoked = await this.prisma.refreshToken.updateMany({
      where: { id: record.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (revoked.count === 0) throw new UnauthorizedException({ code: 'TOKEN_REUSED', message: 'Phiên đăng nhập không hợp lệ' });
    return { subjectId: record.subjectId, tokens: await this.issue(subjectType, record.subjectId) };
  }

  async revoke(refreshToken: string | undefined) {
    if (!refreshToken) return;
    await this.prisma.refreshToken.updateMany({ where: { tokenHash: sha256(refreshToken), revokedAt: null }, data: { revokedAt: new Date() } });
  }

  async revokeAll(subjectType: Subject, subjectId: string) {
    await this.prisma.refreshToken.updateMany({ where: { subjectType, subjectId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  setCookies(res: Response, subjectType: Subject, tokens: { accessToken: string; refreshToken: string }) {
    const names = subjectType === 'STAFF' ? [COOKIE.staffAccess, COOKIE.staffRefresh] : [COOKIE.customerAccess, COOKIE.customerRefresh];
    const base: CookieOptions = { httpOnly: true, sameSite: 'lax', secure: env().NODE_ENV === 'production', path: '/' };
    res.cookie(names[0]!, tokens.accessToken, { ...base, maxAge: 24 * 3600 * 1000 });
    res.cookie(names[1]!, tokens.refreshToken, {
      ...base,
      path: subjectType === 'STAFF' ? '/api/v1/admin/auth' : '/api/v1/store/auth',
      maxAge: env().JWT_REFRESH_TTL_DAYS * 86_400_000,
    });
  }

  clearCookies(res: Response, subjectType: Subject) {
    if (subjectType === 'STAFF') {
      res.clearCookie(COOKIE.staffAccess, { path: '/' });
      res.clearCookie(COOKIE.staffRefresh, { path: '/api/v1/admin/auth' });
    } else {
      res.clearCookie(COOKIE.customerAccess, { path: '/' });
      res.clearCookie(COOKIE.customerRefresh, { path: '/api/v1/store/auth' });
    }
  }
}

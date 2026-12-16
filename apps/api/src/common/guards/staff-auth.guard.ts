import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../../prisma/prisma.service.js';
import { PERMISSIONS_KEY, StaffPrincipal } from '../decorators/auth.decorators.js';
import { COOKIE, extractToken } from '../../modules/auth/token.util.js';
import { RequestContext } from '../context/request-context.js';
import { issuedBeforeRevocation } from '../../modules/auth/login-protection.js';

interface AccessPayload {
  sub: string;
  typ: 'staff' | 'customer';
  iat: number;
}

@Injectable()
export class StaffAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest();
    const token = extractToken(req, COOKIE.staffAccess);
    if (!token) throw new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Vui lòng đăng nhập' });

    let payload: AccessPayload;
    try {
      payload = await this.jwt.verifyAsync<AccessPayload>(token);
    } catch {
      throw new UnauthorizedException({ code: 'TOKEN_EXPIRED', message: 'Phiên đăng nhập đã hết hạn' });
    }
    if (payload.typ !== 'staff') throw new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Vui lòng đăng nhập' });

    const staff = await this.prisma.staffUser.findFirst({
      where: { id: payload.sub, isActive: true, deletedAt: null },
      include: { role: true },
    });
    if (!staff) throw new UnauthorizedException({ code: 'ACCOUNT_DISABLED', message: 'Tài khoản không còn hoạt động' });
    // Password changes/resets invalidate access tokens issued earlier (refresh tokens are revoked separately).
    if (issuedBeforeRevocation(payload.iat, staff.passwordChangedAt)) {
      throw new UnauthorizedException({ code: 'TOKEN_EXPIRED', message: 'Phiên đăng nhập đã hết hạn' });
    }

    const principal: StaffPrincipal = {
      id: staff.id,
      email: staff.email,
      fullName: staff.fullName,
      roleCode: staff.role.code,
      permissions: staff.role.permissions,
    };
    req.staff = principal;
    RequestContext.setActor({ type: 'STAFF', id: staff.id });

    const required = this.reflector.getAllAndOverride<string[]>(PERMISSIONS_KEY, [ctx.getHandler(), ctx.getClass()]) ?? [];
    const missing = required.filter((p) => !principal.permissions.includes(p));
    if (missing.length) throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Bạn không có quyền thực hiện thao tác này', missing });
    return true;
  }
}

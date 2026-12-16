import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../../prisma/prisma.service.js';
import { COOKIE, extractToken } from '../../modules/auth/token.util.js';
import { RequestContext } from '../context/request-context.js';
import type { CustomerPrincipal } from '../decorators/auth.decorators.js';
import { issuedBeforeRevocation } from '../../modules/auth/login-protection.js';

async function resolveCustomer(jwt: JwtService, prisma: PrismaService, req: any): Promise<CustomerPrincipal | null> {
  const token = extractToken(req, COOKIE.customerAccess);
  if (!token) return null;
  try {
    const payload = await jwt.verifyAsync<{ sub: string; typ: string; iat: number }>(token);
    if (payload.typ !== 'customer') return null;
    const c = await prisma.customer.findFirst({ where: { id: payload.sub, isActive: true, deletedAt: null } });
    if (!c || !c.passwordHash || issuedBeforeRevocation(payload.iat, c.passwordChangedAt)) return null;
    return { id: c.id, email: c.email, fullName: c.fullName };
  } catch {
    return null;
  }
}

@Injectable()
export class CustomerAuthGuard implements CanActivate {
  constructor(private readonly jwt: JwtService, private readonly prisma: PrismaService) {}
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest();
    const customer = await resolveCustomer(this.jwt, this.prisma, req);
    if (!customer) throw new UnauthorizedException({ code: 'UNAUTHENTICATED', message: 'Vui lòng đăng nhập' });
    req.customer = customer;
    RequestContext.setActor({ type: 'CUSTOMER', id: customer.id });
    return true;
  }
}

/** Attaches the customer when logged in, never rejects (guest checkout). */
@Injectable()
export class OptionalCustomerGuard implements CanActivate {
  constructor(private readonly jwt: JwtService, private readonly prisma: PrismaService) {}
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest();
    const customer = await resolveCustomer(this.jwt, this.prisma, req);
    if (customer) {
      req.customer = customer;
      RequestContext.setActor({ type: 'CUSTOMER', id: customer.id });
    }
    return true;
  }
}

import { Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Permission, vnPhone } from '@b2b/shared';
import { StaffAuthGuard } from '../../common/guards/staff-auth.guard.js';
import { RequirePermissions } from '../../common/decorators/auth.decorators.js';
import { ApiZodBody, toPatch, ZBody, ZQuery } from '../../common/pipes/zod.pipe.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { TokenService } from '../auth/token.service.js';
import { paginate, skipTake } from '../../common/utils/pagination.js';
import { Prisma } from '../../generated/prisma/client.js';

const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().max(100).optional(),
  type: z.enum(['LEAD', 'CUSTOMER']).optional(),
  hasAccount: z.enum(['true', 'false']).optional(),
});
const customerSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  phone: vnPhone,
  email: z.string().trim().toLowerCase().email().nullish(),
  companyName: z.string().trim().max(200).nullish(),
  taxCode: z.string().trim().max(20).nullish(),
  address: z.string().trim().max(300).nullish(),
  ward: z.string().trim().max(100).nullish(),
  district: z.string().trim().max(100).nullish(),
  province: z.string().trim().max(100).nullish(),
  type: z.enum(['LEAD', 'CUSTOMER']).default('LEAD'),
  source: z.string().trim().max(50).nullish(),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  internalNote: z.string().trim().max(5000).nullish(),
  isActive: z.boolean().default(true),
});

const SAFE_SELECT = {
  id: true, type: true, fullName: true, phone: true, email: true, companyName: true, taxCode: true, address: true, ward: true,
  district: true, province: true, source: true, tags: true, internalNote: true, isActive: true, emailVerifiedAt: true,
  lastLoginAt: true, createdAt: true, updatedAt: true, passwordHash: true,
} satisfies Prisma.CustomerSelect;

const strip = <T extends { passwordHash: string | null }>({ passwordHash, ...c }: T) => ({ ...c, hasAccount: !!passwordHash });

@ApiTags('admin/customers')
@Controller('admin/customers')
@UseGuards(StaffAuthGuard)
export class AdminCustomersController {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly tokens: TokenService) {}

  @Get()
  @RequirePermissions(Permission.CustomerRead)
  async list(@ZQuery(listQuery) q: z.infer<typeof listQuery>) {
    const where: Prisma.CustomerWhereInput = {
      deletedAt: null,
      type: q.type,
      ...(q.hasAccount ? { passwordHash: q.hasAccount === 'true' ? { not: null } : null } : {}),
      ...(q.q
        ? { OR: [{ fullName: { contains: q.q, mode: 'insensitive' } }, { phone: { contains: q.q } }, { email: { contains: q.q, mode: 'insensitive' } }, { companyName: { contains: q.q, mode: 'insensitive' } }] }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.customer.findMany({ where, orderBy: { createdAt: 'desc' }, ...skipTake(q.page, q.pageSize), select: { ...SAFE_SELECT, _count: { select: { orders: true, rfqs: true } } } }),
      this.prisma.customer.count({ where }),
    ]);
    return paginate(items.map(strip), total, q.page, q.pageSize);
  }

  @Get(':id')
  @RequirePermissions(Permission.CustomerRead)
  async get(@Param('id') id: string) {
    const c = await this.prisma.customer.findFirstOrThrow({
      where: { id, deletedAt: null },
      select: {
        ...SAFE_SELECT,
        orders: { orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, code: true, status: true, paymentStatus: true, total: true, createdAt: true } },
        rfqs: { orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, code: true, status: true, createdAt: true } },
      },
    });
    const revenue = await this.prisma.order.aggregate({ where: { customerId: id, status: { not: 'CANCELLED' } }, _sum: { total: true }, _count: true });
    return { ...strip(c), stats: { orderCount: revenue._count, totalValue: revenue._sum.total ?? 0n } };
  }

  @Post()
  @RequirePermissions(Permission.CustomerWrite)
  @ApiZodBody(customerSchema)
  async create(@ZBody(customerSchema) body: z.infer<typeof customerSchema>) {
    const c = await this.prisma.customer.create({ data: { ...body, source: body.source ?? 'admin' }, select: SAFE_SELECT });
    await this.audit.log({ action: 'customer.create', entityType: 'Customer', entityId: c.id, after: strip(c) });
    return strip(c);
  }

  @Patch(':id')
  @RequirePermissions(Permission.CustomerWrite)
  async update(@Param('id') id: string, @ZBody(toPatch(customerSchema)) body: Partial<z.infer<typeof customerSchema>>) {
    const before = await this.prisma.customer.findFirstOrThrow({ where: { id, deletedAt: null }, select: SAFE_SELECT });
    const c = await this.prisma.customer.update({ where: { id }, data: body, select: SAFE_SELECT });
    if (body.isActive === false) await this.tokens.revokeAll('CUSTOMER', id);
    await this.audit.log({ action: 'customer.update', entityType: 'Customer', entityId: id, before: strip(before), after: strip(c) });
    return strip(c);
  }
}

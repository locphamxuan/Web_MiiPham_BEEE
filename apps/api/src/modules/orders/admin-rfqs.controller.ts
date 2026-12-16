import { Controller, Get, HttpCode, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Permission, shippingAddressSchema, vnPhone } from '@b2b/shared';
import { StaffAuthGuard } from '../../common/guards/staff-auth.guard.js';
import { CurrentStaff, RequirePermissions, StaffPrincipal } from '../../common/decorators/auth.decorators.js';
import { ApiZodBody, ZBody, ZQuery } from '../../common/pipes/zod.pipe.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { paginate, skipTake } from '../../common/utils/pagination.js';
import { Prisma } from '../../generated/prisma/client.js';
import { RFQ_DETAIL_INCLUDE, RfqService } from './rfq.service.js';

const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().max(100).optional(),
  status: z.enum(['NEW', 'REVIEWING', 'QUOTED', 'CUSTOMER_CONFIRMED', 'CONVERTED_TO_ORDER', 'REJECTED', 'CLOSED']).optional(),
  assignedToId: z.string().optional(),
});
const statusSchema = z.object({ status: z.enum(['REVIEWING', 'REJECTED', 'CLOSED']), note: z.string().trim().max(500).optional() });
const updateSchema = z.object({ assignedToId: z.string().nullish(), internalNote: z.string().trim().max(5000).nullish() });
const quoteSchema = z.object({
  validUntil: z.coerce.date(),
  shippingFee: z.number().int().nonnegative().default(0),
  note: z.string().trim().max(2000).optional(),
  terms: z.string().trim().max(5000).optional(),
  items: z.array(z.object({ variantId: z.string(), qty: z.number().int().positive(), unitPrice: z.number().int().nonnegative() })).min(1).max(200),
});
const convertSchema = z.object({
  quoteId: z.string(),
  contact: z.object({ fullName: z.string().trim().min(2).max(120), phone: vnPhone, email: z.string().trim().email().nullish() }),
  shipping: shippingAddressSchema,
  paymentMethod: z.enum(['BANK_TRANSFER', 'COD']),
  note: z.string().trim().max(1000).optional(),
});

@ApiTags('admin/rfqs')
@Controller('admin')
@UseGuards(StaffAuthGuard)
export class AdminRfqsController {
  constructor(private readonly prisma: PrismaService, private readonly rfqs: RfqService, private readonly audit: AuditService) {}

  @Get('rfqs')
  @RequirePermissions(Permission.RfqRead)
  async list(@ZQuery(listQuery) q: z.infer<typeof listQuery>) {
    const where: Prisma.RfqWhereInput = {
      status: q.status,
      assignedToId: q.assignedToId,
      ...(q.q
        ? { OR: [{ code: { contains: q.q, mode: 'insensitive' } }, { phone: { contains: q.q } }, { fullName: { contains: q.q, mode: 'insensitive' } }, { companyName: { contains: q.q, mode: 'insensitive' } }] }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.rfq.findMany({ where, orderBy: { createdAt: 'desc' }, ...skipTake(q.page, q.pageSize), include: { _count: { select: { items: true } }, assignedTo: { select: { fullName: true } } } }),
      this.prisma.rfq.count({ where }),
    ]);
    return paginate(items, total, q.page, q.pageSize);
  }

  @Get('rfqs/:id')
  @RequirePermissions(Permission.RfqRead)
  async get(@Param('id') id: string) {
    const [rfq, history] = await Promise.all([
      this.prisma.rfq.findUniqueOrThrow({ where: { id }, include: RFQ_DETAIL_INCLUDE }),
      this.prisma.statusHistory.findMany({ where: { entityType: 'Rfq', entityId: id }, orderBy: { createdAt: 'asc' } }),
    ]);
    return { ...rfq, history };
  }

  @Get('rfqs/:id/quote-suggestion')
  @RequirePermissions(Permission.RfqRead)
  suggestion(@Param('id') id: string) {
    return this.rfqs.suggestQuote(id);
  }

  @Patch('rfqs/:id')
  @RequirePermissions(Permission.RfqWrite)
  async update(@Param('id') id: string, @ZBody(updateSchema) body: z.infer<typeof updateSchema>) {
    const r = await this.prisma.rfq.update({ where: { id }, data: body, include: RFQ_DETAIL_INCLUDE });
    await this.audit.log({ action: 'rfq.update', entityType: 'Rfq', entityId: id, after: body });
    return r;
  }

  @Post('rfqs/:id/status')
  @HttpCode(200)
  @RequirePermissions(Permission.RfqWrite)
  status(@Param('id') id: string, @ZBody(statusSchema) body: z.infer<typeof statusSchema>) {
    return this.rfqs.changeStatus(id, body.status, body.note);
  }

  @Post('rfqs/:id/quotes')
  @RequirePermissions(Permission.RfqWrite)
  @ApiZodBody(quoteSchema)
  createQuote(@Param('id') id: string, @ZBody(quoteSchema) body: z.infer<typeof quoteSchema>, @CurrentStaff() staff: StaffPrincipal) {
    return this.rfqs.createQuote(id, body, staff.id);
  }

  @Post('quotes/:id/send')
  @HttpCode(200)
  @RequirePermissions(Permission.RfqWrite)
  send(@Param('id') id: string) {
    return this.rfqs.sendQuote(id);
  }

  @Post('rfqs/:id/convert')
  @RequirePermissions(Permission.RfqWrite, Permission.OrderWrite)
  @ApiZodBody(convertSchema)
  convert(@Param('id') id: string, @ZBody(convertSchema) body: z.infer<typeof convertSchema>) {
    return this.rfqs.convertByAdmin(id, body.quoteId, { ...body.contact, ...body.shipping }, body.paymentMethod, body.note);
  }
}

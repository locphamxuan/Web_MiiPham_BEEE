import { Controller, Delete, Get, HttpCode, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Permission } from '@b2b/shared';
import { StaffAuthGuard } from '../../common/guards/staff-auth.guard.js';
import { CurrentStaff, RequirePermissions, StaffPrincipal } from '../../common/decorators/auth.decorators.js';
import { ApiZodBody, ZBody, ZQuery } from '../../common/pipes/zod.pipe.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { paginate, skipTake } from '../../common/utils/pagination.js';
import { Prisma } from '../../generated/prisma/client.js';
import { OrdersService, ORDER_DETAIL_INCLUDE } from './orders.service.js';

const orderStatuses = ['PENDING_CONFIRMATION', 'CONFIRMED', 'PREPARING', 'SHIPPED', 'COMPLETED', 'CANCELLED'] as const;
const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().max(100).optional(),
  status: z.enum(orderStatuses).optional(),
  paymentStatus: z.enum(['UNPAID', 'PARTIALLY_PAID', 'PAID']).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  customerId: z.string().optional(),
});
const confirmSchema = z.object({
  shippingFee: z.number().int().nonnegative().max(1_000_000_000),
  discount: z.number().int().nonnegative().max(10_000_000_000).default(0),
  note: z.string().trim().max(500).optional(),
});
const statusSchema = z.object({
  status: z.enum(['PREPARING', 'SHIPPED', 'COMPLETED', 'CANCELLED']),
  note: z.string().trim().max(500).optional(),
  carrier: z.string().trim().max(100).optional(),
  trackingCode: z.string().trim().max(100).optional(),
  cancelReason: z.string().trim().max(500).optional(),
});
const paymentSchema = z.object({
  amount: z.number().int().positive().max(100_000_000_000),
  method: z.enum(['BANK_TRANSFER', 'COD']),
  reference: z.string().trim().max(100).optional(),
  note: z.string().trim().max(500).optional(),
  paidAt: z.coerce.date().optional(),
});
const updateSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  phone: z.string().trim().max(20).optional(),
  email: z.string().trim().email().nullish(),
  companyName: z.string().trim().max(200).nullish(),
  taxCode: z.string().trim().max(20).nullish(),
  address: z.string().trim().min(5).max(300).optional(),
  ward: z.string().trim().max(100).nullish(),
  district: z.string().trim().max(100).nullish(),
  province: z.string().trim().max(100).optional(),
  internalNote: z.string().trim().max(5000).nullish(),
  carrier: z.string().trim().max(100).nullish(),
  trackingCode: z.string().trim().max(100).nullish(),
});

@ApiTags('admin/orders')
@Controller('admin/orders')
@UseGuards(StaffAuthGuard)
export class AdminOrdersController {
  constructor(private readonly prisma: PrismaService, private readonly orders: OrdersService) {}

  @Get()
  @RequirePermissions(Permission.OrderRead)
  async list(@ZQuery(listQuery) q: z.infer<typeof listQuery>) {
    const where: Prisma.OrderWhereInput = {
      status: q.status,
      paymentStatus: q.paymentStatus,
      customerId: q.customerId,
      createdAt: q.from || q.to ? { gte: q.from, lte: q.to } : undefined,
      ...(q.q
        ? { OR: [{ code: { contains: q.q, mode: 'insensitive' } }, { phone: { contains: q.q } }, { fullName: { contains: q.q, mode: 'insensitive' } }, { companyName: { contains: q.q, mode: 'insensitive' } }] }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.order.findMany({ where, orderBy: { createdAt: 'desc' }, ...skipTake(q.page, q.pageSize), include: { _count: { select: { items: true } } } }),
      this.prisma.order.count({ where }),
    ]);
    return paginate(items, total, q.page, q.pageSize);
  }

  @Get(':id')
  @RequirePermissions(Permission.OrderRead)
  async get(@Param('id') id: string) {
    const [order, history] = await Promise.all([
      this.prisma.order.findUniqueOrThrow({ where: { id }, include: ORDER_DETAIL_INCLUDE }),
      this.prisma.statusHistory.findMany({ where: { entityType: 'Order', entityId: id }, orderBy: { createdAt: 'asc' } }),
    ]);
    return { ...order, history };
  }

  @Post(':id/confirm')
  @HttpCode(200)
  @RequirePermissions(Permission.OrderWrite)
  @ApiZodBody(confirmSchema)
  confirm(@Param('id') id: string, @ZBody(confirmSchema) body: z.infer<typeof confirmSchema>) {
    return this.orders.confirm(id, body);
  }

  @Post(':id/status')
  @HttpCode(200)
  @RequirePermissions(Permission.OrderFulfill)
  @ApiZodBody(statusSchema)
  status(@Param('id') id: string, @ZBody(statusSchema) body: z.infer<typeof statusSchema>) {
    return this.orders.changeStatus(id, body.status, body);
  }

  @Patch(':id')
  @RequirePermissions(Permission.OrderWrite)
  update(@Param('id') id: string, @ZBody(updateSchema) body: z.infer<typeof updateSchema>) {
    return this.orders.updateInfo(id, body);
  }

  @Post(':id/payments')
  @RequirePermissions(Permission.PaymentWrite)
  @ApiZodBody(paymentSchema)
  addPayment(@Param('id') id: string, @ZBody(paymentSchema) body: z.infer<typeof paymentSchema>, @CurrentStaff() staff: StaffPrincipal) {
    return this.orders.addPayment(id, body, staff.id);
  }

  @Delete(':id/payments/:paymentId')
  @RequirePermissions(Permission.PaymentWrite)
  removePayment(@Param('id') id: string, @Param('paymentId') paymentId: string) {
    return this.orders.removePayment(id, paymentId);
  }
}

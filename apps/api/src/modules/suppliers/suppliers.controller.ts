import { Controller, Delete, Get, HttpCode, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Permission } from '@b2b/shared';
import { StaffAuthGuard } from '../../common/guards/staff-auth.guard.js';
import { RequirePermissions } from '../../common/decorators/auth.decorators.js';
import { ApiZodBody, toPatch, ZBody, ZQuery } from '../../common/pipes/zod.pipe.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { paginate, skipTake } from '../../common/utils/pagination.js';

const optStr = (max: number) => z.string().trim().max(max).nullish();
const supplierSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]+$/).min(2).max(30),
  name: z.string().trim().min(2).max(200),
  contactName: optStr(120),
  phone: optStr(30),
  email: z.string().trim().email().max(200).nullish().or(z.literal('')),
  address: optStr(300),
  taxCode: optStr(20),
  note: optStr(2000),
  isActive: z.boolean().default(true),
});
const supplyItemSchema = z.object({
  variantId: z.string().min(1),
  supplierSku: optStr(64),
  costPrice: z.number().int().nonnegative(),
  moq: z.number().int().positive().default(1),
  leadTimeDays: z.number().int().nonnegative().nullish(),
  isPreferred: z.boolean().default(false),
  note: optStr(1000),
});
const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().max(100).optional(),
});

/** ADM-07: supplier data is internal – never exposed through store APIs (BR-05). */
@ApiTags('admin/suppliers')
@Controller('admin')
@UseGuards(StaffAuthGuard)
export class SuppliersController {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  @Get('suppliers')
  @RequirePermissions(Permission.SupplierRead)
  async list(@ZQuery(listQuery) q: z.infer<typeof listQuery>) {
    const where = {
      deletedAt: null,
      ...(q.q ? { OR: [{ name: { contains: q.q, mode: 'insensitive' as const } }, { code: { contains: q.q, mode: 'insensitive' as const } }] } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.supplier.findMany({ where, orderBy: { name: 'asc' }, ...skipTake(q.page, q.pageSize), include: { _count: { select: { supplyItems: true } } } }),
      this.prisma.supplier.count({ where }),
    ]);
    return paginate(items, total, q.page, q.pageSize);
  }

  @Get('suppliers/:id')
  @RequirePermissions(Permission.SupplierRead, Permission.CostView)
  get(@Param('id') id: string) {
    return this.prisma.supplier.findFirstOrThrow({
      where: { id, deletedAt: null },
      include: {
        supplyItems: {
          include: { variant: { select: { id: true, sku: true, name: true, basePrice: true, product: { select: { id: true, name: true } } } } },
          orderBy: { createdAt: 'desc' },
        },
      },
    });
  }

  @Post('suppliers')
  @RequirePermissions(Permission.SupplierWrite)
  @ApiZodBody(supplierSchema)
  async create(@ZBody(supplierSchema) body: z.infer<typeof supplierSchema>) {
    const s = await this.prisma.supplier.create({ data: { ...body, email: body.email || null } });
    await this.audit.log({ action: 'supplier.create', entityType: 'Supplier', entityId: s.id, after: s });
    return s;
  }

  @Patch('suppliers/:id')
  @RequirePermissions(Permission.SupplierWrite)
  async update(@Param('id') id: string, @ZBody(toPatch(supplierSchema)) body: Partial<z.infer<typeof supplierSchema>>) {
    const s = await this.prisma.supplier.update({ where: { id }, data: { ...body, email: body.email === '' ? null : body.email } });
    await this.audit.log({ action: 'supplier.update', entityType: 'Supplier', entityId: id, after: s });
    return s;
  }

  @Delete('suppliers/:id')
  @HttpCode(204)
  @RequirePermissions(Permission.SupplierWrite)
  async remove(@Param('id') id: string) {
    const s = await this.prisma.supplier.findFirstOrThrow({ where: { id, deletedAt: null } });
    await this.prisma.supplier.update({ where: { id }, data: { deletedAt: new Date(), isActive: false, code: `${s.code}~DEL~${Date.now()}` } });
    await this.audit.log({ action: 'supplier.delete', entityType: 'Supplier', entityId: id });
  }

  @Post('suppliers/:id/items')
  @RequirePermissions(Permission.SupplierWrite, Permission.CostView)
  @ApiZodBody(supplyItemSchema)
  async addItem(@Param('id') supplierId: string, @ZBody(supplyItemSchema) body: z.infer<typeof supplyItemSchema>) {
    const item = await this.prisma.supplyItem.create({ data: { ...body, supplierId } });
    await this.audit.log({ action: 'supply_item.create', entityType: 'SupplyItem', entityId: item.id, after: item });
    return item;
  }

  @Patch('supply-items/:id')
  @RequirePermissions(Permission.SupplierWrite, Permission.CostView)
  async updateItem(@Param('id') id: string, @ZBody(toPatch(supplyItemSchema.omit({ variantId: true }))) body: Record<string, unknown>) {
    const before = await this.prisma.supplyItem.findUniqueOrThrow({ where: { id } });
    const item = await this.prisma.supplyItem.update({ where: { id }, data: body });
    await this.audit.log({ action: 'supply_item.update', entityType: 'SupplyItem', entityId: id, before, after: item });
    return item;
  }

  @Delete('supply-items/:id')
  @HttpCode(204)
  @RequirePermissions(Permission.SupplierWrite)
  async removeItem(@Param('id') id: string) {
    await this.prisma.supplyItem.delete({ where: { id } });
    await this.audit.log({ action: 'supply_item.delete', entityType: 'SupplyItem', entityId: id });
  }
}

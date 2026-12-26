import { Controller, Delete, Get, HttpCode, Param, Post, Put, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import {
  type GoodsReceiptDecision, goodsReceiptDecisionSchema, type GoodsReceiptInput, goodsReceiptMessageSchema, goodsReceiptSchema, GoodsReceiptStatus, Permission,
} from '@b2b/shared';
import { StaffAuthGuard } from '../../common/guards/staff-auth.guard.js';
import { CurrentStaff, RequirePermissions, StaffPrincipal } from '../../common/decorators/auth.decorators.js';
import { ApiZodBody, ZBody, ZQuery } from '../../common/pipes/zod.pipe.js';
import { GoodsReceiptsService } from './goods-receipts.service.js';

const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().max(100).optional(),
  status: z.enum(Object.values(GoodsReceiptStatus)).optional(),
});
const optionQuery = z.object({ q: z.string().trim().max(100).optional() });

/** Importers declare batches of goods; reviewers approve them into stock or send feedback. */
@ApiTags('admin/goods-receipts')
@Controller('admin/goods-receipts')
@UseGuards(StaffAuthGuard)
export class GoodsReceiptsController {
  constructor(private readonly receipts: GoodsReceiptsService) {}

  @Get()
  @RequirePermissions(Permission.ReceiptRead)
  list(@ZQuery(listQuery) q: z.infer<typeof listQuery>, @CurrentStaff() me: StaffPrincipal) {
    return this.receipts.list(q, me);
  }

  @Get('summary')
  @RequirePermissions(Permission.ReceiptRead)
  summary(@CurrentStaff() me: StaffPrincipal) {
    return this.receipts.summary(me);
  }

  /** Form options: names only, so importers need neither catalog nor supplier permissions. */
  @Get('options/variants')
  @RequirePermissions(Permission.ReceiptWrite)
  variantOptions(@ZQuery(optionQuery) q: z.infer<typeof optionQuery>) {
    return this.receipts.variantOptions(q.q);
  }

  @Get('options/suppliers')
  @RequirePermissions(Permission.ReceiptWrite)
  supplierOptions() {
    return this.receipts.supplierOptions();
  }

  @Get(':id')
  @RequirePermissions(Permission.ReceiptRead)
  get(@Param('id') id: string, @CurrentStaff() me: StaffPrincipal) {
    return this.receipts.get(id, me);
  }

  @Post()
  @RequirePermissions(Permission.ReceiptWrite)
  @ApiZodBody(goodsReceiptSchema)
  create(@ZBody(goodsReceiptSchema) body: GoodsReceiptInput, @CurrentStaff() me: StaffPrincipal) {
    return this.receipts.create(body, me);
  }

  /** Replaces the whole receipt, lines included. */
  @Put(':id')
  @RequirePermissions(Permission.ReceiptWrite)
  @ApiZodBody(goodsReceiptSchema)
  update(@Param('id') id: string, @ZBody(goodsReceiptSchema) body: GoodsReceiptInput, @CurrentStaff() me: StaffPrincipal) {
    return this.receipts.update(id, body, me);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions(Permission.ReceiptWrite)
  remove(@Param('id') id: string, @CurrentStaff() me: StaffPrincipal) {
    return this.receipts.remove(id, me);
  }

  @Post(':id/submit')
  @HttpCode(200)
  @RequirePermissions(Permission.ReceiptWrite)
  submit(@Param('id') id: string, @CurrentStaff() me: StaffPrincipal) {
    return this.receipts.submit(id, me);
  }

  @Post(':id/decision')
  @HttpCode(200)
  @RequirePermissions(Permission.ReceiptApprove, Permission.CostView)
  @ApiZodBody(goodsReceiptDecisionSchema)
  decide(@Param('id') id: string, @ZBody(goodsReceiptDecisionSchema) body: GoodsReceiptDecision, @CurrentStaff() me: StaffPrincipal) {
    return this.receipts.decide(id, body, me);
  }

  @Post(':id/messages')
  @RequirePermissions(Permission.ReceiptRead)
  @ApiZodBody(goodsReceiptMessageSchema)
  addMessage(@Param('id') id: string, @ZBody(goodsReceiptMessageSchema) body: z.infer<typeof goodsReceiptMessageSchema>, @CurrentStaff() me: StaffPrincipal) {
    return this.receipts.addMessage(id, body.body, me);
  }
}

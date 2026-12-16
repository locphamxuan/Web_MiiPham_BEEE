import { Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Permission } from '@b2b/shared';
import { StaffAuthGuard } from '../../common/guards/staff-auth.guard.js';
import { RequirePermissions } from '../../common/decorators/auth.decorators.js';
import { ApiZodBody, ZBody, ZQuery } from '../../common/pipes/zod.pipe.js';
import { InventoryService } from './inventory.service.js';

const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
  q: z.string().trim().max(100).optional(),
  lowStock: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
});
const adjustSchema = z.object({
  variantId: z.string().min(1),
  type: z.enum(['RECEIPT', 'ADJUSTMENT']),
  qty: z.number().int().min(-1_000_000).max(1_000_000),
  reason: z.string().trim().min(3, 'Vui lòng ghi lý do').max(300),
});

@ApiTags('admin/inventory')
@Controller('admin/inventory')
@UseGuards(StaffAuthGuard)
export class InventoryController {
  constructor(private readonly inventory: InventoryService) {}

  @Get()
  @RequirePermissions(Permission.InventoryRead)
  list(@ZQuery(listQuery) q: z.infer<typeof listQuery>) {
    return this.inventory.list(q);
  }

  @Get(':variantId/movements')
  @RequirePermissions(Permission.InventoryRead)
  movements(@Param('variantId') variantId: string) {
    return this.inventory.movements(variantId);
  }

  @Post('adjust')
  @RequirePermissions(Permission.InventoryWrite)
  @ApiZodBody(adjustSchema)
  adjust(@ZBody(adjustSchema) body: z.infer<typeof adjustSchema>) {
    return this.inventory.adjust(body.variantId, body.type, body.qty, body.reason);
  }
}

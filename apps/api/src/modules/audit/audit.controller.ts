import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Permission } from '@b2b/shared';
import { StaffAuthGuard } from '../../common/guards/staff-auth.guard.js';
import { RequirePermissions } from '../../common/decorators/auth.decorators.js';
import { ZQuery } from '../../common/pipes/zod.pipe.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { paginate, skipTake } from '../../common/utils/pagination.js';

const auditQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
  entityType: z.string().optional(),
  entityId: z.string().optional(),
  actorId: z.string().optional(),
});

@ApiTags('admin/audit')
@Controller('admin/audit-logs')
@UseGuards(StaffAuthGuard)
@RequirePermissions(Permission.AuditView)
export class AuditController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async list(@ZQuery(auditQuery) q: z.infer<typeof auditQuery>) {
    const where = { entityType: q.entityType, entityId: q.entityId, actorId: q.actorId };
    const [items, total] = await Promise.all([
      this.prisma.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, ...skipTake(q.page, q.pageSize) }),
      this.prisma.auditLog.count({ where }),
    ]);
    return paginate(items, total, q.page, q.pageSize);
  }

  @Get('status-history')
  history(@ZQuery(z.object({ entityType: z.string(), entityId: z.string() })) q: { entityType: string; entityId: string }) {
    return this.prisma.statusHistory.findMany({ where: q, orderBy: { createdAt: 'asc' } });
  }
}

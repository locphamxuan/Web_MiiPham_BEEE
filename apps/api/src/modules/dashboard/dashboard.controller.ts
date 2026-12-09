import { Controller, Get, Param, Res, StreamableFile, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';
import { Permission } from '@b2b/shared';
import { StaffAuthGuard } from '../../common/guards/staff-auth.guard.js';
import { CurrentStaff, RequirePermissions, StaffPrincipal } from '../../common/decorators/auth.decorators.js';
import { ZodPipe, ZQuery } from '../../common/pipes/zod.pipe.js';
import { AuditService } from '../audit/audit.service.js';
import { DashboardService } from './dashboard.service.js';
import { ExportKind, ExportService } from './export.service.js';

const DAY = 86_400_000;
const rangeQuery = z.object({
  from: z.coerce.date().default(() => new Date(Date.now() - 30 * DAY)),
  to: z.coerce.date().default(() => new Date()),
});
const exportQuery = z.object({
  format: z.enum(['xlsx', 'csv']).default('xlsx'),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  status: z.string().max(40).optional(),
});

@ApiTags('admin/dashboard')
@Controller('admin')
@UseGuards(StaffAuthGuard)
export class DashboardController {
  constructor(private readonly dashboard: DashboardService, private readonly exporter: ExportService, private readonly audit: AuditService) {}

  @Get('dashboard')
  @RequirePermissions(Permission.DashboardView)
  overview() {
    return this.dashboard.overview();
  }

  @Get('reports/sales')
  @RequirePermissions(Permission.ReportView)
  async sales(@ZQuery(rangeQuery) q: z.infer<typeof rangeQuery>) {
    const [series, topProducts, rfqFunnel] = await Promise.all([
      this.dashboard.salesSeries(q.from, q.to),
      this.dashboard.topProducts(q.from, q.to, 10),
      this.dashboard.rfqFunnel(q.from, q.to),
    ]);
    const totals = series.reduce((t, d) => ({ orders: t.orders + d.orders, revenue: t.revenue + d.revenue }), { orders: 0, revenue: 0 });
    return { from: q.from, to: q.to, totals, series, topProducts, rfqFunnel };
  }

  @Get('exports/:kind')
  @RequirePermissions(Permission.ReportExport)
  async export(
    @Param('kind', new ZodPipe(z.enum(['products', 'orders', 'rfqs', 'customers']))) kind: ExportKind,
    @ZQuery(exportQuery) q: z.infer<typeof exportQuery>,
    @CurrentStaff() staff: StaffPrincipal,
    @Res({ passthrough: true }) res: Response,
  ) {
    const sheet = await this.exporter.build(kind, q, staff.permissions.includes(Permission.CostView));
    const buf = q.format === 'csv' ? this.exporter.csv(sheet) : await this.exporter.xlsx(sheet, kind);
    const stamp = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', q.format === 'csv' ? 'text/csv; charset=utf-8' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${kind}-${stamp}.${q.format}"`);
    await this.audit.log({ action: 'data.export', entityType: 'Export', entityId: kind, after: { rows: sheet.rows.length, format: q.format } });
    return new StreamableFile(buf);
  }
}

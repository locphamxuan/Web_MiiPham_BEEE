import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';

const DAY = 86_400_000;
/** Revenue counts confirmed-or-later orders (not pending, not cancelled). */
const REVENUE_STATUSES = ['CONFIRMED', 'PREPARING', 'SHIPPED', 'COMPLETED'] as const;

@Injectable()
export class DashboardService {
  constructor(private readonly prisma: PrismaService) {}

  async overview() {
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const since30 = new Date(now.getTime() - 30 * DAY);
    const [publishedProducts, newRfqs, ordersByStatus, newCustomers, revenueMonth, lowStock, recentOrders, recentRfqs, topProducts] = await Promise.all([
      this.prisma.product.count({ where: { status: 'PUBLISHED', deletedAt: null } }),
      this.prisma.rfq.count({ where: { status: 'NEW' } }),
      this.prisma.order.groupBy({ by: ['status'], _count: true }),
      this.prisma.customer.count({ where: { createdAt: { gte: since30 }, deletedAt: null } }),
      this.prisma.order.aggregate({ where: { status: { in: [...REVENUE_STATUSES] }, confirmedAt: { gte: monthStart } }, _sum: { total: true }, _count: true }),
      this.prisma.$queryRaw<{ count: bigint }[]>`SELECT count(*) FROM "ProductVariant" WHERE "deletedAt" IS NULL AND "isActive" AND "stockOnHand" - "stockReserved" <= "lowStockThreshold"`,
      this.prisma.order.findMany({ orderBy: { createdAt: 'desc' }, take: 8, select: { id: true, code: true, fullName: true, companyName: true, status: true, paymentStatus: true, total: true, createdAt: true } }),
      this.prisma.rfq.findMany({ orderBy: { createdAt: 'desc' }, take: 8, select: { id: true, code: true, fullName: true, companyName: true, status: true, createdAt: true } }),
      this.topProducts(since30, now, 5),
    ]);
    return {
      publishedProducts,
      newRfqs,
      ordersByStatus: Object.fromEntries(ordersByStatus.map((o) => [o.status, o._count])),
      newCustomers30d: newCustomers,
      revenueThisMonth: revenueMonth._sum.total ?? 0n,
      ordersThisMonth: revenueMonth._count,
      lowStockVariants: Number(lowStock[0]?.count ?? 0),
      recentOrders,
      recentRfqs,
      topProducts,
    };
  }

  /** Daily revenue/order series in Vietnam time. */
  async salesSeries(from: Date, to: Date) {
    const rows = await this.prisma.$queryRaw<{ day: string; orders: bigint; revenue: bigint | null }[]>`
      SELECT to_char(("confirmedAt" AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD') AS day,
             count(*) AS orders, sum(total) AS revenue
      FROM "Order"
      WHERE status::text IN ('CONFIRMED','PREPARING','SHIPPED','COMPLETED') AND "confirmedAt" BETWEEN ${from} AND ${to}
      GROUP BY 1 ORDER BY 1`;
    return rows.map((r) => ({ day: r.day, orders: Number(r.orders), revenue: Number(r.revenue ?? 0) }));
  }

  async topProducts(from: Date, to: Date, limit = 10) {
    const rows = await this.prisma.$queryRaw<{ sku: string; productName: string; qty: bigint; revenue: bigint }[]>`
      SELECT oi.sku, max(oi."productName") AS "productName", sum(oi.qty) AS qty, sum(oi."lineTotal") AS revenue
      FROM "OrderItem" oi JOIN "Order" o ON o.id = oi."orderId"
      WHERE o.status::text IN ('CONFIRMED','PREPARING','SHIPPED','COMPLETED') AND o."confirmedAt" BETWEEN ${from} AND ${to}
      GROUP BY oi.sku ORDER BY revenue DESC LIMIT ${limit}`;
    return rows.map((r) => ({ sku: r.sku, productName: r.productName, qty: Number(r.qty), revenue: Number(r.revenue) }));
  }

  async rfqFunnel(from: Date, to: Date) {
    const rows = await this.prisma.rfq.groupBy({ by: ['status'], where: { createdAt: { gte: from, lte: to } }, _count: true });
    return Object.fromEntries(rows.map((r) => [r.status, r._count]));
  }
}

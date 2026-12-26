import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { availableStock } from '@b2b/shared';
import { PrismaService, Tx } from '../../prisma/prisma.service.js';
import { RequestContext } from '../../common/context/request-context.js';
import { AuditService } from '../audit/audit.service.js';
import { paginate, skipTake } from '../../common/utils/pagination.js';
import { Prisma } from '../../generated/prisma/client.js';

export interface StockLine {
  variantId: string;
  qty: number;
}

interface LockedVariant {
  id: string;
  sku: string;
  stockOnHand: number;
  stockReserved: number;
  allowBackorder: boolean;
}

/** Merge duplicate variant lines so each row is locked/updated once. */
function merge(lines: StockLine[]): StockLine[] {
  const m = new Map<string, number>();
  for (const l of lines) m.set(l.variantId, (m.get(l.variantId) ?? 0) + l.qty);
  return [...m.entries()].map(([variantId, qty]) => ({ variantId, qty }));
}

@Injectable()
export class InventoryService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  /** Row locks in id order – consistent ordering prevents deadlocks between concurrent orders. */
  private async lock(tx: Tx, ids: string[]): Promise<Map<string, LockedVariant>> {
    const sorted = [...ids].sort((a, b) => a.localeCompare(b));
    const rows = await tx.$queryRaw<LockedVariant[]>`
      SELECT id, sku, "stockOnHand", "stockReserved", "allowBackorder" FROM "ProductVariant"
      WHERE id IN (${Prisma.join(sorted)}) ORDER BY id FOR UPDATE`;
    return new Map(rows.map((r) => [r.id, r]));
  }

  async reserve(tx: Tx, lines: StockLine[], ref: { type: string; id: string }) {
    const merged = merge(lines);
    const rows = await this.lock(tx, merged.map((l) => l.variantId));
    const shortages: { sku: string; requested: number; available: number }[] = [];
    for (const l of merged) {
      const v = rows.get(l.variantId);
      if (!v) throw new NotFoundException({ code: 'VARIANT_NOT_FOUND', message: 'Sản phẩm không tồn tại' });
      const available = availableStock(v);
      if (l.qty > available && !v.allowBackorder) shortages.push({ sku: v.sku, requested: l.qty, available });
    }
    if (shortages.length) {
      throw new ConflictException({
        code: 'OUT_OF_STOCK',
        message: `Không đủ hàng: ${shortages.map((s) => s.sku + ' (còn ' + s.available + ')').join(', ')}`,
        shortages,
      });
    }
    for (const l of merged) {
      await tx.productVariant.update({ where: { id: l.variantId }, data: { stockReserved: { increment: l.qty } } });
      await this.movement(tx, l.variantId, 'RESERVE', 0, l.qty, ref);
    }
  }

  async release(tx: Tx, lines: StockLine[], ref: { type: string; id: string }) {
    const merged = merge(lines);
    const rows = await this.lock(tx, merged.map((l) => l.variantId));
    for (const l of merged) {
      const v = rows.get(l.variantId);
      if (!v) continue;
      const qty = Math.min(l.qty, v.stockReserved);
      if (qty <= 0) continue;
      await tx.productVariant.update({ where: { id: l.variantId }, data: { stockReserved: { decrement: qty } } });
      await this.movement(tx, l.variantId, 'RELEASE', 0, -qty, ref);
    }
  }

  /** Goods leave the warehouse: consume the reservation and the physical stock. */
  async ship(tx: Tx, lines: StockLine[], ref: { type: string; id: string }) {
    const merged = merge(lines);
    const rows = await this.lock(tx, merged.map((l) => l.variantId));
    for (const l of merged) {
      const v = rows.get(l.variantId)!;
      if (v.stockOnHand < l.qty) {
        throw new ConflictException({
          code: 'INSUFFICIENT_STOCK_TO_SHIP',
          message: `${v.sku}: tồn thực tế (${v.stockOnHand}) không đủ để xuất ${l.qty}. Hãy nhập kho trước.`,
        });
      }
      const reservedDelta = Math.min(l.qty, v.stockReserved);
      await tx.productVariant.update({
        where: { id: l.variantId },
        data: { stockOnHand: { decrement: l.qty }, stockReserved: { decrement: reservedDelta } },
      });
      await this.movement(tx, l.variantId, 'SHIP', -l.qty, -reservedDelta, ref);
    }
  }

  /** Goods enter the warehouse from an approved goods receipt. */
  async receive(tx: Tx, lines: StockLine[], ref: { type: string; id: string }, reason: string) {
    const merged = merge(lines);
    const rows = await this.lock(tx, merged.map((l) => l.variantId));
    for (const l of merged) {
      if (!rows.has(l.variantId)) throw new NotFoundException({ code: 'VARIANT_NOT_FOUND', message: 'Sản phẩm không tồn tại' });
      await tx.productVariant.update({ where: { id: l.variantId }, data: { stockOnHand: { increment: l.qty } } });
      await this.movement(tx, l.variantId, 'RECEIPT', l.qty, 0, ref, reason);
    }
  }

  adjust(variantId: string, type: 'RECEIPT' | 'ADJUSTMENT', delta: number, reason: string) {
    if (type === 'RECEIPT' && delta <= 0) throw new BadRequestException({ code: 'INVALID_QTY', message: 'Số lượng nhập kho phải lớn hơn 0' });
    if (delta === 0) throw new BadRequestException({ code: 'INVALID_QTY', message: 'Số lượng điều chỉnh phải khác 0' });
    return this.prisma.$transaction(async (tx) => {
      const v = (await this.lock(tx, [variantId])).get(variantId);
      if (!v) throw new NotFoundException({ code: 'VARIANT_NOT_FOUND', message: 'Không tìm thấy biến thể' });
      if (v.stockOnHand + delta < 0) throw new BadRequestException({ code: 'NEGATIVE_STOCK', message: `Tồn kho không thể âm (hiện có ${v.stockOnHand})` });
      const updated = await tx.productVariant.update({ where: { id: variantId }, data: { stockOnHand: { increment: delta } } });
      await this.movement(tx, variantId, type, delta, 0, { type: 'Manual', id: '' }, reason);
      await this.audit.log(
        { action: `inventory.${type.toLowerCase()}`, entityType: 'ProductVariant', entityId: variantId, before: { stockOnHand: v.stockOnHand }, after: { stockOnHand: updated.stockOnHand, reason } },
        tx,
      );
      return { id: updated.id, sku: updated.sku, stockOnHand: updated.stockOnHand, stockReserved: updated.stockReserved };
    });
  }

  async list(q: { page: number; pageSize: number; q?: string; lowStock?: boolean }) {
    const where: Prisma.ProductVariantWhereInput = {
      deletedAt: null,
      product: { deletedAt: null },
      ...(q.q ? { OR: [{ sku: { contains: q.q, mode: 'insensitive' } }, { product: { name: { contains: q.q, mode: 'insensitive' } } }] } : {}),
    };
    if (q.lowStock) {
      // available <= threshold, computed in SQL
      const ids = await this.prisma.$queryRaw<{ id: string }[]>`
        SELECT id FROM "ProductVariant" WHERE "deletedAt" IS NULL AND "stockOnHand" - "stockReserved" <= "lowStockThreshold"`;
      where.id = { in: ids.map((r) => r.id) };
    }
    const [items, total] = await Promise.all([
      this.prisma.productVariant.findMany({
        where,
        orderBy: { sku: 'asc' },
        ...skipTake(q.page, q.pageSize),
        select: {
          id: true, sku: true, name: true, stockOnHand: true, stockReserved: true, lowStockThreshold: true, allowBackorder: true, unit: true,
          product: { select: { id: true, name: true } },
        },
      }),
      this.prisma.productVariant.count({ where }),
    ]);
    return paginate(items.map((v) => ({ ...v, available: availableStock(v) })), total, q.page, q.pageSize);
  }

  movements(variantId: string) {
    return this.prisma.inventoryMovement.findMany({ where: { variantId }, orderBy: { createdAt: 'desc' }, take: 200 });
  }

  private movement(tx: Tx, variantId: string, type: 'RECEIPT' | 'ADJUSTMENT' | 'RESERVE' | 'RELEASE' | 'SHIP', onHandDelta: number, reservedDelta: number, ref: { type: string; id: string }, reason?: string) {
    const actor = RequestContext.get().actor;
    return tx.inventoryMovement.create({
      data: { variantId, type, onHandDelta, reservedDelta, reason, refType: ref.type, refId: ref.id || null, staffId: actor?.type === 'STAFF' ? actor.id : null },
    });
  }
}

import { BadRequestException, Injectable } from '@nestjs/common';
import { resolveUnitPrice, stockStatus, StockStatus } from '@b2b/shared';
import { PrismaService, Tx } from '../../prisma/prisma.service.js';

export interface RequestedLine {
  variantId: string;
  qty: number;
  note?: string;
}

export interface ResolvedLine {
  variantId: string;
  productId: string;
  productName: string;
  productSlug: string;
  variantName: string;
  sku: string;
  image: string | null;
  qty: number;
  moq: number;
  unitPrice: number | null;
  lineTotal: number | null;
  stockStatus: StockStatus;
  note?: string;
  problems: ('NOT_AVAILABLE' | 'BELOW_MOQ' | 'PRICE_ON_REQUEST' | 'OUT_OF_STOCK')[];
}

/** Resolves cart lines against the live catalog. Prices are always computed server-side. */
@Injectable()
export class LineResolverService {
  constructor(private readonly prisma: PrismaService) {}

  async resolve(lines: RequestedLine[], db: Tx | PrismaService = this.prisma): Promise<ResolvedLine[]> {
    const merged = new Map<string, RequestedLine>();
    for (const l of lines) {
      const prev = merged.get(l.variantId);
      merged.set(l.variantId, prev ? { ...prev, qty: prev.qty + l.qty } : { ...l });
    }
    const variants = await db.productVariant.findMany({
      where: { id: { in: [...merged.keys()] } },
      include: {
        priceTiers: true,
        product: { select: { id: true, name: true, slug: true, status: true, deletedAt: true, images: { take: 1, orderBy: { sortOrder: 'asc' }, select: { url: true } } } },
      },
    });
    const byId = new Map(variants.map((v) => [v.id, v]));
    return [...merged.values()].map((l) => {
      const v = byId.get(l.variantId);
      if (!v) {
        return {
          variantId: l.variantId, productId: '', productName: 'Sản phẩm không còn tồn tại', productSlug: '', variantName: '', sku: '',
          image: null, qty: l.qty, moq: 1, unitPrice: null, lineTotal: null, stockStatus: 'OUT_OF_STOCK', note: l.note, problems: ['NOT_AVAILABLE'],
        } satisfies ResolvedLine;
      }
      const problems: ResolvedLine['problems'] = [];
      const visible = v.isActive && !v.deletedAt && v.product.status === 'PUBLISHED' && !v.product.deletedAt;
      if (!visible) problems.push('NOT_AVAILABLE');
      if (l.qty < v.moq) problems.push('BELOW_MOQ');
      const unitPrice = resolveUnitPrice({ basePrice: v.basePrice, moq: v.moq, tiers: v.priceTiers }, l.qty);
      if (unitPrice == null) problems.push('PRICE_ON_REQUEST');
      const status = stockStatus(v);
      if (status === 'OUT_OF_STOCK' || (!v.allowBackorder && v.stockOnHand - v.stockReserved < l.qty)) problems.push('OUT_OF_STOCK');
      return {
        variantId: v.id,
        productId: v.product.id,
        productName: v.product.name,
        productSlug: v.product.slug,
        variantName: v.name,
        sku: v.sku,
        image: v.product.images[0]?.url ?? null,
        qty: l.qty,
        moq: v.moq,
        unitPrice,
        lineTotal: unitPrice == null ? null : unitPrice * l.qty,
        stockStatus: status,
        note: l.note,
        problems,
      };
    });
  }

  /** Throws a single explanatory error if any line blocks the given flow. */
  assertValid(lines: ResolvedLine[], flow: 'ORDER' | 'RFQ') {
    const blocking = flow === 'ORDER' ? ['NOT_AVAILABLE', 'BELOW_MOQ', 'PRICE_ON_REQUEST', 'OUT_OF_STOCK'] : ['NOT_AVAILABLE', 'BELOW_MOQ'];
    const msg: Record<string, (l: ResolvedLine) => string> = {
      NOT_AVAILABLE: (l) => `${l.productName}: sản phẩm không còn kinh doanh`,
      BELOW_MOQ: (l) => `${l.sku}: số lượng tối thiểu là ${l.moq}`,
      PRICE_ON_REQUEST: (l) => `${l.sku}: sản phẩm cần gửi yêu cầu báo giá`,
      OUT_OF_STOCK: (l) => `${l.sku}: không đủ hàng`,
    };
    const errors = lines.flatMap((l) => l.problems.filter((p) => blocking.includes(p)).map((p) => ({ variantId: l.variantId, sku: l.sku, problem: p, message: msg[p]!(l) })));
    if (errors.length) {
      throw new BadRequestException({ code: 'CART_INVALID', message: errors.map((e) => e.message).join('; '), errors });
    }
  }
}

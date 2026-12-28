import { Injectable, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { PrismaService } from '../../prisma/prisma.service.js';
import { Prisma } from '../../generated/prisma/client.js';
import { paginate, skipTake } from '../../common/utils/pagination.js';
import { searchProductIds } from './search.js';
import { publicProductCard, publicProductDetail } from './public-mappers.js';

/** Product attributes customers can filter by: URL parameter → attribute name entered in the admin. */
const FACET_ATTRIBUTES = { need: 'Nhu cầu', skin: 'Loại da', nutrient: 'Nhóm dưỡng chất', form: 'Dạng sản phẩm', age: 'Tuổi sâm' } as const;
type FacetKey = keyof typeof FACET_ATTRIBUTES;
const FACET_KEYS = Object.keys(FACET_ATTRIBUTES) as FacetKey[];

/** "a|b" → ["a", "b"]. Values are free Vietnamese text that may contain commas, hence the pipe. */
const values = z
  .string()
  .max(500)
  .transform((s) => s.split('|').map((v) => v.trim()).filter(Boolean))
  .optional();

export const storeFacetQuery = z.object({ category: z.string().trim().max(140).optional(), brand: z.string().trim().max(500).optional() });
export type StoreFacetQuery = z.infer<typeof storeFacetQuery>;

export const storeProductQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(60).default(24),
  q: z.string().trim().max(100).optional(),
  category: z.string().trim().max(140).optional(),
  brand: z.string().trim().max(500).optional(),
  minPrice: z.coerce.number().int().nonnegative().optional(),
  maxPrice: z.coerce.number().int().nonnegative().optional(),
  inStock: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
  origin: values,
  need: values,
  skin: values,
  nutrient: values,
  form: values,
  age: values,
  featured: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
  sort: z.enum(['newest', 'price_asc', 'price_desc', 'name']).default('newest'),
});
export type StoreProductQuery = z.infer<typeof storeProductQuery>;

const VARIANT_PUBLIC_SELECT = {
  id: true, sku: true, name: true, unit: true, basePrice: true, stockOnHand: true, stockReserved: true,
  lowStockThreshold: true, allowBackorder: true, isActive: true,
} as const;

const CARD_INCLUDE = {
  brand: { select: { name: true, slug: true } },
  category: { select: { name: true, slug: true } },
  images: { orderBy: { sortOrder: 'asc' }, take: 1, select: { url: true, alt: true } },
  variants: { where: { deletedAt: null, isActive: true }, orderBy: { sortOrder: 'asc' }, select: VARIANT_PUBLIC_SELECT },
} satisfies Prisma.ProductInclude;

/** BR-01: only published, non-deleted products in active categories are visible. */
const VISIBLE: Prisma.ProductWhereInput = { status: 'PUBLISHED', deletedAt: null, category: { isActive: true, deletedAt: null } };


const SORT_ORDER = {
  price_asc: { priceFrom: { sort: 'asc', nulls: 'last' } },
  price_desc: { priceFrom: { sort: 'desc', nulls: 'last' } },
  name: { name: 'asc' },
} satisfies Record<string, Prisma.ProductOrderByWithRelationInput>;
@Injectable()
export class CatalogStoreService {
  constructor(private readonly prisma: PrismaService) {}

  async categoryTree() {
    const cats = await this.prisma.category.findMany({
      where: { isActive: true, deletedAt: null },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      select: { id: true, name: true, slug: true, parentId: true, imageUrl: true, isFeatured: true, description: true },
    });
    type Node = (typeof cats)[number] & { children: Node[] };
    const nodes = new Map<string, Node>(cats.map((c) => [c.id, { ...c, children: [] }]));
    const roots: Node[] = [];
    for (const n of nodes.values()) {
      const parent = n.parentId ? nodes.get(n.parentId) : undefined;
      if (parent) parent.children.push(n);
      else roots.push(n);
    }
    const strip = ({ id: _id, parentId: _p, ...rest }: Node): object => ({ ...rest, children: rest.children.map(strip) });
    return roots.map(strip);
  }

  brands() {
    return this.prisma.brand.findMany({
      where: { isActive: true, deletedAt: null, products: { some: VISIBLE } },
      orderBy: { name: 'asc' },
      select: { name: true, slug: true, logoUrl: true, origin: true },
    });
  }

  async listProducts(q: StoreProductQuery) {
    const and = await this.scope(q);
    if (q.q) and.push({ id: { in: await searchProductIds(this.prisma, q.q, true) } });
    if (q.origin?.length) and.push({ origin: { in: q.origin } });
    for (const key of FACET_KEYS) {
      const selected = q[key];
      if (selected?.length) and.push({ attributes: { some: { name: FACET_ATTRIBUTES[key], value: { in: selected } } } });
    }
    if (q.minPrice != null || q.maxPrice != null) and.push({ priceFrom: { gte: q.minPrice, lte: q.maxPrice } });
    if (q.featured) and.push({ isFeatured: true });
    if (q.inStock) {
      const rows = await this.prisma.$queryRaw<{ productId: string }[]>`
        SELECT DISTINCT "productId" FROM "ProductVariant"
        WHERE "deletedAt" IS NULL AND "isActive" AND ("stockOnHand" > "stockReserved" OR "allowBackorder")`;
      and.push({ id: { in: rows.map((r) => r.productId) } });
    }
    const where: Prisma.ProductWhereInput = { AND: and };
    const orderBy: Prisma.ProductOrderByWithRelationInput[] = [SORT_ORDER[q.sort as keyof typeof SORT_ORDER] ?? { publishedAt: 'desc' }, { id: 'asc' }];

    const [items, total] = await Promise.all([
      this.prisma.product.findMany({ where, orderBy, ...skipTake(q.page, q.pageSize), include: CARD_INCLUDE }),
      this.prisma.product.count({ where }),
    ]);
    return paginate(items.map(publicProductCard), total, q.page, q.pageSize);
  }

  /** Filter options that exist within a category/brand, with how many products each one has. */
  async facets(q: StoreFacetQuery) {
    const where: Prisma.ProductWhereInput = { AND: await this.scope(q) };
    const [origins, attributes] = await Promise.all([
      this.prisma.product.groupBy({ by: ['origin'], where, _count: { _all: true }, orderBy: { origin: 'asc' } }),
      this.prisma.productAttribute.groupBy({
        by: ['name', 'value'],
        where: { product: where, name: { in: Object.values(FACET_ATTRIBUTES) } },
        _count: { _all: true },
        orderBy: { value: 'asc' },
      }),
    ]);
    const groups = FACET_KEYS.map((key) => ({
      key: key as string,
      label: FACET_ATTRIBUTES[key] as string,
      values: attributes.filter((a) => a.name === FACET_ATTRIBUTES[key]).map((a) => ({ value: a.value, count: a._count._all })),
    }));
    const origin = { key: 'origin', label: 'Xuất xứ', values: origins.flatMap((o) => (o.origin ? [{ value: o.origin, count: o._count._all }] : [])) };
    return [...groups, origin].filter((g) => g.values.length > 0);
  }

  async productBySlug(slug: string) {
    const p = await this.prisma.product.findFirst({
      where: { ...VISIBLE, slug },
      include: {
        brand: { select: { name: true, slug: true, origin: true } },
        category: { select: { name: true, slug: true, parent: { select: { name: true, slug: true } } } },
        images: { orderBy: { sortOrder: 'asc' }, select: { url: true, alt: true } },
        attributes: { orderBy: { sortOrder: 'asc' }, select: { name: true, value: true } },
        variants: {
          where: { deletedAt: null, isActive: true },
          orderBy: { sortOrder: 'asc' },
          select: { ...VARIANT_PUBLIC_SELECT, priceTiers: { orderBy: { minQty: 'asc' }, select: { minQty: true, unitPrice: true } } },
        },
      },
    });
    if (!p) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Không tìm thấy sản phẩm' });
    return publicProductDetail(p);
  }

  async related(slug: string, limit = 8) {
    const p = await this.prisma.product.findFirst({ where: { ...VISIBLE, slug }, select: { id: true, categoryId: true } });
    if (!p) return [];
    const items = await this.prisma.product.findMany({
      where: { AND: [VISIBLE, { categoryId: p.categoryId, id: { not: p.id } }] },
      take: limit,
      orderBy: { publishedAt: 'desc' },
      include: CARD_INCLUDE,
    });
    return items.map(publicProductCard);
  }

  /** Sitemap support: slugs + last modified only. */
  sitemap() {
    return this.prisma.product.findMany({ where: VISIBLE, select: { slug: true, updatedAt: true }, orderBy: { updatedAt: 'desc' } });
  }

  /** Visible products, narrowed to a category (with its children) and/or brands. */
  private async scope(q: StoreFacetQuery): Promise<Prisma.ProductWhereInput[]> {
    const and: Prisma.ProductWhereInput[] = [VISIBLE];
    if (q.category) and.push({ categoryId: { in: await this.categoryWithDescendants(q.category) } });
    if (q.brand) and.push({ brand: { slug: { in: q.brand.split(',').map((s) => s.trim()).filter(Boolean) } } });
    return and;
  }

  private async categoryWithDescendants(slug: string): Promise<string[]> {
    const cats = await this.prisma.category.findMany({ where: { deletedAt: null, isActive: true }, select: { id: true, slug: true, parentId: true } });
    const root = cats.find((c) => c.slug === slug);
    if (!root) return [];
    const ids = [root.id];
    // The array grows while iterating: for...of visits the appended children too (breadth-first walk).
    for (const id of ids) for (const c of cats) if (c.parentId === id) ids.push(c.id);
    return ids;
  }
}

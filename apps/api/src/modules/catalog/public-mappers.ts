import { stockStatus, StockStatus } from '@b2b/shared';

/**
 * Public DTO mappers – explicit whitelists (BR-05 / NFR-02).
 * Never spread Prisma objects here: cost prices, suppliers, exact stock and internal notes must not leak.
 */

interface VariantRow {
  id: string;
  sku: string;
  name: string;
  unit: string;
  basePrice: number | null;
  moq: number;
  stockOnHand: number;
  stockReserved: number;
  lowStockThreshold: number;
  allowBackorder: boolean;
  isActive: boolean;
  priceTiers?: { minQty: number; unitPrice: number }[];
}

export function publicVariant(v: VariantRow) {
  return {
    id: v.id,
    sku: v.sku,
    name: v.name,
    unit: v.unit,
    basePrice: v.basePrice,
    moq: v.moq,
    priceTiers: (v.priceTiers ?? []).map((t) => ({ minQty: t.minQty, unitPrice: t.unitPrice })),
    stockStatus: stockStatus(v),
  };
}

const RANK: Record<StockStatus, number> = { IN_STOCK: 0, LOW_STOCK: 1, PRE_ORDER: 2, OUT_OF_STOCK: 3 };
const bestStatus = (vs: { stockStatus: StockStatus }[]): StockStatus =>
  vs.reduce<StockStatus>((best, v) => (RANK[v.stockStatus] < RANK[best] ? v.stockStatus : best), 'OUT_OF_STOCK');

interface ProductCardRow {
  id: string;
  name: string;
  slug: string;
  shortDescription: string | null;
  priceFrom: number | null;
  isFeatured: boolean;
  brand: { name: string; slug: string } | null;
  category: { name: string; slug: string };
  images: { url: string; alt: string | null }[];
  variants: VariantRow[];
}

export function publicProductCard(p: ProductCardRow) {
  const variants = p.variants.filter((v) => v.isActive).map(publicVariant);
  return {
    id: p.id,
    name: p.name,
    slug: p.slug,
    shortDescription: p.shortDescription,
    image: p.images[0] ? { url: p.images[0].url, alt: p.images[0].alt ?? p.name } : null,
    brand: p.brand ? { name: p.brand.name, slug: p.brand.slug } : null,
    category: { name: p.category.name, slug: p.category.slug },
    priceFrom: p.priceFrom,
    minMoq: variants.length ? Math.min(...variants.map((v) => v.moq)) : null,
    variantCount: variants.length,
    stockStatus: bestStatus(variants),
    isFeatured: p.isFeatured,
  };
}

interface ProductDetailRow extends ProductCardRow {
  description: string | null;
  origin: string | null;
  ingredients: string | null;
  usage: string | null;
  seoTitle: string | null;
  seoDescription: string | null;
  updatedAt: Date;
  brand: { name: string; slug: string; origin: string | null } | null;
  category: { name: string; slug: string; parent?: { name: string; slug: string } | null };
  attributes: { name: string; value: string }[];
}

export function publicProductDetail(p: ProductDetailRow) {
  const card = publicProductCard(p);
  return {
    ...card,
    description: p.description,
    origin: p.origin,
    ingredients: p.ingredients,
    usage: p.usage,
    seoTitle: p.seoTitle,
    seoDescription: p.seoDescription,
    updatedAt: p.updatedAt,
    brand: p.brand ? { name: p.brand.name, slug: p.brand.slug, origin: p.brand.origin } : null,
    category: {
      name: p.category.name,
      slug: p.category.slug,
      parent: p.category.parent ? { name: p.category.parent.name, slug: p.category.parent.slug } : null,
    },
    images: p.images.map((i) => ({ url: i.url, alt: i.alt ?? p.name })),
    attributes: p.attributes.map((a) => ({ name: a.name, value: a.value })),
    variants: p.variants.filter((v) => v.isActive).map(publicVariant),
  };
}

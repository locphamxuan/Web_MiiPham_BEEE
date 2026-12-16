import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import { canTransition, PRODUCT_TRANSITIONS, slugify, validatePriceTiers, ProductStatus } from '@b2b/shared';
import { PrismaService, Tx } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { paginate, skipTake } from '../../common/utils/pagination.js';
import { Prisma } from '../../generated/prisma/client.js';
import { searchProductIds } from './search.js';
import { cleanHtml } from '../../common/utils/sanitize.js';
import {
  adminProductQuery, brandSchema, categorySchema, createProductSchema, updateProductSchema, VariantInput, variantSchema,
} from './catalog.schemas.js';

const TIER_ERRORS: Record<string, string> = {
  DUPLICATE_MIN_QTY: 'Bậc giá bị trùng số lượng',
  NON_DECREASING_PRICE: 'Giá ở bậc số lượng cao hơn phải thấp hơn',
  TIER_BELOW_MOQ: 'Số lượng của bậc giá phải ≥ MOQ',
  INVALID_VALUE: 'Giá trị bậc giá không hợp lệ',
  TIER_NOT_CHEAPER_THAN_BASE: 'Giá bậc phải thấp hơn giá cơ bản',
};

export function assertValidTiers(v: Pick<VariantInput, 'basePrice' | 'moq' | 'priceTiers' | 'sku'>) {
  if (v.basePrice == null && v.priceTiers.length) {
    throw new BadRequestException({ code: 'INVALID_PRICE_TIERS', message: `${v.sku}: sản phẩm "liên hệ giá" không có bậc giá` });
  }
  const err = validatePriceTiers({ basePrice: v.basePrice, moq: v.moq, tiers: v.priceTiers });
  if (err) throw new BadRequestException({ code: 'INVALID_PRICE_TIERS', message: `${v.sku}: ${TIER_ERRORS[err]}` });
}

export const ADMIN_PRODUCT_INCLUDE = {
  category: { select: { id: true, name: true } },
  brand: { select: { id: true, name: true } },
  images: { orderBy: { sortOrder: 'asc' } },
  attributes: { orderBy: { sortOrder: 'asc' } },
  variants: {
    where: { deletedAt: null },
    orderBy: { sortOrder: 'asc' },
    include: { priceTiers: { orderBy: { minQty: 'asc' } } },
  },
} satisfies Prisma.ProductInclude;

@Injectable()
export class CatalogAdminService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService) {}

  // ───── Categories ─────
  listCategories() {
    return this.prisma.category.findMany({
      where: { deletedAt: null },
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      include: { _count: { select: { products: { where: { deletedAt: null } } } } },
    });
  }

  async createCategory(input: z.infer<typeof categorySchema>) {
    const c = await this.prisma.category.create({ data: { ...input, slug: input.slug ?? slugify(input.name) } });
    await this.audit.log({ action: 'category.create', entityType: 'Category', entityId: c.id, after: c });
    return c;
  }

  async updateCategory(id: string, input: Partial<z.infer<typeof categorySchema>>) {
    if (input.parentId === id) throw new BadRequestException({ code: 'INVALID_PARENT', message: 'Danh mục cha không hợp lệ' });
    if (input.parentId) await this.assertNoCycle(id, input.parentId);
    const before = await this.prisma.category.findFirstOrThrow({ where: { id, deletedAt: null } });
    const c = await this.prisma.category.update({ where: { id }, data: input });
    await this.audit.log({ action: 'category.update', entityType: 'Category', entityId: id, before, after: c });
    return c;
  }

  async deleteCategory(id: string) {
    const [children, products] = await Promise.all([
      this.prisma.category.count({ where: { parentId: id, deletedAt: null } }),
      this.prisma.product.count({ where: { categoryId: id, deletedAt: null } }),
    ]);
    if (children || products) {
      throw new ConflictException({ code: 'CATEGORY_IN_USE', message: 'Danh mục còn danh mục con hoặc sản phẩm, không thể xoá' });
    }
    await this.prisma.category.update({ where: { id }, data: { deletedAt: new Date(), slug: `${id}-deleted` } });
    await this.audit.log({ action: 'category.delete', entityType: 'Category', entityId: id });
  }

  private async assertNoCycle(id: string, parentId: string) {
    let current: string | null = parentId;
    for (let depth = 0; current && depth < 20; depth++) {
      if (current === id) throw new BadRequestException({ code: 'INVALID_PARENT', message: 'Không thể chọn danh mục con làm danh mục cha' });
      const parent: { parentId: string | null } | null = await this.prisma.category.findUnique({ where: { id: current }, select: { parentId: true } });
      current = parent?.parentId ?? null;
    }
  }

  // ───── Brands ─────
  listBrands() {
    return this.prisma.brand.findMany({
      where: { deletedAt: null },
      orderBy: { name: 'asc' },
      include: { _count: { select: { products: { where: { deletedAt: null } } } } },
    });
  }

  async createBrand(input: z.infer<typeof brandSchema>) {
    const b = await this.prisma.brand.create({ data: { ...input, slug: input.slug ?? slugify(input.name) } });
    await this.audit.log({ action: 'brand.create', entityType: 'Brand', entityId: b.id, after: b });
    return b;
  }

  async updateBrand(id: string, input: Partial<z.infer<typeof brandSchema>>) {
    const b = await this.prisma.brand.update({ where: { id }, data: input });
    await this.audit.log({ action: 'brand.update', entityType: 'Brand', entityId: id, after: b });
    return b;
  }

  async deleteBrand(id: string) {
    if (await this.prisma.product.count({ where: { brandId: id, deletedAt: null } })) {
      throw new ConflictException({ code: 'BRAND_IN_USE', message: 'Thương hiệu đang có sản phẩm, không thể xoá' });
    }
    await this.prisma.brand.update({ where: { id }, data: { deletedAt: new Date(), slug: `${id}-deleted` } });
    await this.audit.log({ action: 'brand.delete', entityType: 'Brand', entityId: id });
  }

  // ───── Products ─────
  async listProducts(q: z.infer<typeof adminProductQuery>) {
    const where: Prisma.ProductWhereInput = {
      deletedAt: null,
      status: q.status,
      categoryId: q.categoryId,
      brandId: q.brandId,
    };
    if (q.q) where.id = { in: await searchProductIds(this.prisma, q.q, false) };
    const [items, total] = await Promise.all([
      this.prisma.product.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        ...skipTake(q.page, q.pageSize),
        include: {
          category: { select: { name: true } },
          brand: { select: { name: true } },
          images: { take: 1, orderBy: { sortOrder: 'asc' } },
          variants: { where: { deletedAt: null }, select: { id: true, sku: true, basePrice: true, stockOnHand: true, stockReserved: true } },
        },
      }),
      this.prisma.product.count({ where }),
    ]);
    return paginate(items, total, q.page, q.pageSize);
  }

  async getProduct(id: string, includeCost: boolean) {
    const product = await this.prisma.product.findFirst({
      where: { id, deletedAt: null },
      include: {
        ...ADMIN_PRODUCT_INCLUDE,
        variants: {
          ...ADMIN_PRODUCT_INCLUDE.variants,
          include: {
            priceTiers: { orderBy: { minQty: 'asc' } },
            ...(includeCost ? { supplyItems: { include: { supplier: { select: { id: true, name: true, code: true } } } } } : {}),
          },
        },
      },
    });
    if (!product) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Không tìm thấy sản phẩm' });
    return product;
  }

  async createProduct(input: z.infer<typeof createProductSchema>) {
    input.variants.forEach(assertValidTiers);
    const skus = input.variants.map((v) => v.sku);
    if (new Set(skus).size !== skus.length) throw new BadRequestException({ code: 'DUPLICATE_SKU', message: 'SKU bị trùng trong danh sách biến thể' });
    const { images, attributes, variants, ...rest } = input;
    rest.description = cleanHtml(rest.description);
    const product = await this.prisma.product.create({
      data: {
        ...rest,
        slug: await this.uniqueSlug(rest.slug ?? slugify(rest.name)),
        status: 'DRAFT',
        images: { create: images.map((img, i) => ({ ...img, sortOrder: i })) },
        attributes: { create: attributes.map((a, i) => ({ ...a, sortOrder: i })) },
        variants: { create: variants.map((v) => this.variantData(v)) },
      },
      include: ADMIN_PRODUCT_INCLUDE,
    });
    await this.refreshPriceFrom(product.id);
    await this.audit.log({ action: 'product.create', entityType: 'Product', entityId: product.id, after: product });
    return product;
  }

  async updateProduct(id: string, input: z.infer<typeof updateProductSchema>) {
    const before = await this.getProduct(id, false);
    const { images, attributes, ...rest } = input;
    if (rest.description !== undefined) rest.description = cleanHtml(rest.description);
    const product = await this.prisma.$transaction(async (tx) => {
      if (rest.slug && rest.slug !== before.slug) rest.slug = await this.uniqueSlug(rest.slug, tx);
      if (images) {
        await tx.productImage.deleteMany({ where: { productId: id } });
        await tx.productImage.createMany({ data: images.map((img, i) => ({ ...img, productId: id, sortOrder: i })) });
      }
      if (attributes) {
        await tx.productAttribute.deleteMany({ where: { productId: id } });
        await tx.productAttribute.createMany({ data: attributes.map((a, i) => ({ ...a, productId: id, sortOrder: i })) });
      }
      const updated = await tx.product.update({ where: { id }, data: rest, include: ADMIN_PRODUCT_INCLUDE });
      // A published product edited into an incomplete state must not stay visible (BR-01).
      if (updated.status === 'PUBLISHED') this.assertPublishable(updated);
      return updated;
    });
    await this.audit.log({ action: 'product.update', entityType: 'Product', entityId: id, before, after: product });
    return product;
  }

  async changeStatus(id: string, status: ProductStatus) {
    const product = await this.getProduct(id, false);
    if (product.status === status) return product;
    if (!canTransition(PRODUCT_TRANSITIONS, product.status, status)) {
      throw new BadRequestException({ code: 'INVALID_TRANSITION', message: 'Không thể chuyển trạng thái này' });
    }
    if (status === 'PUBLISHED') this.assertPublishable(product);
    const updated = await this.prisma.product.update({
      where: { id },
      data: { status, publishedAt: status === 'PUBLISHED' ? (product.publishedAt ?? new Date()) : product.publishedAt },
    });
    await this.audit.statusChange('Product', id, product.status, status);
    return updated;
  }

  async deleteProduct(id: string) {
    const product = await this.getProduct(id, false);
    const used = await this.prisma.orderItem.count({ where: { variant: { productId: id } } });
    // BR-09: soft delete only; keep slug free for reuse.
    await this.prisma.product.update({
      where: { id },
      data: { deletedAt: new Date(), status: 'ARCHIVED', slug: `${product.slug}-deleted-${Date.now()}` },
    });
    await this.audit.log({ action: 'product.delete', entityType: 'Product', entityId: id, before: { status: product.status, usedInOrders: used } });
  }

  /** BR-01 completeness rules for publishing. */
  assertPublishable(p: { name: string; shortDescription: string | null; description: string | null; images: unknown[]; variants: { isActive: boolean }[] }) {
    const missing: string[] = [];
    if (!p.shortDescription && !p.description) missing.push('mô tả');
    if (!p.images.length) missing.push('ít nhất 1 ảnh');
    if (!p.variants.some((v) => v.isActive)) missing.push('ít nhất 1 biến thể đang bán');
    if (missing.length) {
      throw new BadRequestException({ code: 'PRODUCT_INCOMPLETE', message: `Sản phẩm chưa đủ dữ liệu để công khai: thiếu ${missing.join(', ')}`, missing });
    }
  }

  // ───── Variants ─────
  async addVariant(productId: string, input: z.infer<typeof variantSchema>) {
    await this.getProduct(productId, false);
    assertValidTiers(input);
    const v = await this.prisma.productVariant.create({ data: { ...this.variantData(input), productId }, include: { priceTiers: true } });
    await this.refreshPriceFrom(productId);
    await this.audit.log({ action: 'variant.create', entityType: 'ProductVariant', entityId: v.id, after: v });
    return v;
  }

  async updateVariant(id: string, input: Partial<z.infer<typeof variantSchema>>) {
    const before = await this.prisma.productVariant.findFirst({ where: { id, deletedAt: null }, include: { priceTiers: { orderBy: { minQty: 'asc' } } } });
    if (!before) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Không tìm thấy biến thể' });
    const merged = {
      sku: input.sku ?? before.sku,
      basePrice: input.basePrice !== undefined ? input.basePrice : before.basePrice,
      moq: input.moq ?? before.moq,
      priceTiers: input.priceTiers ?? before.priceTiers.map((t) => ({ minQty: t.minQty, unitPrice: t.unitPrice })),
    };
    assertValidTiers(merged);
    const { priceTiers, ...rest } = input;
    const updated = await this.prisma.$transaction(async (tx) => {
      // Tiers must be re-validated against new base price/MOQ even when only those changed.
      await tx.priceTier.deleteMany({ where: { variantId: id } });
      await tx.priceTier.createMany({ data: merged.priceTiers.map((t) => ({ ...t, variantId: id })) });
      const v = await tx.productVariant.update({ where: { id }, data: rest, include: { priceTiers: { orderBy: { minQty: 'asc' } } } });
      await this.refreshPriceFrom(v.productId, tx);
      return v;
    });
    const priceChanged =
      before.basePrice !== updated.basePrice || before.moq !== updated.moq || JSON.stringify(before.priceTiers.map((t) => [t.minQty, t.unitPrice])) !== JSON.stringify(merged.priceTiers.map((t) => [t.minQty, t.unitPrice]));
    await this.audit.log({
      action: priceChanged ? 'variant.price_change' : 'variant.update', // BR-10: price changes are audited explicitly
      entityType: 'ProductVariant',
      entityId: id,
      before: { basePrice: before.basePrice, moq: before.moq, tiers: before.priceTiers.map((t) => ({ minQty: t.minQty, unitPrice: t.unitPrice })), sku: before.sku, name: before.name },
      after: { basePrice: updated.basePrice, moq: updated.moq, tiers: merged.priceTiers, sku: updated.sku, name: updated.name },
    });
    return updated;
  }

  async deleteVariant(id: string) {
    const v = await this.prisma.productVariant.findFirstOrThrow({ where: { id, deletedAt: null } });
    const remaining = await this.prisma.productVariant.count({ where: { productId: v.productId, deletedAt: null, id: { not: id } } });
    if (!remaining) throw new BadRequestException({ code: 'LAST_VARIANT', message: 'Sản phẩm phải có ít nhất một biến thể' });
    if (v.stockReserved > 0) throw new ConflictException({ code: 'VARIANT_RESERVED', message: 'Biến thể đang được giữ hàng cho đơn chưa xử lý' });
    await this.prisma.productVariant.update({ where: { id }, data: { deletedAt: new Date(), isActive: false, sku: `${v.sku}~DEL~${Date.now()}` } });
    await this.refreshPriceFrom(v.productId);
    await this.audit.log({ action: 'variant.delete', entityType: 'ProductVariant', entityId: id, before: { sku: v.sku } });
  }

  /** Keeps Product.priceFrom in sync with its active variants. */
  async refreshPriceFrom(productId: string, tx: Tx | PrismaService = this.prisma) {
    const agg = await tx.productVariant.aggregate({ where: { productId, deletedAt: null, isActive: true }, _min: { basePrice: true } });
    await tx.product.update({ where: { id: productId }, data: { priceFrom: agg._min.basePrice } });
  }

  private variantData(v: VariantInput) {
    const { priceTiers, ...rest } = v;
    return { ...rest, priceTiers: { create: priceTiers } };
  }

  private async uniqueSlug(base: string, tx: Tx | PrismaService = this.prisma) {
    const root = base || 'san-pham';
    let slug = root;
    let suffix = 2;
    while (await tx.product.findUnique({ where: { slug }, select: { id: true } })) {
      slug = `${root}-${suffix}`;
      suffix++;
    }
    return slug;
  }
}

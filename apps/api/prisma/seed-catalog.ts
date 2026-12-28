import { slugify } from '@b2b/shared';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import products from './seed-data/products.json' with { type: 'json' };

type Row = [name: string, unit: string, price: number | null, stock: number, tiers: [minQty: number, unitPrice: number][]];

interface CategoryGroup {
  name: string;
  image: string;
  description: string;
  children: string[];
}

const COSMETICS = 'Mỹ phẩm';

const CATEGORIES: CategoryGroup[] = [
  {
    name: COSMETICS,
    image: 'danh-muc-my-pham',
    description: 'Chăm sóc da, trang điểm, chăm sóc cơ thể và tóc cho nhu cầu hằng ngày.',
    children: ['Sữa rửa mặt', 'Toner', 'Serum', 'Kem dưỡng', 'Chống nắng', 'Trang điểm', 'Chăm sóc cơ thể', 'Chăm sóc tóc'],
  },
  {
    name: 'Thực phẩm chức năng',
    image: 'danh-muc-thuc-pham-chuc-nang',
    description: 'Vitamin, khoáng chất, collagen, omega và men vi sinh bổ sung cho chế độ ăn hằng ngày.',
    children: ['Collagen & làm đẹp', 'Vitamin & khoáng chất', 'Omega & dầu cá', 'Men vi sinh'],
  },
  {
    name: 'Sâm Hàn Quốc',
    image: 'danh-muc-sam-han-quoc',
    description: 'Sâm tươi, hồng sâm, cao sâm, trà sâm và hộp quà biếu từ Hàn Quốc.',
    children: ['Sâm tươi & sâm khô', 'Cao & nước hồng sâm', 'Sâm lát & kẹo sâm', 'Trà sâm', 'Quà tặng sâm'],
  },
];

const BRANDS = [
  { name: 'XQ Skincare', description: 'Dòng chăm sóc da mặt hằng ngày.' },
  { name: 'XQ Makeup', description: 'Dòng trang điểm.' },
  { name: 'XQ Body & Hair', description: 'Dòng chăm sóc cơ thể và tóc.' },
  { name: 'XQ Nutrition', description: 'Dòng thực phẩm bổ sung.' },
  { name: 'XQ Korean Ginseng', description: 'Dòng sâm và sản phẩm từ sâm Hàn Quốc.' },
];

const NOT_MEDICINE = 'Thực phẩm này không phải là thuốc, không có tác dụng thay thế thuốc chữa bệnh.';

/** Suffix and category slugs of the first sample catalog (cosmetics only), replaced by the one above. */
const OLD_SAMPLE_SUFFIX = '(mẫu)';
const OLD_CATEGORY_SLUGS = [
  'cham-soc-da-mat', 'sua-rua-mat', 'toner', 'serum', 'kem-duong', 'chong-nang', 'trang-diem', 'son-moi',
  'kem-nen', 'cham-soc-co-the', 'sua-tam', 'duong-the', 'cham-soc-toc', 'dau-goi', 'dau-xa',
];

/**
 * Runs only while old sample products are still on sale: archives them (staff can restore them in Admin) and lets
 * `seedCategories` move their categories under the new tree. Later seeds leave the owner's category changes alone.
 */
async function retireOldSamples(prisma: PrismaClient): Promise<boolean> {
  const { count } = await prisma.product.updateMany({
    where: { name: { endsWith: OLD_SAMPLE_SUFFIX }, status: 'PUBLISHED', deletedAt: null },
    data: { status: 'ARCHIVED', isFeatured: false },
  });
  return count > 0;
}

async function seedCategories(prisma: PrismaClient, webUrl: string, reorganize: boolean) {
  const ids = new Map<string, string>();
  let sortOrder = 0;
  for (const group of CATEGORIES) {
    const slug = slugify(group.name);
    const parent = await prisma.category.upsert({
      where: { slug },
      create: {
        name: group.name,
        slug,
        description: group.description,
        imageUrl: `${webUrl}/catalog/${group.image}.webp`,
        sortOrder: sortOrder++,
        isFeatured: true,
      },
      update: {},
    });
    for (const name of group.children) {
      const place = { parentId: parent.id, sortOrder: sortOrder++, isFeatured: false };
      const child = await prisma.category.upsert({
        where: { slug: slugify(name) },
        create: { name, slug: slugify(name), ...place },
        update: reorganize ? place : {},
      });
      ids.set(name, child.id);
    }
  }
  return ids;
}

/** Old categories outside the new tree: hidden when nothing is left in them, otherwise moved under "Mỹ phẩm". */
async function tidyOldCategories(prisma: PrismaClient) {
  const kept = new Set(CATEGORIES.flatMap((c) => c.children).map((name) => slugify(name)));
  const cosmetics = await prisma.category.findUniqueOrThrow({ where: { slug: slugify(COSMETICS) } });
  const old = await prisma.category.findMany({
    where: { slug: { in: OLD_CATEGORY_SLUGS.filter((s) => !kept.has(s)) } },
    include: { _count: { select: { products: { where: { deletedAt: null, status: { not: 'ARCHIVED' } } } } } },
  });
  for (const c of old) {
    await prisma.category.update({
      where: { id: c.id },
      data: { parentId: cosmetics.id, isFeatured: false, isActive: c._count.products > 0 },
    });
  }
  await prisma.brand.updateMany({
    where: { name: { startsWith: 'Thương hiệu mẫu ' }, products: { none: { deletedAt: null, status: { not: 'ARCHIVED' } } } },
    data: { isActive: false },
  });
}

async function seedBrands(prisma: PrismaClient) {
  const ids = new Map<string, string>();
  for (const b of BRANDS) {
    const slug = slugify(b.name);
    const brand = await prisma.brand.upsert({ where: { slug }, create: { ...b, slug }, update: {} });
    ids.set(b.name, brand.id);
  }
  return ids;
}

/** CC BY photos must name their author; the other catalog photos need no credit (see docs/image-sources.md in the frontend repo). */
const PHOTO_CREDITS: Record<string, string> = {
  SM001: 'Eugene Kim (Wikimedia Commons, CC BY 2.0), đã cắt khung',
  SM002: 'IsaacMao (Wikimedia Commons, CC BY 2.0), đã cắt khung',
};

function description(p: (typeof products)[number], isFood: boolean): string {
  const points = p.points.map((x) => `<li>${x}</li>`).join('');
  const notice = isFood ? `<p><strong>${NOT_MEDICINE}</strong></p>` : '';
  const credit = PHOTO_CREDITS[p.code] ? ` Ảnh: ${PHOTO_CREDITS[p.code]}.` : '';
  return `<p>${p.short}</p><ul>${points}</ul>${notice}<p><em>Hình ảnh mang tính minh hoạ.${credit}</em></p>`;
}

async function seedProducts(prisma: PrismaClient, webUrl: string, categories: Map<string, string>, brands: Map<string, string>) {
  // Oldest first: the storefront lists the newest first, so the file's order is the display order.
  const start = Date.now() - products.length * 1000;
  for (const [index, p] of [...products].reverse().entries()) {
    const slug = slugify(p.name);
    const sku = (i: number) => `XQ-${p.code}-${i + 1}`;
    const variants = p.variants as Row[];
    const exists = await prisma.product.count({ where: { OR: [{ slug }, { variants: { some: { sku: sku(0) } } }] } });
    if (exists) continue;
    const isFood = !p.code.startsWith('MP');
    const prices = variants.flatMap((v) => (v[2] === null ? [] : [v[2]]));
    const createdAt = new Date(start + index * 1000);
    await prisma.product.create({
      data: {
        name: p.name,
        slug,
        shortDescription: p.short,
        description: description(p, isFood),
        usage: isFood ? `${p.usage} ${NOT_MEDICINE}` : p.usage,
        ingredients: 'Xem bảng thành phần đầy đủ trên bao bì sản phẩm.',
        origin: p.origin,
        categoryId: categories.get(p.category)!,
        brandId: brands.get(p.brand)!,
        status: 'PUBLISHED',
        publishedAt: createdAt,
        createdAt,
        isFeatured: p.featured ?? false,
        priceFrom: prices.length ? Math.min(...prices) : null,
        images: { create: [{ url: `${webUrl}/catalog/${p.code.toLowerCase()}.webp`, alt: p.name }] },
        attributes: { create: p.attributes.map(([name, value], sortOrder) => ({ name: name!, value: value!, sortOrder })) },
        variants: {
          create: variants.map(([name, unit, basePrice, stockOnHand, tiers], sortOrder) => ({
            sku: sku(sortOrder),
            name,
            unit,
            basePrice,
            stockOnHand,
            sortOrder,
            priceTiers: { create: tiers.map(([minQty, unitPrice]) => ({ minQty, unitPrice })) },
          })),
        },
      },
    });
  }
}

export async function seedCatalog(prisma: PrismaClient, webUrl: string) {
  const reorganize = await retireOldSamples(prisma);
  const categories = await seedCategories(prisma, webUrl, reorganize);
  if (reorganize) await tidyOldCategories(prisma);
  await seedProducts(prisma, webUrl, categories, await seedBrands(prisma));
  await prisma.supplier.upsert({
    where: { code: 'NCC001' },
    create: { code: 'NCC001', name: 'Nhà cung cấp mẫu', contactName: 'Người liên hệ mẫu', phone: '0900000000', email: 'ncc@example.com' },
    update: {},
  });
}

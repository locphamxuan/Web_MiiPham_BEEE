/**
 * Idempotent seed. Product/brand data below is SAMPLE data for development only –
 * real catalog data comes from suppliers via the Admin Dashboard.
 */
import { PrismaPg } from '@prisma/adapter-pg';
import argon2 from 'argon2';
import { DEFAULT_ROLE_PERMISSIONS, RoleCode, slugify, staffPasswordSchema } from '@b2b/shared';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { env } from '../src/config/env.js';

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: env().DATABASE_URL }) });

const ROLE_NAMES: Record<RoleCode, string> = {
  OWNER: 'Chủ doanh nghiệp',
  SALES: 'Kinh doanh',
  WAREHOUSE: 'Kho vận',
  MARKETING: 'Marketing',
  IMPORTER: 'Nhập hàng',
};

const img = (text: string) => `https://placehold.co/800x800/fce7f3/db2777/png?text=${encodeURIComponent(text)}`;

async function seedRoles() {
  for (const code of Object.values(RoleCode)) {
    await prisma.role.upsert({
      where: { code },
      create: { code, name: ROLE_NAMES[code], permissions: DEFAULT_ROLE_PERMISSIONS[code], isSystem: true },
      update: { permissions: DEFAULT_ROLE_PERMISSIONS[code], name: ROLE_NAMES[code] },
    });
  }
}

async function seedOwner() {
  const e = process.env;
  const email = (e.SEED_OWNER_EMAIL ?? 'owner@example.com').toLowerCase();
  const sample = 'ChangeMe123!';
  const password = e.SEED_OWNER_PASSWORD ?? sample;
  if (env().NODE_ENV === 'production' && password === sample) {
    throw new Error('Set SEED_OWNER_PASSWORD to a strong, unique password before seeding production');
  }
  const check = staffPasswordSchema.safeParse(password);
  if (!check.success) throw new Error(`SEED_OWNER_PASSWORD: ${check.error.issues.map((i) => i.message).join('; ')}`);
  const role = await prisma.role.findUniqueOrThrow({ where: { code: RoleCode.Owner } });
  await prisma.staffUser.upsert({
    where: { email },
    create: { email, fullName: 'Chủ cửa hàng', passwordHash: await argon2.hash(password, { type: argon2.argon2id }), roleId: role.id },
    update: {},
  });
}

const CATEGORIES = [
  { name: 'Chăm sóc da mặt', children: ['Sữa rửa mặt', 'Toner', 'Serum', 'Kem dưỡng'] },
  { name: 'Chống nắng', children: [] },
  { name: 'Trang điểm', children: ['Son môi', 'Kem nền'] },
  { name: 'Chăm sóc cơ thể', children: ['Sữa tắm', 'Dưỡng thể'] },
  { name: 'Chăm sóc tóc', children: ['Dầu gội', 'Dầu xả'] },
];

const BRANDS = [
  { name: 'Thương hiệu mẫu A', origin: 'Hàn Quốc' },
  { name: 'Thương hiệu mẫu B', origin: 'Nhật Bản' },
  { name: 'Thương hiệu mẫu C', origin: 'Việt Nam' },
  { name: 'Thương hiệu mẫu D', origin: 'Pháp' },
];

interface SampleProduct {
  name: string;
  category: string;
  brand: number;
  featured?: boolean;
  variants: { suffix: string; name: string; price: number | null; moq: number; stock: number; tiers?: [number, number][] }[];
}

const PRODUCTS: SampleProduct[] = [
  { name: 'Sữa rửa mặt dịu nhẹ (mẫu)', category: 'Sữa rửa mặt', brand: 0, featured: true, variants: [
    { suffix: '100', name: 'Chai 100ml', price: 85000, moq: 12, stock: 480, tiers: [[48, 80000], [120, 75000]] },
    { suffix: '200', name: 'Chai 200ml', price: 145000, moq: 12, stock: 240, tiers: [[48, 138000], [120, 130000]] },
  ] },
  { name: 'Toner cân bằng ẩm (mẫu)', category: 'Toner', brand: 1, featured: true, variants: [
    { suffix: '150', name: 'Chai 150ml', price: 120000, moq: 10, stock: 300, tiers: [[50, 112000]] },
  ] },
  { name: 'Serum dưỡng sáng (mẫu)', category: 'Serum', brand: 0, featured: true, variants: [
    { suffix: '30', name: 'Lọ 30ml', price: 210000, moq: 6, stock: 150, tiers: [[24, 198000], [60, 185000]] },
    { suffix: '30-T24', name: 'Thùng 24 lọ 30ml', price: 4560000, moq: 1, stock: 6 },
  ] },
  { name: 'Kem dưỡng ẩm ban đêm (mẫu)', category: 'Kem dưỡng', brand: 3, variants: [
    { suffix: '50', name: 'Hũ 50g', price: 265000, moq: 6, stock: 90, tiers: [[36, 250000]] },
  ] },
  { name: 'Kem chống nắng SPF50 (mẫu)', category: 'Chống nắng', brand: 1, featured: true, variants: [
    { suffix: '50', name: 'Tuýp 50ml', price: 175000, moq: 12, stock: 600, tiers: [[60, 165000], [240, 155000]] },
  ] },
  { name: 'Son lì lâu trôi (mẫu)', category: 'Son môi', brand: 2, featured: true, variants: [
    { suffix: 'DO', name: 'Màu đỏ', price: 95000, moq: 20, stock: 400 },
    { suffix: 'CAM', name: 'Màu cam đất', price: 95000, moq: 20, stock: 0 },
    { suffix: 'HONG', name: 'Màu hồng', price: 95000, moq: 20, stock: 220 },
  ] },
  { name: 'Kem nền mỏng nhẹ (mẫu)', category: 'Kem nền', brand: 3, variants: [
    { suffix: '30', name: 'Tuýp 30ml', price: null, moq: 10, stock: 80 },
  ] },
  { name: 'Sữa tắm hương hoa (mẫu)', category: 'Sữa tắm', brand: 2, variants: [
    { suffix: '500', name: 'Chai 500ml', price: 98000, moq: 24, stock: 720, tiers: [[96, 92000]] },
  ] },
  { name: 'Dưỡng thể mềm mịn (mẫu)', category: 'Dưỡng thể', brand: 0, variants: [
    { suffix: '250', name: 'Chai 250ml', price: 135000, moq: 12, stock: 5 },
  ] },
  { name: 'Dầu gội thảo mộc (mẫu)', category: 'Dầu gội', brand: 2, variants: [
    { suffix: '400', name: 'Chai 400ml', price: 110000, moq: 24, stock: 360, tiers: [[96, 103000]] },
  ] },
];

async function seedCatalog() {
  const catIds = new Map<string, string>();
  let order = 0;
  for (const c of CATEGORIES) {
    const parent = await prisma.category.upsert({
      where: { slug: slugify(c.name) },
      create: { name: c.name, slug: slugify(c.name), sortOrder: order++, isFeatured: true, imageUrl: img(c.name) },
      update: {},
    });
    catIds.set(c.name, parent.id);
    for (const child of c.children) {
      const cc = await prisma.category.upsert({
        where: { slug: slugify(child) },
        create: { name: child, slug: slugify(child), parentId: parent.id, sortOrder: order++ },
        update: {},
      });
      catIds.set(child, cc.id);
    }
  }

  const brandIds: string[] = [];
  for (const b of BRANDS) {
    const brand = await prisma.brand.upsert({
      where: { slug: slugify(b.name) },
      create: { name: b.name, slug: slugify(b.name), origin: b.origin },
      update: {},
    });
    brandIds.push(brand.id);
  }

  const supplier = await prisma.supplier.upsert({
    where: { code: 'NCC001' },
    create: { code: 'NCC001', name: 'Nhà cung cấp mẫu', contactName: 'Người liên hệ mẫu', phone: '0900000000', email: 'ncc@example.com' },
    update: {},
  });

  let skuIndex = 1;
  for (const p of PRODUCTS) {
    const slug = slugify(p.name);
    const exists = await prisma.product.findUnique({ where: { slug } });
    const base = `SP${String(skuIndex++).padStart(3, '0')}`;
    if (exists) continue;
    await prisma.product.create({
      data: {
        name: p.name,
        slug,
        shortDescription: 'Mô tả ngắn mẫu – thông tin thật do nhà cung cấp cung cấp.',
        description: '<p>Đây là sản phẩm <strong>mẫu</strong> dùng cho môi trường phát triển.</p>',
        categoryId: catIds.get(p.category)!,
        brandId: brandIds[p.brand],
        origin: BRANDS[p.brand]!.origin,
        status: 'PUBLISHED',
        publishedAt: new Date(),
        isFeatured: p.featured ?? false,
        images: { create: [{ url: img(p.name), alt: p.name }] },
        attributes: { create: [{ name: 'Loại da', value: 'Mọi loại da' }] },
        variants: {
          create: p.variants.map((v, i) => ({
            sku: `${base}-${v.suffix}`,
            name: v.name,
            basePrice: v.price,
            moq: v.moq,
            stockOnHand: v.stock,
            sortOrder: i,
            priceTiers: { create: (v.tiers ?? []).map(([minQty, unitPrice]) => ({ minQty, unitPrice })) },
            supplyItems: v.price
              ? { create: [{ supplierId: supplier.id, costPrice: Math.round(v.price * 0.6), leadTimeDays: 7, isPreferred: true }] }
              : undefined,
          })),
        },
      },
    });
  }
}

const PAGES = [
  { slug: 'gioi-thieu', title: 'Giới thiệu' },
  { slug: 'chinh-sach-giao-hang', title: 'Chính sách giao hàng' },
  { slug: 'chinh-sach-doi-tra', title: 'Chính sách đổi trả' },
  { slug: 'chinh-sach-thanh-toan', title: 'Chính sách thanh toán' },
  { slug: 'chinh-sach-bao-mat', title: 'Chính sách bảo mật' },
];

async function seedContent() {
  for (const p of PAGES) {
    await prisma.page.upsert({
      where: { slug: p.slug },
      create: {
        slug: p.slug,
        title: p.title,
        status: 'PUBLISHED',
        content: `<p>Nội dung "${p.title}" đang được cập nhật. Chủ doanh nghiệp vui lòng chỉnh sửa trong Admin → Nội dung → Trang.</p>`,
      },
      update: {},
    });
  }
  if ((await prisma.banner.count()) === 0) {
    await prisma.banner.createMany({
      data: [
        { title: 'Nguồn mỹ phẩm sỉ chính hãng', subtitle: 'Giá tốt theo số lượng – giao hàng toàn quốc', imageUrl: 'https://placehold.co/1600x600/fbcfe8/9d174d/png?text=Banner+1', linkUrl: '/san-pham', sortOrder: 0 },
        { title: 'Gửi yêu cầu báo giá trong 1 phút', subtitle: 'Nhận báo giá riêng cho đơn số lượng lớn', imageUrl: 'https://placehold.co/1600x600/f5d0fe/86198f/png?text=Banner+2', linkUrl: '/gio-hang', sortOrder: 1 },
      ],
    });
  }
  const settings: Record<string, unknown> = {
    company: { name: 'Mỹ Phẩm Sỉ (tên tạm)', phone: '0900 000 000', email: 'lienhe@example.com', address: 'Địa chỉ doanh nghiệp', taxCode: '' },
    bank: { bankBin: '970436', bankName: 'Vietcombank', accountNo: '0000000000', accountName: 'CONG TY MAU' },
    orderNotifyEmails: ['owner@example.com'],
    social: { facebook: '', instagram: '', zalo: '' },
  };
  for (const [key, value] of Object.entries(settings)) {
    await prisma.setting.upsert({ where: { key }, create: { key, value: value as object }, update: {} });
  }
  if ((await prisma.brandVoice.count()) === 0) {
    await prisma.brandVoice.create({
      data: {
        name: 'Mặc định',
        tone: 'Chuyên nghiệp, thân thiện, đáng tin cậy',
        audience: 'Chủ shop mỹ phẩm, đại lý và doanh nghiệp mua sỉ',
        rules: 'Nhấn mạnh hàng chính hãng, giá sỉ theo số lượng, giao hàng nhanh. Không cam kết công dụng y khoa.',
        bannedPhrases: ['trị dứt điểm', 'cam kết 100%', 'thần dược', 'hết mụn vĩnh viễn'],
        isDefault: true,
      },
    });
  }
}

async function main() {
  await seedRoles();
  await seedOwner();
  await seedCatalog();
  await seedContent();
  console.log('Seed completed');
}

try {
  await main();
} catch (e) {
  console.error(e);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}

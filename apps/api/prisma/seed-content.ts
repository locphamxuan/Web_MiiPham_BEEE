import { type PostTopic, slugify } from '@b2b/shared';
import type { Prisma, PrismaClient } from '../src/generated/prisma/client.js';
import posts from './seed-data/posts.json' with { type: 'json' };

const PAGES = [
  { slug: 'gioi-thieu', title: 'Giới thiệu' },
  { slug: 'chinh-sach-giao-hang', title: 'Chính sách giao hàng' },
  { slug: 'chinh-sach-doi-tra', title: 'Chính sách đổi trả' },
  { slug: 'chinh-sach-thanh-toan', title: 'Chính sách thanh toán' },
  { slug: 'chinh-sach-bao-mat', title: 'Chính sách bảo mật' },
];

const COMPANY = {
  name: 'XQ Beauty & Health',
  phone: '0903 066 233 - 0989 024 736',
  email: 'congtyxuanquynhh@gmail.com',
  address: 'D39 KDC Tân Tiến, P. Tân Thới Hiệp, TP. Hồ Chí Minh',
  taxCode: '',
};

/** Values written by the first version of this seed: replaced once, while nobody has edited them. */
const OLD_COMPANY: Record<string, string> = {
  name: 'Mỹ Phẩm Sỉ (tên tạm)',
  phone: '0900 000 000',
  email: 'lienhe@example.com',
  address: 'Địa chỉ doanh nghiệp',
};
const OLD_NOTIFY_EMAIL = 'owner@example.com';
const OLD_BANNERS = ['Nguồn mỹ phẩm sỉ chính hãng', 'Gửi yêu cầu báo giá trong 1 phút'];
const OLD_AUDIENCE = 'Chủ shop mỹ phẩm, đại lý và doanh nghiệp mua sỉ';

const BANNERS = [
  { title: 'Mỹ phẩm, thực phẩm chức năng và sâm Hàn Quốc', subtitle: 'Mua lẻ từ 1 sản phẩm, giá sỉ khi mua số lượng lớn', image: 'banner-tong-hop', linkUrl: '/san-pham' },
  { title: 'Hồng sâm Hàn Quốc cho gia đình và quà biếu', subtitle: 'Cao sâm, nước sâm, trà sâm và hộp quà', image: 'banner-sam', linkUrl: '/danh-muc/sam-han-quoc' },
  { title: 'Chăm sóc da mỗi ngày', subtitle: 'Làm sạch, dưỡng ẩm và chống nắng', image: 'banner-my-pham', linkUrl: '/danh-muc/my-pham' },
];

const BRAND_VOICE = {
  audience: 'Khách mua lẻ, chủ shop, đại lý và doanh nghiệp mua sỉ mỹ phẩm, thực phẩm chức năng, sâm Hàn Quốc',
  rules:
    'Khách mua được từ 1 sản phẩm, mua nhiều có giá sỉ. Không cam kết công dụng y khoa. Nội dung về thực phẩm chức năng và sâm luôn kèm câu: "Thực phẩm này không phải là thuốc, không có tác dụng thay thế thuốc chữa bệnh".',
};

async function seedPages(prisma: PrismaClient) {
  for (const p of PAGES) {
    await prisma.page.upsert({
      where: { slug: p.slug },
      create: {
        ...p,
        status: 'PUBLISHED',
        content: `<p>Nội dung "${p.title}" đang được cập nhật. Chủ doanh nghiệp vui lòng chỉnh sửa trong Admin → Nội dung → Trang.</p>`,
      },
      update: {},
    });
  }
}

async function seedPosts(prisma: PrismaClient, webUrl: string) {
  // One day apart, first in the file = newest.
  const now = Date.now();
  for (const [index, p] of posts.entries()) {
    const slug = slugify(p.title);
    await prisma.post.upsert({
      where: { slug },
      create: {
        slug,
        title: p.title,
        excerpt: p.excerpt,
        content: p.content,
        topic: p.topic as PostTopic,
        coverUrl: `${webUrl}/catalog/tin-${p.image}.webp`,
        status: 'PUBLISHED',
        publishedAt: new Date(now - index * 86_400_000),
      },
      update: {},
    });
  }
}

async function seedBanners(prisma: PrismaClient, webUrl: string) {
  await prisma.banner.deleteMany({ where: { title: { in: OLD_BANNERS }, imageUrl: { startsWith: 'https://placehold.co/' } } });
  if (await prisma.banner.count()) return;
  await prisma.banner.createMany({
    data: BANNERS.map(({ image, ...b }, sortOrder) => ({ ...b, imageUrl: `${webUrl}/catalog/${image}.webp`, sortOrder })),
  });
}

async function seedSettings(prisma: PrismaClient) {
  const defaults: Record<string, Prisma.InputJsonValue> = {
    company: COMPANY,
    bank: { bankBin: '970436', bankName: 'Vietcombank', accountNo: '0000000000', accountName: 'CONG TY MAU' },
    orderNotifyEmails: [COMPANY.email],
    social: { facebook: '', instagram: '', zalo: '' },
  };
  for (const [key, value] of Object.entries(defaults)) {
    await prisma.setting.upsert({ where: { key }, create: { key, value }, update: {} });
  }

  const company = (await prisma.setting.findUniqueOrThrow({ where: { key: 'company' } })).value as Record<string, string>;
  const stale = Object.keys(OLD_COMPANY).filter((k) => company[k] === OLD_COMPANY[k]);
  if (stale.length) {
    const fresh = Object.fromEntries(stale.map((k) => [k, COMPANY[k as keyof typeof COMPANY]]));
    await prisma.setting.update({ where: { key: 'company' }, data: { value: { ...company, ...fresh } } });
  }

  const emails = (await prisma.setting.findUniqueOrThrow({ where: { key: 'orderNotifyEmails' } })).value as string[];
  if (emails.includes(OLD_NOTIFY_EMAIL)) {
    const value = [...new Set(emails.map((e) => (e === OLD_NOTIFY_EMAIL ? COMPANY.email : e)))];
    await prisma.setting.update({ where: { key: 'orderNotifyEmails' }, data: { value } });
  }
}

async function seedBrandVoice(prisma: PrismaClient) {
  await prisma.brandVoice.updateMany({ where: { isDefault: true, audience: OLD_AUDIENCE }, data: BRAND_VOICE });
  if (await prisma.brandVoice.count()) return;
  await prisma.brandVoice.create({
    data: {
      name: 'Mặc định',
      tone: 'Chuyên nghiệp, thân thiện, đáng tin cậy',
      ...BRAND_VOICE,
      bannedPhrases: ['trị dứt điểm', 'cam kết 100%', 'thần dược', 'hết mụn vĩnh viễn', 'chữa khỏi bệnh'],
      isDefault: true,
    },
  });
}

export async function seedContent(prisma: PrismaClient, webUrl: string) {
  await seedPages(prisma);
  await seedPosts(prisma, webUrl);
  await seedBanners(prisma, webUrl);
  await seedSettings(prisma);
  await seedBrandVoice(prisma);
}

import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { DEFAULT_ROLE_PERMISSIONS, RoleCode } from '@b2b/shared';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/bootstrap.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { hashPassword } from '../src/modules/auth/password.js';

export async function createApp(overrides: { token: unknown; value: unknown }[] = []) {
  let builder = Test.createTestingModule({ imports: [AppModule] });
  for (const o of overrides) builder = builder.overrideProvider(o.token as never).useValue(o.value);
  const moduleRef = await builder.compile();
  const app = moduleRef.createNestApplication({ logger: false });
  configureApp(app);
  await app.init();
  return { app, prisma: app.get(PrismaService) };
}

export const PASSWORD = 'Test12345!';

export async function seedBase(prisma: PrismaService) {
  const roles: Record<string, string> = {};
  for (const code of Object.values(RoleCode)) {
    const r = await prisma.role.upsert({ where: { code }, create: { code, name: code, permissions: DEFAULT_ROLE_PERMISSIONS[code], isSystem: true }, update: {} });
    roles[code] = r.id;
  }
  const hash = await hashPassword(PASSWORD);
  for (const code of Object.values(RoleCode)) {
    const email = `${code.toLowerCase()}@test.local`;
    await prisma.staffUser.upsert({ where: { email }, create: { email, fullName: code, passwordHash: hash, roleId: roles[code]! }, update: {} });
  }
  await prisma.setting.upsert({
    where: { key: 'bank' },
    create: { key: 'bank', value: { bankBin: '970436', bankName: 'VCB', accountNo: '0123456789', accountName: 'TEST' } },
    update: {},
  });
  const category = await prisma.category.create({ data: { name: 'Serum', slug: `serum-${Date.now()}` } });
  const supplier = await prisma.supplier.create({ data: { code: `S${Date.now()}`, name: 'Secret Supplier Co' } });
  const product = await prisma.product.create({
    data: {
      name: 'Serum Test',
      slug: `serum-test-${Date.now()}`,
      shortDescription: 'desc',
      categoryId: category.id,
      status: 'PUBLISHED',
      priceFrom: 100_000,
      publishedAt: new Date(),
      images: { create: [{ url: 'https://example.com/a.png' }] },
      variants: {
        create: [
          {
            sku: `SER-30-${Date.now()}`,
            name: '30ml',
            basePrice: 100_000,
            moq: 10,
            stockOnHand: 1000,
            priceTiers: { create: [{ minQty: 50, unitPrice: 90_000 }] },
            supplyItems: { create: [{ supplierId: supplier.id, costPrice: 55_555 }] },
          },
          { sku: `SER-CONTACT-${Date.now()}`, name: 'Thùng', basePrice: null, moq: 1, stockOnHand: 10 },
        ],
      },
    },
    include: { variants: { orderBy: { sku: 'asc' } } },
  });
  const priced = product.variants.find((v) => v.basePrice != null)!;
  const contact = product.variants.find((v) => v.basePrice == null)!;
  return { product, priced, contact, category };
}

export async function staffAgent(app: INestApplication, role: string) {
  const agent = request.agent(app.getHttpServer());
  const res = await agent.post('/api/v1/admin/auth/login').send({ email: `${role.toLowerCase()}@test.local`, password: PASSWORD });
  if (res.status !== 200) throw new Error(`login failed for ${role}: ${res.status} ${JSON.stringify(res.body)}`);
  return agent;
}

export const contact = { fullName: 'Nguyễn Văn A', phone: '0912345678', email: 'khach@test.local', companyName: 'Shop A' };
export const shipping = { address: '1 Lê Lợi, Phường Bến Nghé', province: 'TP. Hồ Chí Minh' };

/** Recursively collects every key in a JSON payload. */
export function allKeys(v: unknown, acc = new Set<string>()): Set<string> {
  if (Array.isArray(v)) v.forEach((x) => allKeys(x, acc));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) (acc.add(k), allKeys(x, acc));
  return acc;
}

const RUN = Date.now().toString(36);
/** Run-unique email so repeated test runs never collide. */
export const uniqueEmail = (name: string) => `${name}.${RUN}@test.local`;
/** Random valid Vietnamese mobile number. */
export const uniquePhone = () => `09${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`;

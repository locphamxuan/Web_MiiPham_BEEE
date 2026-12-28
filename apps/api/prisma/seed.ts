/**
 * Idempotent seed: creates what is missing and never overwrites what staff edited. The catalog is SAMPLE data
 * (names, prices, stock and drawings are made up); replace it in the Admin Dashboard before selling.
 */
import { PrismaPg } from '@prisma/adapter-pg';
import argon2 from 'argon2';
import { DEFAULT_ROLE_PERMISSIONS, RoleCode, staffPasswordSchema } from '@b2b/shared';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { env } from '../src/config/env.js';
import { seedCatalog } from './seed-catalog.js';
import { seedContent } from './seed-content.js';

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: env().DATABASE_URL }) });

const ROLE_NAMES: Record<RoleCode, string> = {
  OWNER: 'Chủ doanh nghiệp',
  SALES: 'Kinh doanh',
  WAREHOUSE: 'Kho vận',
  MARKETING: 'Marketing',
  IMPORTER: 'Nhập hàng',
};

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

async function main() {
  await seedRoles();
  await seedOwner();
  // Sample pictures are static files of the storefront (frontend repo: apps/web/public/catalog).
  const webUrl = env().WEB_URL.replace(/\/$/, '');
  await seedCatalog(prisma, webUrl);
  await seedContent(prisma, webUrl);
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

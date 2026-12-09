import { config } from 'dotenv';
import path from 'node:path';
import { defineConfig } from 'prisma/config';

config({ path: path.resolve(import.meta.dirname, '../../.env') });

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations', seed: 'tsx prisma/seed.ts' },
  // `prisma generate` needs no database, so a fresh clone / CI install works without DATABASE_URL;
  // migrate/seed commands still fail fast on the empty URL.
  datasource: { url: process.env.DATABASE_URL ?? '' },
});

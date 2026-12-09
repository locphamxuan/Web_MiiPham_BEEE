import { execSync } from 'node:child_process';

/** Applies pending migrations to the test DB (non-destructive). Tests create run-unique data, so no reset is needed. */
export default function setup() {
  const url = process.env.TEST_DATABASE_URL ?? 'postgresql://b2b:b2b_dev_password@localhost:5432/b2b_test?schema=public';
  execSync('npx prisma migrate deploy', { stdio: 'inherit', env: { ...process.env, DATABASE_URL: url } });
}

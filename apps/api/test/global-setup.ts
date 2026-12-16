import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

/** Applies pending migrations to the test DB (non-destructive). Tests create run-unique data, so no reset is needed. */
export default function setup() {
  const url = process.env.TEST_DATABASE_URL ?? 'postgresql://b2b:b2b_dev_password@localhost:5432/b2b_test?schema=public';
  // Run the Prisma CLI from node_modules with the current Node binary: no PATH lookup involved.
  const prismaCli = createRequire(import.meta.url).resolve('prisma/build/index.js');
  execFileSync(process.execPath, [prismaCli, 'migrate', 'deploy'], { stdio: 'inherit', env: { ...process.env, DATABASE_URL: url } });
}

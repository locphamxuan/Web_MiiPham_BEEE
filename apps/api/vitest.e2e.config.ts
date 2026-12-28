import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

const TEST_DB = 'postgresql://b2b:b2b_dev_password@localhost:5432/b2b_test?schema=public';

export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    include: ['test/**/*.e2e.spec.ts'],
    environment: 'node',
    globalSetup: ['test/global-setup.ts'],
    // Empty token: a real one in the local .env must never be used by tests.
    env: { NODE_ENV: 'test', DATABASE_URL: process.env.TEST_DATABASE_URL ?? TEST_DB, TELEGRAM_BOT_TOKEN: '' },
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});

import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [swc.vite({ module: { type: 'es6' } })],
  test: {
    include: ['src/**/*.spec.ts'],
    environment: 'node',
    // Unit tests must not depend on a local .env or on CI env vars (turbo's strict env mode drops undeclared ones):
    // these placeholders only satisfy the env schema; no unit test talks to a database or real service.
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: 'postgresql://unit:unit@localhost:5432/unit',
      JWT_ACCESS_SECRET: 'unit-test-access-secret-0123456789abcdef',
      JWT_REFRESH_SECRET: 'unit-test-refresh-secret-0123456789abcdef',
      ENCRYPTION_KEY: 'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=',
      GEMINI_API_KEY: '',
      ANTHROPIC_API_KEY: '',
    },
  },
});

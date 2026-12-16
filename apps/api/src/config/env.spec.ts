import { describe, expect, it } from 'vitest';
import { Env, productionSecretIssues } from './env.js';

const base = {
  NODE_ENV: 'production',
  JWT_ACCESS_SECRET: 'a'.repeat(48),
  JWT_REFRESH_SECRET: 'b'.repeat(48),
  ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
} as Env;

describe('productionSecretIssues', () => {
  it('accepts real secrets and ignores non-production environments', () => {
    expect(productionSecretIssues(base)).toEqual([]);
    expect(productionSecretIssues({ ...base, NODE_ENV: 'development', JWT_ACCESS_SECRET: 'change-me-access-secret-at-least-32-chars' })).toEqual([]);
  });

  it('rejects the sample values from .env.example and reused JWT secrets', () => {
    const issues = productionSecretIssues({
      ...base,
      JWT_ACCESS_SECRET: 'change-me-access-secret-at-least-32-chars',
      JWT_REFRESH_SECRET: 'change-me-access-secret-at-least-32-chars',
      ENCRYPTION_KEY: 'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=',
    });
    expect(issues).toHaveLength(4);
  });
});

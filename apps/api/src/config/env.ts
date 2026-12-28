import { config as loadDotenv } from 'dotenv';
import path from 'node:path';
import { z } from 'zod';

loadDotenv({ path: path.resolve(import.meta.dirname, '../../../../.env'), quiet: true });
loadDotenv({ path: path.resolve(process.cwd(), '../../.env'), quiet: true });

/** Express "trust proxy": true/false, or a hop count. */
function parseTrustProxy(v: string): boolean | number {
  if (v === 'true') return true;
  if (v === 'false') return false;
  return Number(v);
}

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().default(4000),
  DATABASE_URL: z.string().url(),
  CORS_ORIGINS: z.string().default('http://localhost:3000,http://localhost:3001'),
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_REFRESH_SECRET: z.string().min(32),
  JWT_ACCESS_TTL: z.string().default('15m'),
  JWT_REFRESH_TTL_DAYS: z.coerce.number().int().positive().default(30),
  ENCRYPTION_KEY: z.string().refine((v) => Buffer.from(v, 'base64').length === 32, 'ENCRYPTION_KEY must be 32 bytes base64'),
  S3_ENDPOINT: z.string().default('http://localhost:8333'),
  S3_REGION: z.string().default('us-east-1'),
  S3_BUCKET: z.string().default('b2b-media'),
  S3_ACCESS_KEY: z.string().default(''),
  S3_SECRET_KEY: z.string().default(''),
  S3_PUBLIC_URL: z.string().default('http://localhost:8333/b2b-media'),
  SMTP_HOST: z.string().default('localhost'),
  SMTP_PORT: z.coerce.number().default(1025),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_FROM: z.string().default('XQ Beauty & Health <no-reply@example.com>'),
  WEB_URL: z.string().default('http://localhost:3000'),
  ADMIN_URL: z.string().default('http://localhost:3001'),
  ANTHROPIC_API_KEY: z.string().optional(),
  ANTHROPIC_MODEL: z.string().default('claude-opus-5-5'),
  // Which AI vendor generates marketing drafts: anthropic (Claude) or gemini (Google, has a free tier).
  AI_PROVIDER: z.enum(['anthropic', 'gemini']).default('anthropic'),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().default('gemini-3.8-flash'),
  META_APP_ID: z.string().optional(),
  META_APP_SECRET: z.string().optional(),
  META_GRAPH_VERSION: z.string().default('v27.0'),
  // Bot token from @BotFather: order/payment notifications for staff. Recipients are set in Admin → Cài đặt.
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  ZALO_APP_ID: z.string().optional(),
  ZALO_APP_SECRET: z.string().optional(),
  // Express "trust proxy": hop count, or "true" to use the left-most X-Forwarded-For (needed behind Next.js rewrite proxies).
  TRUST_PROXY: z
    .string()
    .default('1')
    .transform(parseTrustProxy),
  // In-process cron (scheduled posts, metrics). Disabled on serverless hosts, where /internal/cron/* is called instead.
  SCHEDULER_ENABLED: z
    .enum(['true', 'false'])
    .default(process.env.VERCEL || process.env.NETLIFY ? 'false' : 'true')
    .transform((v) => v === 'true'),
  // Shared secret for /internal/cron/* (Vercel Cron sends "Authorization: Bearer <CRON_SECRET>").
  CRON_SECRET: z.string().min(16).optional(),
});

const EXAMPLE_ENCRYPTION_KEY = 'MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=';
const PLACEHOLDER = /change-me|generate-with|example/i;

/** Production must not run with the sample secrets from .env.example (anyone could forge tokens or decrypt data). */
export function productionSecretIssues(e: Env): string[] {
  if (e.NODE_ENV !== 'production') return [];
  const issues: string[] = [];
  for (const key of ['JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET'] as const) {
    if (PLACEHOLDER.test(e[key])) issues.push(`${key} is still the sample value`);
  }
  if (e.JWT_ACCESS_SECRET === e.JWT_REFRESH_SECRET) issues.push('JWT_ACCESS_SECRET and JWT_REFRESH_SECRET must differ');
  if (e.ENCRYPTION_KEY === EXAMPLE_ENCRYPTION_KEY) issues.push('ENCRYPTION_KEY is still the sample value');
  if (e.CRON_SECRET && PLACEHOLDER.test(e.CRON_SECRET)) issues.push('CRON_SECRET is still the sample value');
  return issues;
}

export type Env = z.infer<typeof envSchema>;

let cached: Env | undefined;
export function env(): Env {
  if (!cached) {
    const parsed = envSchema.safeParse(process.env);
    if (!parsed.success) {
      throw new Error(`Invalid environment: ${JSON.stringify(parsed.error.flatten().fieldErrors)}`);
    }
    const issues = productionSecretIssues(parsed.data);
    if (issues.length) throw new Error(`Insecure production environment: ${issues.join('; ')}`);
    cached = parsed.data;
  }
  return cached;
}

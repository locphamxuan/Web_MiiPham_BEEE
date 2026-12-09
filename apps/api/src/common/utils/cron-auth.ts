import { UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'node:crypto';
import { env } from '../../config/env.js';

/** Vercel Cron (and any external scheduler) authenticates with "Authorization: Bearer <CRON_SECRET>". */
export function assertCronSecret(header: string | undefined) {
  const secret = env().CRON_SECRET;
  const expected = Buffer.from(`Bearer ${secret ?? ''}`);
  const given = Buffer.from(header ?? '');
  if (!secret || given.length !== expected.length || !timingSafeEqual(given, expected)) {
    throw new UnauthorizedException({ code: 'UNAUTHORIZED', message: 'Invalid cron secret' });
  }
}

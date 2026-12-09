import { Controller, Get, Headers, HttpCode, UnauthorizedException } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { timingSafeEqual } from 'node:crypto';
import { env } from '../../config/env.js';
import { SocialService } from './social.service.js';

/** Cron entry points for serverless hosts (e.g. Vercel Cron), where in-process timers do not run. */
@ApiExcludeController()
@SkipThrottle()
@Controller('internal/cron')
export class CronController {
  constructor(private readonly social: SocialService) {}

  private authorize(header: string | undefined) {
    const secret = env().CRON_SECRET;
    const expected = Buffer.from(`Bearer ${secret ?? ''}`);
    const given = Buffer.from(header ?? '');
    if (!secret || given.length !== expected.length || !timingSafeEqual(given, expected)) {
      throw new UnauthorizedException({ code: 'UNAUTHORIZED', message: 'Invalid cron secret' });
    }
  }

  @Get('social-scheduler')
  @HttpCode(200)
  async scheduler(@Headers('authorization') auth?: string) {
    this.authorize(auth);
    await this.social.runScheduler();
    return { ok: true };
  }

  @Get('social-metrics')
  @HttpCode(200)
  async metrics(@Headers('authorization') auth?: string) {
    this.authorize(auth);
    await this.social.refreshMetrics();
    return { ok: true };
  }
}

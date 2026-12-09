import { Controller, Get, Headers, HttpCode } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { assertCronSecret } from '../../common/utils/cron-auth.js';
import { SocialService } from './social.service.js';

/** Cron entry points for serverless hosts (e.g. Vercel Cron), where in-process timers do not run. */
@ApiExcludeController()
@SkipThrottle()
@Controller('internal/cron')
export class CronController {
  constructor(private readonly social: SocialService) {}

  @Get('social-scheduler')
  @HttpCode(200)
  async scheduler(@Headers('authorization') auth?: string) {
    assertCronSecret(auth);
    await this.social.runScheduler();
    return { ok: true };
  }

  @Get('social-metrics')
  @HttpCode(200)
  async metrics(@Headers('authorization') auth?: string) {
    assertCronSecret(auth);
    await this.social.refreshMetrics();
    return { ok: true };
  }
}

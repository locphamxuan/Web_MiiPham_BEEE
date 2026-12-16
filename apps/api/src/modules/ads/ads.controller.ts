import { Controller, Delete, Get, Headers, HttpCode, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiExcludeEndpoint, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { z } from 'zod';
import { adAccountSchema, adAccountUpdateSchema, adCampaignSchema, adCampaignUpdateSchema, adGenerateSchema, Permission } from '@b2b/shared';
import { StaffAuthGuard } from '../../common/guards/staff-auth.guard.js';
import { CurrentStaff, RequirePermissions, StaffPrincipal } from '../../common/decorators/auth.decorators.js';
import { ZBody, ZQuery } from '../../common/pipes/zod.pipe.js';
import { assertCronSecret } from '../../common/utils/cron-auth.js';
import { AdsService } from './ads.service.js';

const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(['DRAFT', 'AI_GENERATED', 'IN_REVIEW', 'APPROVED', 'ACTIVE', 'PAUSED', 'COMPLETED', 'FAILED', 'REJECTED']).optional(),
  adAccountId: z.string().optional(),
  productId: z.string().optional(),
});
const transitionSchema = z.object({ status: z.enum(['DRAFT', 'IN_REVIEW', 'APPROVED', 'REJECTED']), note: z.string().trim().max(500).optional() });
const noteSchema = z.object({ note: z.string().trim().max(500).optional() });

/** Paid ads on Meta. Spending money always needs a person with ads.approve (BR-11 extended to ads). */
@ApiTags('admin/ads')
@Controller('admin/ads')
@UseGuards(StaffAuthGuard)
export class AdsController {
  constructor(private readonly ads: AdsService) {}

  // Ad accounts
  @Get('accounts')
  @RequirePermissions(Permission.AdsManage)
  accounts() {
    return this.ads.listAccounts();
  }

  @Post('accounts')
  @RequirePermissions(Permission.AdsApprove, Permission.SocialConnect)
  createAccount(@ZBody(adAccountSchema) body: z.infer<typeof adAccountSchema>, @CurrentStaff() staff: StaffPrincipal) {
    return this.ads.createAccount(body, staff.id);
  }

  @Patch('accounts/:id')
  @RequirePermissions(Permission.AdsApprove)
  updateAccount(@Param('id') id: string, @ZBody(adAccountUpdateSchema) body: z.infer<typeof adAccountUpdateSchema>) {
    return this.ads.updateAccount(id, body);
  }

  @Post('accounts/:id/pause-all')
  @HttpCode(200)
  @RequirePermissions(Permission.AdsManage)
  pauseAll(@Param('id') id: string) {
    return this.ads.pauseAll(id);
  }

  // Campaigns
  @Get('campaigns')
  @RequirePermissions(Permission.AdsManage)
  list(@ZQuery(listQuery) q: z.infer<typeof listQuery>) {
    return this.ads.list(q);
  }

  @Get('campaigns/:id')
  @RequirePermissions(Permission.AdsManage)
  get(@Param('id') id: string) {
    return this.ads.get(id);
  }

  @Post('campaigns/generate')
  @RequirePermissions(Permission.AdsManage, Permission.CatalogRead)
  generate(@ZBody(adGenerateSchema) body: z.infer<typeof adGenerateSchema>, @CurrentStaff() staff: StaffPrincipal) {
    return this.ads.generate(body, staff.id);
  }

  @Post('campaigns')
  @RequirePermissions(Permission.AdsManage)
  create(@ZBody(adCampaignSchema) body: z.infer<typeof adCampaignSchema>, @CurrentStaff() staff: StaffPrincipal) {
    return this.ads.create(body, staff.id);
  }

  @Patch('campaigns/:id')
  @RequirePermissions(Permission.AdsManage)
  update(@Param('id') id: string, @ZBody(adCampaignUpdateSchema) body: z.infer<typeof adCampaignUpdateSchema>) {
    return this.ads.update(id, body);
  }

  @Post('campaigns/:id/status')
  @HttpCode(200)
  @RequirePermissions(Permission.AdsManage)
  transition(@Param('id') id: string, @ZBody(transitionSchema) body: z.infer<typeof transitionSchema>, @CurrentStaff() staff: StaffPrincipal) {
    return this.ads.transition(id, body.status, staff, body.note);
  }

  @Post('campaigns/:id/launch')
  @HttpCode(200)
  @RequirePermissions(Permission.AdsApprove)
  launch(@Param('id') id: string) {
    return this.ads.launch(id);
  }

  @Post('campaigns/:id/pause')
  @HttpCode(200)
  @RequirePermissions(Permission.AdsManage)
  pause(@Param('id') id: string, @ZBody(noteSchema) body: z.infer<typeof noteSchema>) {
    return this.ads.pause(id, body.note);
  }

  @Post('campaigns/:id/resume')
  @HttpCode(200)
  @RequirePermissions(Permission.AdsApprove)
  resume(@Param('id') id: string) {
    return this.ads.resume(id);
  }

  @Post('campaigns/:id/complete')
  @HttpCode(200)
  @RequirePermissions(Permission.AdsManage)
  complete(@Param('id') id: string) {
    return this.ads.complete(id);
  }

  @Post('campaigns/:id/sync-metrics')
  @HttpCode(200)
  @RequirePermissions(Permission.AdsManage)
  sync(@Param('id') id: string) {
    return this.ads.syncMetrics(id);
  }

  @Delete('campaigns/:id')
  @HttpCode(204)
  @RequirePermissions(Permission.AdsManage)
  remove(@Param('id') id: string) {
    return this.ads.remove(id);
  }
}

/** Serverless cron entry (Vercel Cron) for metrics sync / auto-complete. */
@Controller('internal/cron')
@SkipThrottle()
export class AdsCronController {
  constructor(private readonly ads: AdsService) {}

  @Get('ads-sync')
  @ApiExcludeEndpoint()
  @HttpCode(200)
  async sync(@Headers('authorization') auth?: string) {
    assertCronSecret(auth);
    await this.ads.syncAll();
    return { ok: true };
  }
}

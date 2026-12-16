import { Controller, Get, HttpCode, Param, Patch, Post, Put, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { Permission } from '@b2b/shared';
import { StaffAuthGuard } from '../../common/guards/staff-auth.guard.js';
import { CurrentStaff, RequirePermissions, StaffPrincipal } from '../../common/decorators/auth.decorators.js';
import { ApiZodBody, ZBody, ZQuery } from '../../common/pipes/zod.pipe.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { paginate, skipTake } from '../../common/utils/pagination.js';
import { AiContentService } from '../ai/ai-content.service.js';
import { POST_INCLUDE, SocialService } from './social.service.js';

const channel = z.enum(['FACEBOOK', 'INSTAGRAM', 'ZALO_OA']);
const connectSchema = z.object({
  channel,
  externalId: z.string().trim().min(1).max(100),
  name: z.string().trim().min(1).max(200),
  accessToken: z.string().trim().min(10).max(4000),
  refreshToken: z.string().trim().max(4000).optional(),
  tokenExpiresAt: z.coerce.date().optional(),
});
const generateSchema = z.object({
  productId: z.string(),
  socialAccountId: z.string(),
  goal: z.string().trim().max(300).optional(),
  instructions: z.string().trim().max(1000).optional(),
  count: z.number().int().min(1).max(5).default(3),
  scheduledAt: z.coerce.date().optional(),
});
const postSchema = z.object({
  socialAccountId: z.string(),
  productId: z.string().optional(),
  caption: z.string().trim().min(1).max(5000),
  hashtags: z.array(z.string().trim().min(1).max(60)).max(30).default([]),
  mediaUrls: z.array(z.string().url()).max(10).default([]),
  link: z.string().url().optional(),
  scheduledAt: z.coerce.date().optional(),
});
const updatePostSchema = z.object({
  caption: z.string().trim().min(1).max(5000).optional(),
  hashtags: z.array(z.string().trim().min(1).max(60)).max(30).optional(),
  mediaUrls: z.array(z.string().url()).max(10).optional(),
  link: z.string().url().nullish(),
  scheduledAt: z.coerce.date().nullish(),
});
const transitionSchema = z.object({ status: z.enum(['DRAFT', 'IN_REVIEW', 'APPROVED', 'REJECTED', 'SCHEDULED']), note: z.string().trim().max(500).optional() });
const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(['DRAFT', 'AI_GENERATED', 'IN_REVIEW', 'APPROVED', 'SCHEDULED', 'PUBLISHED', 'FAILED', 'REJECTED']).optional(),
  socialAccountId: z.string().optional(),
  productId: z.string().optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});
const metricsSchema = z.object({ reach: z.number().int().nonnegative().optional(), reactions: z.number().int().nonnegative().optional(), comments: z.number().int().nonnegative().optional(), shares: z.number().int().nonnegative().optional(), clicks: z.number().int().nonnegative().optional(), leads: z.number().int().nonnegative().optional() });
const voiceSchema = z.object({
  name: z.string().trim().min(1).max(80),
  tone: z.string().trim().min(3).max(300),
  audience: z.string().trim().min(3).max(300),
  rules: z.string().trim().max(3000).nullish(),
  bannedPhrases: z.array(z.string().trim().min(1).max(80)).max(100).default([]),
});
const copySchema = z.object({ instructions: z.string().trim().max(1000).optional() });

@ApiTags('admin/marketing')
@Controller('admin/marketing')
@UseGuards(StaffAuthGuard)
export class SocialController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly social: SocialService,
    private readonly ai: AiContentService,
    private readonly audit: AuditService,
  ) {}

  // Brand voice (AI-02)
  @Get('brand-voice')
  @RequirePermissions(Permission.MarketingRead)
  voice() {
    return this.prisma.brandVoice.findFirst({ where: { isDefault: true } });
  }

  @Put('brand-voice')
  @RequirePermissions(Permission.MarketingApprove)
  async setVoice(@ZBody(voiceSchema) body: z.infer<typeof voiceSchema>) {
    const existing = await this.prisma.brandVoice.findFirst({ where: { isDefault: true } });
    const v = existing
      ? await this.prisma.brandVoice.update({ where: { id: existing.id }, data: body })
      : await this.prisma.brandVoice.create({ data: { ...body, isDefault: true } });
    await this.audit.log({ action: 'brand_voice.update', entityType: 'BrandVoice', entityId: v.id, before: existing, after: v });
    return v;
  }

  // AI product copy (draft only – staff saves it into the product)
  @Post('ai/product-copy/:productId')
  @HttpCode(200)
  @RequirePermissions(Permission.MarketingWrite, Permission.CatalogRead)
  productCopy(@Param('productId') productId: string, @ZBody(copySchema) body: z.infer<typeof copySchema>, @CurrentStaff() staff: StaffPrincipal) {
    return this.ai.productCopy(productId, staff.id, body.instructions);
  }

  @Get('ai/generations')
  @RequirePermissions(Permission.MarketingRead)
  async generations(@ZQuery(z.object({ page: z.coerce.number().int().min(1).default(1), productId: z.string().optional() })) q: { page: number; productId?: string }) {
    const where = { productId: q.productId };
    const [items, total] = await Promise.all([
      this.prisma.aiGeneration.findMany({ where, orderBy: { createdAt: 'desc' }, ...skipTake(q.page, 20), include: { createdBy: { select: { fullName: true } }, product: { select: { name: true } } } }),
      this.prisma.aiGeneration.count({ where }),
    ]);
    return paginate(items, total, q.page, 20);
  }

  // Channels
  @Get('accounts')
  @RequirePermissions(Permission.MarketingRead)
  accounts() {
    return this.social.listAccounts();
  }

  @Post('accounts')
  @RequirePermissions(Permission.SocialConnect)
  @ApiZodBody(connectSchema)
  connect(@ZBody(connectSchema) body: z.infer<typeof connectSchema>, @CurrentStaff() staff: StaffPrincipal) {
    return this.social.connectAccount(body, staff.id);
  }

  @Post('accounts/facebook')
  @RequirePermissions(Permission.SocialConnect)
  connectFacebook(@ZBody(z.object({ userAccessToken: z.string().min(10).max(4000) })) body: { userAccessToken: string }, @CurrentStaff() staff: StaffPrincipal) {
    return this.social.connectFacebookFromUserToken(body.userAccessToken, staff.id);
  }

  @Patch('accounts/:id')
  @RequirePermissions(Permission.SocialConnect)
  updateAccount(@Param('id') id: string, @ZBody(z.object({ autoPublish: z.boolean().optional(), isActive: z.boolean().optional() })) body: { autoPublish?: boolean; isActive?: boolean }) {
    return this.social.updateAccount(id, body);
  }

  // Posts / content calendar (AI-03)
  @Get('posts')
  @RequirePermissions(Permission.MarketingRead)
  async posts(@ZQuery(listQuery) q: z.infer<typeof listQuery>) {
    const where = {
      status: q.status,
      socialAccountId: q.socialAccountId,
      productId: q.productId,
      ...(q.from || q.to ? { OR: [{ scheduledAt: { gte: q.from, lte: q.to } }, { publishedAt: { gte: q.from, lte: q.to } }] } : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.socialPost.findMany({ where, orderBy: [{ scheduledAt: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }], ...skipTake(q.page, q.pageSize), include: POST_INCLUDE }),
      this.prisma.socialPost.count({ where }),
    ]);
    return paginate(items, total, q.page, q.pageSize);
  }

  @Get('posts/:id')
  @RequirePermissions(Permission.MarketingRead)
  async post(@Param('id') id: string) {
    const [post, history] = await Promise.all([
      this.prisma.socialPost.findUniqueOrThrow({ where: { id }, include: { ...POST_INCLUDE, aiGeneration: { select: { id: true, model: true, createdAt: true } } } }),
      this.prisma.statusHistory.findMany({ where: { entityType: 'SocialPost', entityId: id }, orderBy: { createdAt: 'asc' } }),
    ]);
    return { ...post, history };
  }

  @Post('posts/generate')
  @RequirePermissions(Permission.MarketingWrite)
  @ApiZodBody(generateSchema)
  generate(@ZBody(generateSchema) body: z.infer<typeof generateSchema>, @CurrentStaff() staff: StaffPrincipal) {
    return this.social.generateDrafts(body, staff.id);
  }

  @Post('posts')
  @RequirePermissions(Permission.MarketingWrite)
  @ApiZodBody(postSchema)
  create(@ZBody(postSchema) body: z.infer<typeof postSchema>, @CurrentStaff() staff: StaffPrincipal) {
    return this.social.createManual(body, staff.id);
  }

  @Patch('posts/:id')
  @RequirePermissions(Permission.MarketingWrite)
  update(@Param('id') id: string, @ZBody(updatePostSchema) body: z.infer<typeof updatePostSchema>) {
    return this.social.update(id, body);
  }

  @Post('posts/:id/status')
  @HttpCode(200)
  @RequirePermissions(Permission.MarketingWrite)
  transition(@Param('id') id: string, @ZBody(transitionSchema) body: z.infer<typeof transitionSchema>, @CurrentStaff() staff: StaffPrincipal) {
    return this.social.transition(id, body.status, staff, body.note);
  }

  @Post('posts/:id/publish')
  @HttpCode(200)
  @RequirePermissions(Permission.MarketingApprove)
  publish(@Param('id') id: string, @CurrentStaff() staff: StaffPrincipal) {
    return this.social.publishNow(id, staff);
  }

  /** Manually entered metrics are tagged so reports can tell them apart from API data (AI-08). */
  @Put('posts/:id/metrics')
  @RequirePermissions(Permission.MarketingWrite)
  async metrics(@Param('id') id: string, @ZBody(metricsSchema) body: z.infer<typeof metricsSchema>) {
    const p = await this.prisma.socialPost.update({ where: { id }, data: { metrics: { ...body, source: 'manual' }, metricsUpdatedAt: new Date() } });
    await this.audit.log({ action: 'social_post.metrics_manual', entityType: 'SocialPost', entityId: id, after: body });
    return p;
  }
}

import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { canTransition, SOCIAL_POST_TRANSITIONS, SocialPostStatus } from '@b2b/shared';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { decrypt, encrypt } from '../../common/utils/crypto.js';
import { env } from '../../config/env.js';
import { AiContentService } from '../ai/ai-content.service.js';
import { FacebookPublisher, InstagramPublisher, PublishError, SocialPublisher, ZaloOaPublisher } from './publishers.js';

type Channel = 'FACEBOOK' | 'INSTAGRAM' | 'ZALO_OA';
const MAX_ATTEMPTS = 3;
const EDITABLE = new Set<SocialPostStatus>(['DRAFT', 'AI_GENERATED', 'IN_REVIEW', 'REJECTED', 'FAILED']);

export const POST_INCLUDE = {
  socialAccount: { select: { id: true, channel: true, name: true, autoPublish: true } },
  product: { select: { id: true, name: true, slug: true } },
  createdBy: { select: { id: true, fullName: true } },
  approvedBy: { select: { id: true, fullName: true } },
} as const;

@Injectable()
export class SocialService {
  private readonly logger = new Logger(SocialService.name);
  private readonly publishers: Record<Channel, SocialPublisher>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly ai: AiContentService,
    fb: FacebookPublisher,
    ig: InstagramPublisher,
    zalo: ZaloOaPublisher,
  ) {
    this.publishers = { FACEBOOK: fb, INSTAGRAM: ig, ZALO_OA: zalo };
  }

  // ───── Accounts ─────
  listAccounts() {
    return this.prisma.socialAccount.findMany({
      orderBy: { createdAt: 'asc' },
      omit: { accessTokenEnc: true, refreshTokenEnc: true },
      include: { connectedBy: { select: { fullName: true } }, _count: { select: { posts: true } } },
    });
  }

  async connectAccount(input: { channel: Channel; externalId: string; name: string; accessToken: string; refreshToken?: string; tokenExpiresAt?: Date }, staffId: string) {
    const data = {
      name: input.name,
      accessTokenEnc: encrypt(input.accessToken), // tokens are stored encrypted (AES-256-GCM)
      refreshTokenEnc: input.refreshToken ? encrypt(input.refreshToken) : null,
      tokenExpiresAt: input.tokenExpiresAt ?? null,
      isActive: true,
      connectedById: staffId,
    };
    const acc = await this.prisma.socialAccount.upsert({
      where: { channel_externalId: { channel: input.channel, externalId: input.externalId } },
      create: { channel: input.channel, externalId: input.externalId, ...data },
      update: data,
      omit: { accessTokenEnc: true, refreshTokenEnc: true },
    });
    await this.audit.log({ action: 'social.connect', entityType: 'SocialAccount', entityId: acc.id, after: { channel: acc.channel, externalId: acc.externalId, name: acc.name } });
    return acc;
  }

  async updateAccount(id: string, input: { autoPublish?: boolean; isActive?: boolean }) {
    const acc = await this.prisma.socialAccount.update({ where: { id }, data: input, omit: { accessTokenEnc: true, refreshTokenEnc: true } });
    await this.audit.log({ action: 'social.account_update', entityType: 'SocialAccount', entityId: id, after: input });
    return acc;
  }

  /** Facebook Login: exchanges a user token for page tokens and links Pages + their Instagram business accounts. */
  async connectFacebookFromUserToken(userToken: string, staffId: string) {
    const e = env();
    if (!e.META_APP_ID || !e.META_APP_SECRET) throw new BadRequestException({ code: 'META_NOT_CONFIGURED', message: 'Chưa cấu hình META_APP_ID / META_APP_SECRET' });
    const base = `https://graph.facebook.com/${e.META_GRAPH_VERSION}`;
    const ll = (await (await fetch(`${base}/oauth/access_token?${new URLSearchParams({ grant_type: 'fb_exchange_token', client_id: e.META_APP_ID, client_secret: e.META_APP_SECRET, fb_exchange_token: userToken })}`)).json()) as { access_token?: string; error?: { message: string } };
    if (!ll.access_token) throw new BadRequestException({ code: 'META_TOKEN_INVALID', message: ll.error?.message ?? 'Token Facebook không hợp lệ' });
    const pages = (await (await fetch(`${base}/me/accounts?${new URLSearchParams({ fields: 'id,name,access_token,instagram_business_account{id,username}', access_token: ll.access_token })}`)).json()) as {
      data?: { id: string; name: string; access_token: string; instagram_business_account?: { id: string; username?: string } }[];
    };
    const connected = [];
    for (const p of pages.data ?? []) {
      connected.push(await this.connectAccount({ channel: 'FACEBOOK', externalId: p.id, name: p.name, accessToken: p.access_token }, staffId));
      if (p.instagram_business_account) {
        connected.push(
          await this.connectAccount({ channel: 'INSTAGRAM', externalId: p.instagram_business_account.id, name: p.instagram_business_account.username ?? `${p.name} (Instagram)`, accessToken: p.access_token }, staffId),
        );
      }
    }
    return connected;
  }

  // ───── Posts ─────
  async generateDrafts(input: { productId: string; socialAccountId: string; goal?: string; count: number; instructions?: string; scheduledAt?: Date }, staffId: string) {
    const account = await this.prisma.socialAccount.findFirst({ where: { id: input.socialAccountId, isActive: true } });
    if (!account) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Không tìm thấy kênh đăng bài' });
    const product = await this.prisma.product.findUniqueOrThrow({ where: { id: input.productId }, include: { images: { orderBy: { sortOrder: 'asc' }, take: 1 } } });
    const res = await this.ai.captions(input.productId, staffId, { channel: account.channel, goal: input.goal, count: input.count, instructions: input.instructions });
    const posts = [];
    for (const v of res.variants) {
      // AI-04: content goes straight to the schedule only when the owner enabled auto-publish for this channel
      // and the compliance scan found nothing; otherwise a human must review it.
      const auto = account.autoPublish && v.warnings.length === 0 && input.scheduledAt;
      const post = await this.prisma.socialPost.create({
        data: {
          socialAccountId: account.id,
          productId: input.productId,
          status: auto ? 'SCHEDULED' : 'AI_GENERATED',
          caption: `${v.caption}\n\n${v.cta}`.trim(),
          hashtags: v.hashtags.map((h) => h.replace(/^#/, '')),
          mediaUrls: product.images.map((i) => i.url),
          link: `${env().WEB_URL}/san-pham/${product.slug}`,
          scheduledAt: input.scheduledAt ?? null,
          aiGenerationId: res.generationId,
          createdById: staffId,
          error: v.warnings.length ? `Cần kiểm tra: ${v.warnings.join(', ')}` : null,
        },
        include: POST_INCLUDE,
      });
      await this.audit.statusChange('SocialPost', post.id, null, post.status, auto ? 'Tự động lên lịch (kênh bật auto-publish)' : 'AI tạo nháp');
      posts.push(post);
    }
    return posts;
  }

  async createManual(input: { socialAccountId: string; productId?: string; caption: string; hashtags: string[]; mediaUrls: string[]; link?: string; scheduledAt?: Date }, staffId: string) {
    const post = await this.prisma.socialPost.create({ data: { ...input, status: 'DRAFT', createdById: staffId }, include: POST_INCLUDE });
    await this.audit.statusChange('SocialPost', post.id, null, 'DRAFT');
    return post;
  }

  async update(id: string, input: { caption?: string; hashtags?: string[]; mediaUrls?: string[]; link?: string | null; scheduledAt?: Date | null }) {
    const post = await this.prisma.socialPost.findUniqueOrThrow({ where: { id } });
    if (!EDITABLE.has(post.status)) throw new ConflictException({ code: 'POST_LOCKED', message: 'Bài đã duyệt/đã đăng, không thể sửa. Hãy đưa về nháp trước.' });
    const updated = await this.prisma.socialPost.update({ where: { id }, data: input, include: POST_INCLUDE });
    await this.audit.log({ action: 'social_post.update', entityType: 'SocialPost', entityId: id, before: { caption: post.caption }, after: input });
    return updated;
  }

  async transition(id: string, to: SocialPostStatus, actor: { id: string; permissions: string[] }, note?: string) {
    const post = await this.prisma.socialPost.findUniqueOrThrow({ where: { id } });
    if (!canTransition(SOCIAL_POST_TRANSITIONS, post.status, to)) {
      throw new BadRequestException({ code: 'INVALID_TRANSITION', message: `Không thể chuyển bài từ ${post.status} sang ${to}` });
    }
    if (['APPROVED', 'REJECTED', 'SCHEDULED'].includes(to) && !actor.permissions.includes('marketing.approve')) {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Bạn không có quyền duyệt bài' });
    }
    if (to === 'SCHEDULED' && (!post.scheduledAt || post.scheduledAt < new Date(Date.now() - 60_000))) {
      throw new BadRequestException({ code: 'INVALID_SCHEDULE', message: 'Vui lòng chọn thời gian đăng trong tương lai' });
    }
    const data: Record<string, unknown> = { status: to };
    if (to === 'APPROVED' || (to === 'SCHEDULED' && !post.approvedById)) Object.assign(data, { approvedById: actor.id, approvedAt: new Date() });
    if (to === 'DRAFT') Object.assign(data, { approvedById: null, approvedAt: null, error: null, attempts: 0 });
    const updated = await this.prisma.socialPost.update({ where: { id }, data, include: POST_INCLUDE });
    await this.audit.statusChange('SocialPost', id, post.status, to, note);
    return updated;
  }

  /** Publish an approved post immediately. */
  async publishNow(id: string, actor: { id: string; permissions: string[] }) {
    if (!actor.permissions.includes('marketing.approve')) throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Bạn không có quyền đăng bài' });
    const post = await this.prisma.socialPost.findUniqueOrThrow({ where: { id } });
    if (!['APPROVED', 'SCHEDULED', 'FAILED'].includes(post.status) || !post.approvedById) {
      throw new ConflictException({ code: 'NOT_APPROVED', message: 'Bài phải được duyệt trước khi đăng' });
    }
    await this.doPublish(id);
    return this.prisma.socialPost.findUniqueOrThrow({ where: { id }, include: POST_INCLUDE });
  }

  /** Every minute: publish due scheduled posts. SKIP LOCKED makes concurrent runners safe (no double posting). */
  @Cron(CronExpression.EVERY_MINUTE)
  async runScheduler() {
    if (env().NODE_ENV === 'test') return;
    const due = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT id FROM "SocialPost" WHERE status = 'SCHEDULED' AND "scheduledAt" <= now() AND attempts < ${MAX_ATTEMPTS}
      ORDER BY "scheduledAt" LIMIT 10`;
    for (const { id } of due) await this.doPublish(id).catch((err) => this.logger.error({ err: String(err), id }, 'publish failed'));
  }

  async doPublish(id: string) {
    // Claim the post atomically so that only one worker publishes it.
    const claimed = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "SocialPost" WHERE id = ${id} AND status IN ('APPROVED','SCHEDULED','FAILED') FOR UPDATE SKIP LOCKED`;
      if (!rows.length) return null;
      return tx.socialPost.update({ where: { id }, data: { attempts: { increment: 1 } }, include: { socialAccount: true } });
    });
    if (!claimed) return;
    const acc = claimed.socialAccount;
    try {
      if (!acc.isActive) throw new PublishError('Kênh đã bị tắt', false);
      const result = await this.publishers[acc.channel].publish({
        externalId: acc.externalId,
        accessToken: decrypt(acc.accessTokenEnc),
        caption: claimed.caption,
        hashtags: claimed.hashtags,
        mediaUrls: claimed.mediaUrls,
        link: claimed.link,
      });
      await this.prisma.socialPost.update({ where: { id }, data: { status: 'PUBLISHED', publishedAt: new Date(), externalPostId: result.externalPostId, externalUrl: result.externalUrl, error: null } });
      await this.audit.statusChange('SocialPost', id, claimed.status, 'PUBLISHED', `Đăng lên ${acc.channel}`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const retry = err instanceof PublishError && err.retryable && claimed.attempts < MAX_ATTEMPTS && claimed.status === 'SCHEDULED';
      await this.prisma.socialPost.update({ where: { id }, data: { status: retry ? 'SCHEDULED' : 'FAILED', error: message.slice(0, 1000) } });
      if (!retry) await this.audit.statusChange('SocialPost', id, claimed.status, 'FAILED', message.slice(0, 300));
      throw err;
    }
  }

  /** Hourly: refresh engagement metrics of posts published in the last 30 days (AI-08). */
  @Cron(CronExpression.EVERY_HOUR)
  async refreshMetrics() {
    if (env().NODE_ENV === 'test') return;
    const posts = await this.prisma.socialPost.findMany({
      where: { status: 'PUBLISHED', externalPostId: { not: null }, publishedAt: { gte: new Date(Date.now() - 30 * 86_400_000) } },
      include: { socialAccount: true },
      take: 200,
    });
    for (const p of posts) {
      try {
        const m = await this.publishers[p.socialAccount.channel].metrics(p.externalPostId!, decrypt(p.socialAccount.accessTokenEnc));
        if (m) await this.prisma.socialPost.update({ where: { id: p.id }, data: { metrics: { ...m, source: 'api' }, metricsUpdatedAt: new Date() } });
      } catch (err) {
        this.logger.warn({ err: String(err), id: p.id }, 'metrics refresh failed');
      }
    }
  }
}

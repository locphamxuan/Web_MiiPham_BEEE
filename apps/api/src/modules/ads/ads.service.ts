import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { AD_CAMPAIGN_TRANSITIONS, AdCampaignStatus, canTransition, formatVnd, Permission } from '@b2b/shared';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { AiContentService } from '../ai/ai-content.service.js';
import { decrypt, encrypt } from '../../common/utils/crypto.js';
import { env } from '../../config/env.js';
import { paginate, skipTake } from '../../common/utils/pagination.js';
import { PublishError } from '../social/publishers.js';
import { MetaAdsClient } from './meta-ads.client.js';

type Actor = { id: string; permissions: string[] };
type Objective = 'AWARENESS' | 'TRAFFIC' | 'ENGAGEMENT';
interface Targeting {
  ageMin: number;
  ageMax: number;
  genders: 'ALL' | 'MALE' | 'FEMALE';
  interests: string[];
}
interface CampaignInput {
  name: string;
  objective: Objective;
  primaryText: string;
  headline: string;
  description?: string | null;
  callToAction: string;
  imageUrl?: string | null;
  link: string;
  dailyBudget: number;
  startAt: Date;
  endAt: Date;
  targeting: Targeting;
}

const MAX_DURATION_DAYS = 90;
const DAY_MS = 86_400_000;
/** Content can only be changed before it runs; any change drops a previous approval. */
const EDITABLE = new Set<AdCampaignStatus>(['DRAFT', 'AI_GENERATED', 'IN_REVIEW', 'REJECTED', 'FAILED']);
const ACCOUNT_OMIT = { accessTokenEnc: true } as const;

export const CAMPAIGN_INCLUDE = {
  adAccount: { select: { id: true, name: true, externalId: true, dailyBudgetCap: true, isActive: true } },
  product: { select: { id: true, name: true, slug: true } },
  createdBy: { select: { id: true, fullName: true } },
  approvedBy: { select: { id: true, fullName: true } },
} as const;

@Injectable()
export class AdsService {
  private readonly logger = new Logger(AdsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly ai: AiContentService,
    private readonly meta: MetaAdsClient,
  ) {}

  // ───── Ad accounts ─────
  /** Accounts with how much of the daily cap is already committed by running campaigns. */
  async listAccounts() {
    const [accounts, running] = await Promise.all([
      this.prisma.adAccount.findMany({
        orderBy: { createdAt: 'asc' },
        omit: ACCOUNT_OMIT,
        include: { connectedBy: { select: { fullName: true } }, _count: { select: { campaigns: { where: { status: 'ACTIVE', deletedAt: null } } } } },
      }),
      this.prisma.adCampaign.groupBy({ by: ['adAccountId'], where: { status: 'ACTIVE', deletedAt: null }, _sum: { dailyBudget: true } }),
    ]);
    const used = new Map(running.map((r) => [r.adAccountId, r._sum.dailyBudget ?? 0n]));
    return accounts.map((a) => {
      const runningDailyBudget = used.get(a.id) ?? 0n;
      return { ...a, runningDailyBudget, remainingDailyBudget: a.dailyBudgetCap > runningDailyBudget ? a.dailyBudgetCap - runningDailyBudget : 0n };
    });
  }

  async createAccount(input: { name: string; externalId: string; pageId: string; accessToken: string; dailyBudgetCap: number }, staffId: string) {
    const acc = await this.prisma.adAccount.create({
      data: {
        name: input.name,
        externalId: input.externalId,
        pageId: input.pageId,
        accessTokenEnc: encrypt(input.accessToken), // AES-256-GCM at rest, never returned
        dailyBudgetCap: BigInt(input.dailyBudgetCap),
        connectedById: staffId,
      },
      omit: ACCOUNT_OMIT,
    });
    await this.audit.log({ action: 'ads.account_connect', entityType: 'AdAccount', entityId: acc.id, after: { name: acc.name, externalId: acc.externalId, pageId: acc.pageId, dailyBudgetCap: input.dailyBudgetCap } });
    return acc;
  }

  async updateAccount(id: string, input: { name?: string; dailyBudgetCap?: number; isActive?: boolean; accessToken?: string }) {
    const before = await this.prisma.adAccount.findUniqueOrThrow({ where: { id }, omit: ACCOUNT_OMIT });
    const acc = await this.prisma.adAccount.update({
      where: { id },
      data: {
        name: input.name,
        isActive: input.isActive,
        dailyBudgetCap: input.dailyBudgetCap === undefined ? undefined : BigInt(input.dailyBudgetCap),
        accessTokenEnc: input.accessToken ? encrypt(input.accessToken) : undefined,
      },
      omit: ACCOUNT_OMIT,
    });
    const { accessToken: _t, ...safe } = input;
    await this.audit.log({
      action: 'ads.account_update',
      entityType: 'AdAccount',
      entityId: id,
      before: { name: before.name, dailyBudgetCap: Number(before.dailyBudgetCap), isActive: before.isActive },
      after: { ...safe, tokenRotated: !!input.accessToken },
    });
    return acc;
  }

  /** Emergency stop: pause every running campaign on the account. */
  async pauseAll(accountId: string) {
    const active = await this.prisma.adCampaign.findMany({ where: { adAccountId: accountId, status: 'ACTIVE', deletedAt: null }, select: { id: true } });
    const failed: { id: string; error: string }[] = [];
    for (const c of active) {
      try {
        await this.pause(c.id, 'Dừng khẩn cấp toàn bộ tài khoản');
      } catch (err) {
        failed.push({ id: c.id, error: err instanceof Error ? err.message : String(err) });
      }
    }
    await this.audit.log({ action: 'ads.pause_all', entityType: 'AdAccount', entityId: accountId, after: { paused: active.length - failed.length, failed: failed.length } });
    return { paused: active.length - failed.length, failed };
  }

  // ───── Campaigns ─────
  async list(q: { page: number; pageSize: number; status?: AdCampaignStatus; adAccountId?: string; productId?: string }) {
    const where = { deletedAt: null, status: q.status, adAccountId: q.adAccountId, productId: q.productId };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.adCampaign.findMany({ where, include: CAMPAIGN_INCLUDE, orderBy: { createdAt: 'desc' }, ...skipTake(q.page, q.pageSize) }),
      this.prisma.adCampaign.count({ where }),
    ]);
    return paginate(items, total, q.page, q.pageSize);
  }

  async get(id: string) {
    const c = await this.prisma.adCampaign.findFirst({ where: { id, deletedAt: null }, include: { ...CAMPAIGN_INCLUDE, aiGeneration: { select: { id: true, provider: true, model: true, createdAt: true } } } });
    if (!c) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Không tìm thấy chiến dịch' });
    // Status timeline is part of the campaign (like orders/RFQs), so marketing staff see it without audit.view.
    const history = await this.prisma.statusHistory.findMany({ where: { entityType: 'AdCampaign', entityId: id }, orderBy: { createdAt: 'asc' } });
    return { ...c, history };
  }

  private async activeAccount(id: string) {
    const acc = await this.prisma.adAccount.findUnique({ where: { id } });
    if (!acc?.isActive) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Không tìm thấy tài khoản quảng cáo đang hoạt động' });
    return acc;
  }

  private validateSchedule(startAt: Date, endAt: Date) {
    if (endAt <= startAt) throw new BadRequestException({ code: 'INVALID_SCHEDULE', message: 'Ngày kết thúc phải sau ngày bắt đầu' });
    if (endAt.getTime() - startAt.getTime() > MAX_DURATION_DAYS * DAY_MS) {
      throw new BadRequestException({ code: 'INVALID_SCHEDULE', message: `Chiến dịch tối đa ${MAX_DURATION_DAYS} ngày` });
    }
  }

  private assertUnderCap(dailyBudget: number | bigint, cap: bigint) {
    if (BigInt(dailyBudget) > cap) {
      throw new BadRequestException({ code: 'BUDGET_OVER_CAP', message: `Ngân sách/ngày vượt trần của tài khoản (${formatVnd(Number(cap))}/ngày)` });
    }
  }

  /** AI proposal → stored as AI_GENERATED. Nothing is sent to Meta here. */
  async generate(input: { adAccountId: string; productId: string; objective: Objective; dailyBudget: number; durationDays: number; instructions?: string }, staffId: string) {
    const account = await this.activeAccount(input.adAccountId);
    this.assertUnderCap(input.dailyBudget, account.dailyBudgetCap);
    const res = await this.ai.adProposal(input.productId, staffId, {
      objective: input.objective,
      maxDailyBudget: input.dailyBudget,
      durationDays: input.durationDays,
      instructions: input.instructions,
    });
    const image = await this.prisma.productImage.findFirst({ where: { productId: input.productId }, orderBy: { sortOrder: 'asc' } });
    const startAt = new Date(Math.ceil(Date.now() / 3_600_000) * 3_600_000 + DAY_MS); // next full hour, tomorrow
    const d = res.data;
    const campaign = await this.prisma.adCampaign.create({
      data: {
        name: d.campaignName.slice(0, 200),
        adAccountId: account.id,
        productId: input.productId,
        objective: input.objective,
        status: 'AI_GENERATED',
        dailyBudget: BigInt(d.suggestedDailyBudget),
        startAt,
        endAt: new Date(startAt.getTime() + input.durationDays * DAY_MS),
        targeting: { ageMin: d.ageMin, ageMax: d.ageMax, genders: d.genders, interests: d.interests },
        primaryText: d.primaryText,
        headline: d.headline.slice(0, 80),
        description: d.description.slice(0, 120) || null,
        callToAction: d.callToAction,
        imageUrl: image?.url ?? null,
        link: `${env().WEB_URL}/san-pham/${res.product.slug}?utm_source=meta&utm_medium=paid&utm_campaign=ads`,
        aiRationale: d.rationale,
        aiGenerationId: res.generationId,
        createdById: staffId,
        error: res.warnings.length ? `Cần kiểm tra: ${res.warnings.join(', ')}` : null,
      },
      include: CAMPAIGN_INCLUDE,
    });
    await this.audit.statusChange('AdCampaign', campaign.id, null, 'AI_GENERATED', 'AI đề xuất chiến dịch');
    return campaign;
  }

  async create(input: CampaignInput & { adAccountId: string; productId?: string | null }, staffId: string) {
    const account = await this.activeAccount(input.adAccountId);
    this.validateSchedule(input.startAt, input.endAt);
    this.assertUnderCap(input.dailyBudget, account.dailyBudgetCap);
    const campaign = await this.prisma.adCampaign.create({
      data: { ...input, productId: input.productId ?? null, dailyBudget: BigInt(input.dailyBudget), targeting: { ...input.targeting }, status: 'DRAFT', createdById: staffId },
      include: CAMPAIGN_INCLUDE,
    });
    await this.audit.statusChange('AdCampaign', campaign.id, null, 'DRAFT');
    return campaign;
  }

  async update(id: string, input: Partial<CampaignInput>) {
    const c = await this.get(id);
    if (!EDITABLE.has(c.status)) {
      throw new ConflictException({ code: 'CAMPAIGN_LOCKED', message: 'Chiến dịch đã duyệt/đang chạy, không thể sửa. Hãy đưa về nháp trước.' });
    }
    const startAt = input.startAt ?? c.startAt;
    const endAt = input.endAt ?? c.endAt;
    this.validateSchedule(startAt, endAt);
    if (input.dailyBudget !== undefined) this.assertUnderCap(input.dailyBudget, c.adAccount.dailyBudgetCap);
    const updated = await this.prisma.adCampaign.update({
      where: { id },
      data: {
        ...input,
        dailyBudget: input.dailyBudget === undefined ? undefined : BigInt(input.dailyBudget),
        targeting: input.targeting ? { ...input.targeting } : undefined,
        // Editing invalidates any earlier approval; a failed launch goes back to draft for a fresh review.
        approvedById: null,
        approvedAt: null,
        ...(c.status === 'FAILED' ? { status: 'DRAFT' as const, error: null } : {}),
      },
      include: CAMPAIGN_INCLUDE,
    });
    await this.audit.log({
      action: 'ad_campaign.update',
      entityType: 'AdCampaign',
      entityId: id,
      before: { dailyBudget: Number(c.dailyBudget), headline: c.headline, primaryText: c.primaryText, startAt: c.startAt, endAt: c.endAt },
      after: input,
    });
    return updated;
  }

  /** Review workflow (no money involved): DRAFT/AI_GENERATED → IN_REVIEW → APPROVED | REJECTED, or back to DRAFT. */
  async transition(id: string, to: 'DRAFT' | 'IN_REVIEW' | 'APPROVED' | 'REJECTED', actor: Actor, note?: string) {
    const c = await this.get(id);
    if (!canTransition(AD_CAMPAIGN_TRANSITIONS, c.status, to)) {
      throw new BadRequestException({ code: 'INVALID_TRANSITION', message: `Không thể chuyển chiến dịch từ ${c.status} sang ${to}` });
    }
    if ((to === 'APPROVED' || to === 'REJECTED') && !actor.permissions.includes(Permission.AdsApprove)) {
      throw new ForbiddenException({ code: 'FORBIDDEN', message: 'Bạn không có quyền duyệt quảng cáo' });
    }
    if (to === 'APPROVED') {
      this.assertUnderCap(c.dailyBudget, c.adAccount.dailyBudgetCap);
      if (c.endAt <= new Date()) throw new BadRequestException({ code: 'INVALID_SCHEDULE', message: 'Chiến dịch đã quá ngày kết thúc, hãy sửa lịch chạy' });
    }
    let data: Prisma.AdCampaignUpdateInput = { status: to };
    if (to === 'APPROVED') data = { status: to, approvedBy: { connect: { id: actor.id } }, approvedAt: new Date() };
    else if (to === 'DRAFT') data = { status: to, approvedBy: { disconnect: true }, approvedAt: null, error: null };
    const updated = await this.prisma.adCampaign.update({ where: { id }, data, include: CAMPAIGN_INCLUDE });
    await this.audit.statusChange('AdCampaign', id, c.status, to, note);
    return updated;
  }

  /**
   * Reserve budget and mark the campaign ACTIVE inside one transaction that locks the ad account row,
   * so concurrent launches can never exceed the account's daily cap together.
   */
  private reserveBudget(id: string, from: AdCampaignStatus[]) {
    return this.prisma.$transaction(async (tx) => {
      const c = await tx.adCampaign.findFirst({ where: { id, deletedAt: null } });
      if (!c) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Không tìm thấy chiến dịch' });
      if (!from.includes(c.status)) throw new ConflictException({ code: 'INVALID_TRANSITION', message: `Không thể chạy chiến dịch đang ở trạng thái ${c.status}` });
      if (!c.approvedById) throw new ConflictException({ code: 'NOT_APPROVED', message: 'Chiến dịch phải được duyệt trước khi chạy' });
      const [acc] = await tx.$queryRaw<{ dailyBudgetCap: bigint; isActive: boolean }[]>`
        SELECT "dailyBudgetCap", "isActive" FROM "AdAccount" WHERE id = ${c.adAccountId} FOR UPDATE`;
      if (!acc?.isActive) throw new ConflictException({ code: 'ACCOUNT_INACTIVE', message: 'Tài khoản quảng cáo đang bị tắt' });
      if (c.endAt <= new Date()) throw new BadRequestException({ code: 'INVALID_SCHEDULE', message: 'Chiến dịch đã quá ngày kết thúc' });
      const running = await tx.adCampaign.aggregate({ where: { adAccountId: c.adAccountId, status: 'ACTIVE', deletedAt: null, id: { not: id } }, _sum: { dailyBudget: true } });
      const used = running._sum.dailyBudget ?? 0n;
      if (used + c.dailyBudget > acc.dailyBudgetCap) {
        throw new BadRequestException({
          code: 'BUDGET_OVER_CAP',
          message: `Vượt trần ngân sách tài khoản: đang chạy ${formatVnd(Number(used))}/ngày + ${formatVnd(Number(c.dailyBudget))}/ngày > trần ${formatVnd(Number(acc.dailyBudgetCap))}/ngày`,
        });
      }
      await tx.adCampaign.update({ where: { id }, data: { status: 'ACTIVE', error: null } });
      return c;
    });
  }

  /** Create the campaign on Meta and start spending. Requires ads.approve (checked in controller). */
  async launch(id: string) {
    const c = await this.reserveBudget(id, ['APPROVED', 'FAILED']);
    const account = await this.prisma.adAccount.findUniqueOrThrow({ where: { id: c.adAccountId } });
    try {
      const startAt = c.startAt < new Date() ? new Date(Date.now() + 5 * 60_000) : c.startAt;
      const res = await this.meta.launch({
        adAccountId: account.externalId,
        pageId: account.pageId,
        accessToken: decrypt(account.accessTokenEnc),
        name: c.name,
        objective: c.objective,
        dailyBudget: Number(c.dailyBudget),
        startAt,
        endAt: c.endAt,
        targeting: c.targeting as unknown as Targeting,
        primaryText: c.primaryText,
        headline: c.headline,
        description: c.description,
        callToAction: c.callToAction,
        imageUrl: c.imageUrl,
        link: c.link,
      });
      const updated = await this.prisma.adCampaign.update({
        where: { id },
        data: { externalCampaignId: res.campaignId, externalAdSetId: res.adSetId, externalAdId: res.adId, launchedAt: new Date(), startAt },
        include: CAMPAIGN_INCLUDE,
      });
      await this.audit.statusChange('AdCampaign', id, c.status, 'ACTIVE', `Chạy trên Meta, ngân sách ${formatVnd(Number(c.dailyBudget))}/ngày`);
      return updated;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await this.prisma.adCampaign.update({ where: { id }, data: { status: 'FAILED', error: message.slice(0, 1000) } });
      await this.audit.statusChange('AdCampaign', id, c.status, 'FAILED', message.slice(0, 300));
      throw new BadRequestException({ code: 'META_LAUNCH_FAILED', message: `Không chạy được quảng cáo: ${message}` });
    }
  }

  private async metaToken(adAccountId: string) {
    const acc = await this.prisma.adAccount.findUniqueOrThrow({ where: { id: adAccountId } });
    return decrypt(acc.accessTokenEnc);
  }

  /** Stop spending. Allowed with ads.manage so anyone running ads can hit the brakes. */
  async pause(id: string, note?: string) {
    const c = await this.get(id);
    if (c.status !== 'ACTIVE') throw new ConflictException({ code: 'INVALID_TRANSITION', message: 'Chỉ tạm dừng được chiến dịch đang chạy' });
    if (c.externalCampaignId) await this.meta.setStatus(c.externalCampaignId, 'PAUSED', await this.metaToken(c.adAccountId));
    const updated = await this.prisma.adCampaign.update({ where: { id }, data: { status: 'PAUSED' }, include: CAMPAIGN_INCLUDE });
    await this.audit.statusChange('AdCampaign', id, 'ACTIVE', 'PAUSED', note);
    return updated;
  }

  /** Restart spending: same budget-cap checks as a launch. Requires ads.approve. */
  async resume(id: string) {
    const c = await this.reserveBudget(id, ['PAUSED']);
    try {
      if (c.externalCampaignId) await this.meta.setStatus(c.externalCampaignId, 'ACTIVE', await this.metaToken(c.adAccountId));
    } catch (err) {
      await this.prisma.adCampaign.update({ where: { id }, data: { status: 'PAUSED' } });
      throw err instanceof PublishError ? new BadRequestException({ code: 'META_ERROR', message: err.message }) : err;
    }
    await this.audit.statusChange('AdCampaign', id, 'PAUSED', 'ACTIVE', 'Chạy lại');
    return this.get(id);
  }

  /** End the campaign permanently (pauses it on Meta). */
  async complete(id: string) {
    const c = await this.get(id);
    if (c.status !== 'ACTIVE' && c.status !== 'PAUSED') throw new ConflictException({ code: 'INVALID_TRANSITION', message: 'Chỉ kết thúc được chiến dịch đang chạy hoặc tạm dừng' });
    if (c.status === 'ACTIVE' && c.externalCampaignId) await this.meta.setStatus(c.externalCampaignId, 'PAUSED', await this.metaToken(c.adAccountId));
    const updated = await this.prisma.adCampaign.update({ where: { id }, data: { status: 'COMPLETED' }, include: CAMPAIGN_INCLUDE });
    await this.audit.statusChange('AdCampaign', id, c.status, 'COMPLETED', 'Kết thúc chiến dịch');
    return updated;
  }

  async remove(id: string) {
    const c = await this.get(id);
    if (c.status === 'ACTIVE' || c.status === 'PAUSED') throw new ConflictException({ code: 'CAMPAIGN_RUNNING', message: 'Hãy kết thúc chiến dịch trước khi xoá' });
    await this.prisma.adCampaign.update({ where: { id }, data: { deletedAt: new Date() } });
    await this.audit.log({ action: 'ad_campaign.delete', entityType: 'AdCampaign', entityId: id, before: { name: c.name, status: c.status } });
  }

  async syncMetrics(id: string) {
    const c = await this.get(id);
    if (!c.externalCampaignId) throw new ConflictException({ code: 'NOT_LAUNCHED', message: 'Chiến dịch chưa chạy trên Meta' });
    const metrics = await this.meta.insights(c.externalCampaignId, await this.metaToken(c.adAccountId));
    return this.prisma.adCampaign.update({ where: { id }, data: { metrics: metrics ?? {}, metricsUpdatedAt: new Date() }, include: CAMPAIGN_INCLUDE });
  }

  /** Hourly: refresh metrics of running campaigns and close the ones past their end date. */
  @Cron(CronExpression.EVERY_HOUR)
  async syncAll() {
    if (env().NODE_ENV === 'test') return;
    const running = await this.prisma.adCampaign.findMany({ where: { status: { in: ['ACTIVE', 'PAUSED'] }, deletedAt: null, externalCampaignId: { not: null } }, take: 200 });
    for (const c of running) {
      try {
        const metrics = await this.meta.insights(c.externalCampaignId!, await this.metaToken(c.adAccountId));
        const ended = c.endAt <= new Date();
        await this.prisma.adCampaign.update({ where: { id: c.id }, data: { metrics: metrics ?? {}, metricsUpdatedAt: new Date(), ...(ended ? { status: 'COMPLETED' } : {}) } });
        if (ended) await this.audit.statusChange('AdCampaign', c.id, c.status, 'COMPLETED', 'Hết thời gian chạy');
      } catch (err) {
        this.logger.warn({ err: String(err), id: c.id }, 'ad metrics sync failed');
      }
    }
  }
}

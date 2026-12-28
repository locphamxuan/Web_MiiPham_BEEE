import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { AiProvider } from '../src/modules/ai/ai-provider.js';
import { MetaAdsClient } from '../src/modules/ads/meta-ads.client.js';
import { PublishError } from '../src/modules/social/publishers.js';
import { allKeys, createApp, seedBase, staffAgent } from './helpers.js';

const API = '/api/v1/admin/ads';

/** Deterministic AI fake: deliberately proposes an out-of-range audience and an over-budget amount. */
const fakeAi = {
  name: 'fake',
  isConfigured: () => true,
  async generateStructured() {
    return {
      provider: 'fake',
      model: 'fake-model',
      data: {
        campaignName: 'Serum sỉ – tháng 12',
        primaryText: 'Nguồn serum sỉ chính hãng cho shop mỹ phẩm, giá tốt theo số lượng, mua lẻ từ 1 chai.',
        headline: 'Serum sỉ giá tốt',
        description: 'Giá sỉ từ 10 chai',
        callToAction: 'GET_QUOTE',
        ageMin: 10,
        ageMax: 99,
        genders: 'FEMALE',
        interests: ['Kinh doanh mỹ phẩm', 'Spa'],
        suggestedDailyBudget: 999_999_999,
        rationale: 'Nhắm chủ shop nữ 22–45 tuổi.',
      },
    };
  },
};

const launched: { dailyBudget: number; name: string }[] = [];
const statusCalls: string[] = [];
let failNextLaunch = false;
const fakeMeta = {
  async launch(input: { dailyBudget: number; name: string }) {
    if (failNextLaunch) {
      failNextLaunch = false;
      throw new PublishError('Meta: (#100) Invalid parameter', false);
    }
    launched.push(input);
    const n = launched.length;
    return { campaignId: `cmp_${n}`, adSetId: `set_${n}`, adId: `ad_${n}` };
  },
  async setStatus(campaignId: string, status: string) {
    statusCalls.push(`${campaignId}:${status}`);
  },
  async insights() {
    return { impressions: 1000, reach: 800, clicks: 25, spend: 150_000, ctr: 2.5, cpc: 6000 };
  },
};

let app: INestApplication;
let prisma: PrismaService;
let fx: Awaited<ReturnType<typeof seedBase>>;
let accountId: string;

beforeAll(async () => {
  ({ app, prisma } = await createApp([
    { token: AiProvider, value: fakeAi },
    { token: MetaAdsClient, value: fakeMeta },
  ]));
  fx = await seedBase(prisma);
});
afterAll(async () => app?.close());

async function generate(agent: Awaited<ReturnType<typeof staffAgent>>, dailyBudget = 300_000) {
  const res = await agent.post(`${API}/campaigns/generate`).send({ adAccountId: accountId, productId: fx.product.id, objective: 'TRAFFIC', dailyBudget, durationDays: 7 }).expect(201);
  return res.body as { id: string; status: string; dailyBudget: number; targeting: { ageMin: number; ageMax: number } };
}

describe('Ads with human approval', () => {
  it('connects an ad account without ever returning the token', async () => {
    const owner = await staffAgent(app, 'OWNER');
    const res = await owner
      .post(`${API}/accounts`)
      .send({ name: 'TK quảng cáo', externalId: `${Date.now()}`, pageId: '1234567890', accessToken: 'EAAB-ads-secret-token', dailyBudgetCap: 500_000 })
      .expect(201);
    accountId = res.body.id;
    expect(allKeys(res.body).has('accessTokenEnc')).toBe(false);
    const stored = await prisma.adAccount.findUniqueOrThrow({ where: { id: accountId } });
    expect(stored.accessTokenEnc).not.toContain('ads-secret');
    // Marketing may not connect accounts or change caps
    const marketing = await staffAgent(app, 'MARKETING');
    await marketing.patch(`${API}/accounts/${accountId}`).send({ dailyBudgetCap: 10_000_000 }).expect(403);
  });

  it('AI proposal is clamped to the allowed budget/age range and is only a draft', async () => {
    const marketing = await staffAgent(app, 'MARKETING');
    await marketing.post(`${API}/campaigns/generate`).send({ adAccountId: accountId, productId: fx.product.id, dailyBudget: 900_000 }).expect(400); // over account cap
    const c = await generate(marketing);
    expect(c.status).toBe('AI_GENERATED');
    expect(c.dailyBudget).toBe(300_000);
    expect(c.targeting.ageMin).toBe(18);
    expect(c.targeting.ageMax).toBe(65);
    expect(launched).toHaveLength(0);
  });

  it('marketing cannot approve or launch; owner approves and launches within the cap', async () => {
    const marketing = await staffAgent(app, 'MARKETING');
    const owner = await staffAgent(app, 'OWNER');
    const c = await generate(marketing);
    await marketing.post(`${API}/campaigns/${c.id}/launch`).expect(403);
    await marketing.post(`${API}/campaigns/${c.id}/status`).send({ status: 'IN_REVIEW' }).expect(200);
    await marketing.post(`${API}/campaigns/${c.id}/status`).send({ status: 'APPROVED' }).expect(403);
    await owner.post(`${API}/campaigns/${c.id}/launch`).expect(409); // not approved yet
    await owner.post(`${API}/campaigns/${c.id}/status`).send({ status: 'APPROVED' }).expect(200);
    const res = await owner.post(`${API}/campaigns/${c.id}/launch`).expect(200);
    expect(res.body.status).toBe('ACTIVE');
    expect(res.body.externalCampaignId).toBe(`cmp_${launched.length}`);
    expect(launched.at(-1)!.dailyBudget).toBe(300_000);
    // Running campaigns are locked against edits
    await marketing.patch(`${API}/campaigns/${c.id}`).send({ dailyBudget: 100_000 }).expect(409);

    // A second 300k/day campaign would exceed the 500k/day account cap
    const c2 = await generate(marketing);
    await owner.post(`${API}/campaigns/${c2.id}/status`).send({ status: 'IN_REVIEW' }).expect(200);
    await owner.post(`${API}/campaigns/${c2.id}/status`).send({ status: 'APPROVED' }).expect(200);
    const over = await owner.post(`${API}/campaigns/${c2.id}/launch`).expect(400);
    expect(over.body.code).toBe('BUDGET_OVER_CAP');
    expect((await prisma.adCampaign.findUniqueOrThrow({ where: { id: c2.id } })).status).toBe('APPROVED');

    // Marketing can hit the brakes, but only an approver can restart spending
    await marketing.post(`${API}/campaigns/${c.id}/pause`).send({}).expect(200);
    expect(statusCalls).toContain(`cmp_${launched.length}:PAUSED`);
    await marketing.post(`${API}/campaigns/${c.id}/resume`).expect(403);
    // While c is paused, c2 fits under the cap; then resuming c would exceed it
    await owner.post(`${API}/campaigns/${c2.id}/launch`).expect(200);
    const resume = await owner.post(`${API}/campaigns/${c.id}/resume`).expect(400);
    expect(resume.body.code).toBe('BUDGET_OVER_CAP');

    const synced = await owner.post(`${API}/campaigns/${c2.id}/sync-metrics`).expect(200);
    expect(synced.body.metrics.spend).toBe(150_000);

    const detail = await marketing.get(`${API}/campaigns/${c.id}`).expect(200);
    expect(detail.body.history.map((h: { toStatus: string }) => h.toStatus)).toEqual(['AI_GENERATED', 'IN_REVIEW', 'APPROVED', 'ACTIVE', 'PAUSED']);
    const accounts = await marketing.get(`${API}/accounts`).expect(200);
    const acc = accounts.body.find((a: { id: string }) => a.id === accountId);
    expect(acc.runningDailyBudget).toBe(300_000); // only c2 is running now
    expect(acc.remainingDailyBudget).toBe(200_000);

    const audit = await prisma.statusHistory.findMany({ where: { entityType: 'AdCampaign', entityId: c.id }, orderBy: { createdAt: 'asc' } });
    expect(audit.map((h) => h.toStatus)).toEqual(['AI_GENERATED', 'IN_REVIEW', 'APPROVED', 'ACTIVE', 'PAUSED']);

    // Emergency stop pauses everything that is running on the account
    const stop = await marketing.post(`${API}/accounts/${accountId}/pause-all`).expect(200);
    expect(stop.body.paused).toBeGreaterThanOrEqual(1);
    expect(await prisma.adCampaign.count({ where: { adAccountId: accountId, status: 'ACTIVE' } })).toBe(0);
  });

  it('a Meta error marks the campaign FAILED, releases the budget and requires re-approval after edits', async () => {
    const owner = await staffAgent(app, 'OWNER');
    const c = await generate(owner, 100_000);
    await owner.post(`${API}/campaigns/${c.id}/status`).send({ status: 'IN_REVIEW' }).expect(200);
    await owner.post(`${API}/campaigns/${c.id}/status`).send({ status: 'APPROVED' }).expect(200);
    failNextLaunch = true;
    const res = await owner.post(`${API}/campaigns/${c.id}/launch`).expect(400);
    expect(res.body.code).toBe('META_LAUNCH_FAILED');
    const failed = await prisma.adCampaign.findUniqueOrThrow({ where: { id: c.id } });
    expect(failed.status).toBe('FAILED');
    expect(failed.error).toContain('Invalid parameter');
    // Editing after a failure drops the approval and returns to draft
    const edited = await owner.patch(`${API}/campaigns/${c.id}`).send({ headline: 'Tiêu đề mới' }).expect(200);
    expect(edited.body.status).toBe('DRAFT');
    expect(edited.body.approvedBy).toBeNull();
    await owner.post(`${API}/campaigns/${c.id}/launch`).expect(409);
  });

  it('cron endpoint requires the shared secret', async () => {
    await request(app.getHttpServer()).get('/api/v1/internal/cron/ads-sync').expect(401);
  });
});

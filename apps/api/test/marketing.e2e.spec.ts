import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { AiProvider } from '../src/modules/ai/ai-provider.js';
import { FacebookPublisher } from '../src/modules/social/publishers.js';
import { allKeys, createApp, seedBase, staffAgent } from './helpers.js';

const API = '/api/v1/admin/marketing';

/** Deterministic fake – the real Claude API is never called in tests. */
const fakeAi = {
  name: 'fake',
  isConfigured: () => true,
  prompts: [] as string[],
  async generateStructured(req: { system: string; prompt: string }) {
    this.prompts.push(`${req.system}\n${req.prompt}`);
    return {
      provider: 'fake',
      model: 'fake-model',
      data: {
        variants: [
          { caption: 'Nguồn serum sỉ chính hãng, giá tốt theo số lượng', hashtags: ['myphamsi', '#serum'], cta: 'Inbox nhận báo giá' },
          { caption: 'Serum thần dược cho shop của bạn', hashtags: ['serum'], cta: 'Đặt ngay' },
        ],
      },
    };
  },
};
const published: unknown[] = [];
const fakeFacebook = {
  async publish(input: unknown) {
    published.push(input);
    return { externalPostId: 'fb_123', externalUrl: 'https://facebook.com/fb_123' };
  },
  async metrics() {
    return null;
  },
};

let app: INestApplication;
let prisma: PrismaService;
let fx: Awaited<ReturnType<typeof seedBase>>;

beforeAll(async () => {
  ({ app, prisma } = await createApp([
    { token: AiProvider, value: fakeAi },
    { token: FacebookPublisher, value: fakeFacebook },
  ]));
  fx = await seedBase(prisma);
  await prisma.product.update({ where: { id: fx.product.id }, data: { confirmedClaims: ['Cấp ẩm cho da'] } });
  const voice = await prisma.brandVoice.findFirst({ where: { isDefault: true } });
  if (!voice) await prisma.brandVoice.create({ data: { name: 'Test', tone: 'thân thiện', audience: 'chủ shop', bannedPhrases: ['thần dược'], isDefault: true } });
});
afterAll(async () => app?.close());

describe('AI marketing workflow (AI-01..AI-09, BR-11)', () => {
  it('connects a channel without ever returning the token', async () => {
    const owner = await staffAgent(app, 'OWNER');
    const res = await owner.post(`${API}/accounts`).send({ channel: 'FACEBOOK', externalId: `page_${Date.now()}`, name: 'Fanpage test', accessToken: 'EAAB-super-secret-token' }).expect(201);
    expect(allKeys(res.body).has('accessTokenEnc')).toBe(false);
    const list = await owner.get(`${API}/accounts`).expect(200);
    expect(JSON.stringify(list.body)).not.toContain('super-secret');
    const stored = await prisma.socialAccount.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(stored.accessTokenEnc).not.toContain('super-secret'); // encrypted at rest
  });

  it('generates drafts, flags banned phrases, requires approval, then publishes', async () => {
    const owner = await staffAgent(app, 'OWNER');
    const marketing = await staffAgent(app, 'MARKETING');
    const account = await prisma.socialAccount.findFirstOrThrow({ where: { channel: 'FACEBOOK' }, orderBy: { createdAt: 'desc' } });

    const gen = await marketing.post(`${API}/posts/generate`).send({ productId: fx.product.id, socialAccountId: account.id, count: 2 }).expect(201);
    expect(gen.body).toHaveLength(2);
    expect(gen.body.every((p: any) => p.status === 'AI_GENERATED')).toBe(true); // never auto-published without opt-in
    expect(gen.body[0].hashtags).toEqual(['myphamsi', 'serum']);
    expect(gen.body[1].error).toContain('thần dược');

    // The prompt only carries confirmed claims and never internal cost data
    const prompt = fakeAi.prompts.at(-1)!;
    expect(prompt).toContain('Cấp ẩm cho da');
    // Cost price 55_555 must not be sent to the AI in any format (55555, 55.555, 55,555). Match the whole number only:
    // the sample SKUs end with Date.now(), which may contain "55" by chance.
    expect(prompt).not.toMatch(/(?<!\d)55[.,\s]?555(?!\d)/);
    expect(prompt).not.toContain('Secret Supplier');

    const id = gen.body[0].id;
    await marketing.post(`${API}/posts/${id}/status`).send({ status: 'IN_REVIEW' }).expect(200);
    await marketing.post(`${API}/posts/${id}/status`).send({ status: 'APPROVED' }).expect(403); // marketing cannot approve
    await marketing.post(`${API}/posts/${id}/publish`).expect(403);
    await owner.post(`${API}/posts/${id}/status`).send({ status: 'APPROVED' }).expect(200);
    await marketing.patch(`${API}/posts/${id}`).send({ caption: 'sửa sau duyệt' }).expect(409); // approved content is locked

    const pub = await owner.post(`${API}/posts/${id}/publish`).expect(200);
    expect(pub.body.status).toBe('PUBLISHED');
    expect(pub.body.externalPostId).toBe('fb_123');
    expect(published).toHaveLength(1);
    expect((published[0] as { accessToken: string }).accessToken).toBe('EAAB-super-secret-token'); // decrypted only for the API call

    const detail = await owner.get(`${API}/posts/${id}`).expect(200);
    expect(detail.body.history.map((h: any) => h.toStatus)).toEqual(['AI_GENERATED', 'IN_REVIEW', 'APPROVED', 'PUBLISHED']);
    const gens = await owner.get(`${API}/ai/generations?productId=${fx.product.id}`).expect(200);
    expect(gens.body.items[0].prompt).toContain('Cấp ẩm cho da'); // AI-09 audit trail
  });

  it('auto-schedules only when the owner enabled auto-publish and the content is clean', async () => {
    const owner = await staffAgent(app, 'OWNER');
    const account = await prisma.socialAccount.findFirstOrThrow({ where: { channel: 'FACEBOOK' }, orderBy: { createdAt: 'desc' } });
    await owner.patch(`${API}/accounts/${account.id}`).send({ autoPublish: true }).expect(200);
    const scheduledAt = new Date(Date.now() + 3600_000).toISOString();
    const gen = await owner.post(`${API}/posts/generate`).send({ productId: fx.product.id, socialAccountId: account.id, count: 2, scheduledAt }).expect(201);
    expect(gen.body[0].status).toBe('SCHEDULED');
    expect(gen.body[1].status).toBe('AI_GENERATED'); // flagged phrase → needs a human
  });
});

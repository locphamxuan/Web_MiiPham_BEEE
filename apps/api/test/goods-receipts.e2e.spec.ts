import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createApp, seedBase, staffAgent } from './helpers.js';

const URL = '/api/v1/admin/goods-receipts';
const DAY = 86_400_000;
const day = (offset: number) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);

let app: INestApplication;
let prisma: PrismaService;
let fx: Awaited<ReturnType<typeof seedBase>>;
let importer: ReturnType<typeof request.agent>;
let owner: ReturnType<typeof request.agent>;

beforeAll(async () => {
  ({ app, prisma } = await createApp());
  fx = await seedBase(prisma);
  importer = await staffAgent(app, 'IMPORTER');
  owner = await staffAgent(app, 'OWNER');
});
afterAll(async () => app?.close());

const line = (over: object = {}) => ({ variantId: fx.priced.id, lotNumber: 'L01', manufactureDate: day(-30), expiryDate: day(400), qty: 100, unitCost: 40_000, ...over });
const receipt = (over: object = {}) => ({ arrivalDate: day(0), referenceNo: 'HD-1', items: [line()], ...over });
const stock = async (id = fx.priced.id) => (await prisma.productVariant.findUniqueOrThrow({ where: { id } })).stockOnHand;
const create = async (body: object = receipt()) => (await importer.post(URL).send(body).expect(201)).body;
const submitted = async (body?: object) => {
  const r = await create(body);
  await importer.post(`${URL}/${r.id}/submit`).expect(200);
  return r.id as string;
};

describe('Goods receipts', () => {
  it('lets an importer fill in a form without catalog or supplier permissions', async () => {
    const variants = await importer.get(`${URL}/options/variants?q=${fx.priced.sku}`).expect(200);
    expect(variants.body).toEqual([{ id: fx.priced.id, sku: fx.priced.sku, name: '30ml', unit: 'cái', product: { name: 'Serum Test' } }]);
    const suppliers = await importer.get(`${URL}/options/suppliers`).expect(200);
    expect(new Set(Object.keys(suppliers.body[0]))).toEqual(new Set(['id', 'name']));
    await importer.get('/api/v1/admin/suppliers').expect(403);
    await importer.get('/api/v1/admin/products').expect(403);
    await importer.get('/api/v1/admin/dashboard').expect(403);
  });

  it('computes totals on the server and keeps drafts private to the importer', async () => {
    const r = await create(receipt({ items: [line(), line({ lotNumber: 'L02', qty: 50, unitCost: 41_000, lineTotal: 1 })] }));
    expect(r).toMatchObject({ status: 'DRAFT', totalQty: 150, totalCost: 6_050_000 });
    expect(r.code).toMatch(/^IMP-\d{6}-\d{4}$/);
    expect(r.items[0]).toMatchObject({ sku: fx.priced.sku, productName: 'Serum Test', lineTotal: 4_000_000 });
    await owner.get(`${URL}/${r.id}`).expect(404);
    await importer.delete(`${URL}/${r.id}`).expect(204);
    await importer.get(`${URL}/${r.id}`).expect(404);
  });

  it('rejects invalid batches', async () => {
    const bad = [
      receipt({ items: [] }),
      receipt({ items: [line({ qty: 0 })] }),
      receipt({ items: [line({ expiryDate: day(-60) })] }),
      receipt({ items: [line(), line({ lotNumber: 'l01' })] }),
      receipt({ items: [line({ variantId: 'missing' })] }),
      receipt({ supplierId: 'missing' }),
    ];
    for (const body of bad) await importer.post(URL).send(body).expect(400);
    const expired = await create(receipt({ items: [line({ expiryDate: day(-2) })] }));
    expect((await importer.post(`${URL}/${expired.id}/submit`).expect(400)).body.code).toBe('LOT_EXPIRED');
    expect((await importer.get(`${URL}/${expired.id}`).expect(200)).body.status).toBe('DRAFT');
  });

  it('runs the feedback loop: submit → changes requested → edit → approve into stock', async () => {
    const before = await stock();
    const id = await submitted();
    const queue = await owner.get(`${URL}?status=SUBMITTED&pageSize=100`).expect(200);
    expect(queue.body.items.map((r: { id: string }) => r.id)).toContain(id);
    await importer.put(`${URL}/${id}`).send(receipt()).expect(409);

    await owner.post(`${URL}/${id}/decision`).send({ status: 'CHANGES_REQUESTED' }).expect(400);
    await owner.post(`${URL}/${id}/decision`).send({ status: 'CHANGES_REQUESTED', note: 'Kiểm lại số lượng lô L01' }).expect(200);
    const summary = await importer.get(`${URL}/summary`).expect(200);
    expect(summary.body.recentFeedback[0]).toMatchObject({ body: 'Kiểm lại số lượng lô L01', receipt: { id } });

    await importer.post(`${URL}/${id}/messages`).send({ body: 'Đã đếm lại, còn 80' }).expect(201);
    await importer.put(`${URL}/${id}`).send(receipt({ items: [line({ qty: 80 }), line({ lotNumber: 'L02', qty: 20 })] })).expect(200);
    await importer.post(`${URL}/${id}/submit`).expect(200);
    expect(await stock()).toBe(before);

    const done = await owner.post(`${URL}/${id}/decision`).send({ status: 'APPROVED' }).expect(200);
    expect(done.body).toMatchObject({ status: 'APPROVED', totalQty: 100, reviewedBy: { fullName: 'OWNER' } });
    expect(done.body.messages.map((m: { status: string | null }) => m.status)).toEqual(['SUBMITTED', 'CHANGES_REQUESTED', null, 'SUBMITTED', 'APPROVED']);
    expect(await stock()).toBe(before + 100);
    const moves = await prisma.inventoryMovement.findMany({ where: { refType: 'GoodsReceipt', refId: id } });
    expect(moves).toEqual([expect.objectContaining({ type: 'RECEIPT', onHandDelta: 100 })]);
  });

  it('adds stock only once when two reviewers approve at the same time', async () => {
    const id = await submitted();
    const before = await stock();
    const results = await Promise.all([1, 2].map(() => owner.post(`${URL}/${id}/decision`).send({ status: 'APPROVED' })));
    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([200, 409]);
    expect(await stock()).toBe(before + 100);
  });

  it('leaves stock untouched when a batch is rejected, which is final', async () => {
    const id = await submitted();
    const before = await stock();
    await owner.post(`${URL}/${id}/decision`).send({ status: 'REJECTED', note: 'Không đúng hợp đồng' }).expect(200);
    await importer.post(`${URL}/${id}/submit`).expect(409);
    await owner.post(`${URL}/${id}/decision`).send({ status: 'APPROVED' }).expect(409);
    expect(await stock()).toBe(before);
  });

  it('enforces who may review and who may see a receipt', async () => {
    const id = await submitted();
    await importer.post(`${URL}/${id}/decision`).send({ status: 'APPROVED' }).expect(403);
    const sales = await staffAgent(app, 'SALES');
    await sales.get(URL).expect(403);
    await request(app.getHttpServer()).get(URL).expect(401);
    const mine = await owner.post(URL).send(receipt()).expect(201);
    await importer.get(`${URL}/${mine.body.id}`).expect(404);
    await owner.put(`${URL}/${id}`).send(receipt()).expect(404);
  });
});

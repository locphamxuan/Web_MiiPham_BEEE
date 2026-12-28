import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { TelegramService } from '../src/modules/notifications/telegram.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { allKeys, contact, createApp, seedBase, shipping, staffAgent, uniqueEmail, uniquePhone } from './helpers.js';

const API = '/api/v1';
let app: INestApplication;
let prisma: PrismaService;
const telegram: string[] = [];
const telegramAbout = (code: string, title: string) => vi.waitFor(() => {
  const found = telegram.filter((m) => m.includes(code) && m.includes(title));
  expect(found).toHaveLength(1);
  return found[0]!;
});
let fx: Awaited<ReturnType<typeof seedBase>>;

beforeAll(async () => {
  ({ app, prisma } = await createApp([{ token: TelegramService, value: { notify: (html: string) => Promise.resolve(void telegram.push(html)) } }]));
  fx = await seedBase(prisma);
});
afterAll(async () => app?.close());

const http = () => request(app.getHttpServer());
const stock = (id: string) => prisma.productVariant.findUniqueOrThrow({ where: { id }, select: { stockOnHand: true, stockReserved: true } });

describe('Public catalog (AC-01, AC-02, AC-09)', () => {
  it('lists and shows published products', async () => {
    const list = await http().get(`${API}/store/products`).expect(200);
    expect(list.body.total).toBeGreaterThanOrEqual(1);
    const detail = await http().get(`${API}/store/products/${fx.product.slug}`).expect(200);
    expect(detail.body.variants).toHaveLength(2);
    expect(detail.body.variants.find((v: any) => v.sku === fx.priced.sku).priceTiers).toEqual([{ minQty: 50, unitPrice: 90_000 }]);
  });

  it('never leaks cost price, supplier, exact stock or internal notes', async () => {
    const payloads = await Promise.all([
      http().get(`${API}/store/products?pageSize=60`),
      http().get(`${API}/store/products/${fx.product.slug}`),
      http().get(`${API}/store/categories`),
    ]);
    for (const res of payloads) {
      const keys = allKeys(res.body);
      for (const forbidden of ['costPrice', 'supplyItems', 'supplier', 'supplierId', 'stockOnHand', 'stockReserved', 'internalNote']) {
        expect(keys.has(forbidden), `payload leaks ${forbidden}`).toBe(false);
      }
      expect(JSON.stringify(res.body)).not.toContain('Secret Supplier');
      expect(JSON.stringify(res.body)).not.toContain('55555');
    }
  });

  it('accent-insensitive search and pagination', async () => {
    const res = await http().get(`${API}/store/products?q=SERUM test&page=1&pageSize=1`).expect(200);
    expect(res.body.items[0].slug).toBe(fx.product.slug);
    expect(res.body.pageSize).toBe(1);
  });

  it('filters by attribute and origin, and lists the matching filter options', async () => {
    const make = (name: string, origin: string, attributes: [string, string][]) =>
      prisma.product.create({
        data: {
          name, slug: `${name}-${Date.now()}`, origin, categoryId: fx.category.id, status: 'PUBLISHED', publishedAt: new Date(),
          attributes: { create: attributes.map(([n, value]) => ({ name: n, value })) },
        },
      });
    const root = await make('facet-root', 'Hàn Quốc', [['Tuổi sâm', '6 năm tuổi'], ['Dạng sản phẩm', 'Cao, chiết xuất']]);
    await make('facet-tea', 'Việt Nam', [['Dạng sản phẩm', 'Trà'], ['Dạng sản phẩm', 'Bột'], ['Nội bộ', 'không lọc']]);
    const names = async (qs: Record<string, string>) => {
      const res = await http().get(`${API}/store/products`).query({ category: fx.category.slug, ...qs }).expect(200);
      return res.body.items.map((p: any) => p.name).sort();
    };
    expect(await names({ form: 'Cao, chiết xuất|Trà' })).toEqual(['facet-root', 'facet-tea']);
    expect(await names({ form: 'Cao, chiết xuất|Trà', origin: 'Hàn Quốc' })).toEqual(['facet-root']);
    expect(await names({ age: '4 năm tuổi' })).toEqual([]);

    const facets = await http().get(`${API}/store/products/facets`).query({ category: fx.category.slug }).expect(200);
    expect(facets.body.map((f: any) => f.key)).toEqual(['form', 'age', 'origin']);
    expect(facets.body[0].values).toContainEqual({ value: 'Trà', count: 1 });
    const detail = await http().get(`${API}/store/products/${root.slug}`).expect(200);
    expect(detail.body.attributes).toContainEqual({ name: 'Tuổi sâm', value: '6 năm tuổi' });
  });

  it('filters news by topic', async () => {
    const slug = `tin-sam-${Date.now()}`;
    await prisma.post.create({ data: { slug, title: 'Tin sâm', content: '<p>x</p>', topic: 'GINSENG', status: 'PUBLISHED', publishedAt: new Date() } });
    const slugs = async (topic: string) => (await http().get(`${API}/store/posts?topic=${topic}`).expect(200)).body.items.map((p: any) => p.slug);
    expect(await slugs('GINSENG')).toContain(slug);
    expect(await slugs('COSMETICS')).not.toContain(slug);
    await http().get(`${API}/store/posts?topic=OTHER`).expect(400);
  });

  it('hides draft products', async () => {
    const draft = await prisma.product.create({ data: { name: 'Hidden', slug: `hidden-${Date.now()}`, categoryId: fx.category.id } });
    await http().get(`${API}/store/products/${draft.slug}`).expect(404);
  });
});

describe('Direct order (AC-03, AC-04, BR-03, BR-08)', () => {
  it('sells a single unit at the retail price and can be paid right away', async () => {
    const res = await http().post(`${API}/store/orders`).send({ contact, shipping, paymentMethod: 'BANK_TRANSFER', items: [{ variantId: fx.priced.id, qty: 1 }] }).expect(201);
    expect(res.body.subtotal).toBe(100_000);
    const url = `${API}/store/orders/${res.body.code}`;
    const view = await http().get(`${url}?t=${res.body.accessToken}`).expect(200);
    expect(view.body).toMatchObject({ purchaseType: 'RETAIL', status: 'PENDING_CONFIRMATION', transferReportedAt: null, payment: { amount: 100_000, memo: res.body.code } });
    expect(await telegramAbout(res.body.code, 'Đơn hàng mới')).toContain('Mua lẻ');

    // "I have transferred" alerts staff exactly once and leaves the payment status alone
    await http().post(`${url}/transfer-report?t=wrong`).expect(404);
    const reported = await http().post(`${url}/transfer-report?t=${res.body.accessToken}`).expect(200);
    expect(reported.body.transferReportedAt).not.toBeNull();
    expect(reported.body.paymentStatus).toBe('UNPAID');
    await http().post(`${url}/transfer-report?t=${res.body.accessToken}`).expect(200);
    await telegramAbout(res.body.code, 'Khách báo đã chuyển khoản');
  });

  it('ignores a transfer report on a COD order', async () => {
    const res = await http().post(`${API}/store/orders`).send({ contact, shipping, purchaseType: 'WHOLESALE', paymentMethod: 'COD', items: [{ variantId: fx.priced.id, qty: 50 }] }).expect(201);
    const view = await http().post(`${API}/store/orders/${res.body.code}/transfer-report?t=${res.body.accessToken}`).expect(200);
    expect(view.body).toMatchObject({ purchaseType: 'WHOLESALE', transferReportedAt: null, payment: null });
  });

  it('never shows the all-zero sample bank account to customers', async () => {
    const real = await prisma.setting.findUniqueOrThrow({ where: { key: 'bank' } });
    await prisma.setting.update({ where: { key: 'bank' }, data: { value: { bankBin: '970436', bankName: 'VCB', accountNo: '0000000000', accountName: 'CONG TY MAU' } } });
    try {
      const res = await http().post(`${API}/store/orders`).send({ contact, shipping, paymentMethod: 'BANK_TRANSFER', items: [{ variantId: fx.priced.id, qty: 1 }] }).expect(201);
      const view = await http().get(`${API}/store/orders/${res.body.code}?t=${res.body.accessToken}`).expect(200);
      expect(view.body.payment).toBeNull();
    } finally {
      await prisma.setting.update({ where: { key: 'bank' }, data: { value: real.value as object } });
    }
  });

  it('rejects "contact for price" items for direct order but accepts them in an RFQ', async () => {
    const res = await http().post(`${API}/store/orders`).send({ contact, shipping, paymentMethod: 'COD', items: [{ variantId: fx.contact.id, qty: 1 }] }).expect(400);
    expect(res.body.errors[0].problem).toBe('PRICE_ON_REQUEST');
    await http().post(`${API}/store/rfqs`).send({ contact, items: [{ variantId: fx.contact.id, qty: 1 }] }).expect(201);
  });

  it('rejects missing contact data', async () => {
    const res = await http().post(`${API}/store/orders`).send({ contact: { fullName: '' }, shipping, paymentMethod: 'COD', items: [{ variantId: fx.priced.id, qty: 10 }] }).expect(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
  });

  it('places a guest order with tier price, reserves stock and keeps a snapshot', async () => {
    const before = await stock(fx.priced.id);
    const res = await http().post(`${API}/store/orders`).send({ contact, shipping, paymentMethod: 'BANK_TRANSFER', items: [{ variantId: fx.priced.id, qty: 50 }] }).expect(201);
    expect(res.body.code).toMatch(/^ORD-\d{6}-\d{4}$/);
    expect(res.body.subtotal).toBe(50 * 90_000);
    const after = await stock(fx.priced.id);
    expect(after.stockReserved - before.stockReserved).toBe(50);

    // Snapshot survives later catalog price changes
    await prisma.productVariant.update({ where: { id: fx.priced.id }, data: { basePrice: 999_999 } });
    const view = await http().get(`${API}/store/orders/${res.body.code}?t=${res.body.accessToken}`).expect(200);
    expect(view.body.items[0].unitPrice).toBe(90_000);
    await prisma.productVariant.update({ where: { id: fx.priced.id }, data: { basePrice: 100_000 } });

    // Wrong token → 404; guest lookup with phone works
    await http().get(`${API}/store/orders/${res.body.code}?t=wrong`).expect(404);
    await http().post(`${API}/store/orders/lookup`).send({ code: res.body.code, phone: contact.phone }).expect(200);
    await http().post(`${API}/store/orders/lookup`).send({ code: res.body.code, phone: '0987654321' }).expect(404);
  });

  it('never oversells under concurrent checkouts', async () => {
    const v = await prisma.productVariant.create({
      data: { productId: fx.product.id, sku: `RACE-${Date.now()}`, name: 'race', basePrice: 10_000, moq: 1, stockOnHand: 5 },
    });
    const results = await Promise.all(
      Array.from({ length: 4 }, () => http().post(`${API}/store/orders`).send({ contact, shipping, paymentMethod: 'COD', items: [{ variantId: v.id, qty: 2 }] })),
    );
    const ok = results.filter((r) => r.status === 201).length;
    expect(ok).toBe(2);
    expect((await stock(v.id)).stockReserved).toBe(4);
  });
});

describe('Order lifecycle & payments (ADM-11)', () => {
  it('confirm → prepare → ship → complete with manual payments', async () => {
    const placed = await http().post(`${API}/store/orders`).send({ contact, shipping, paymentMethod: 'BANK_TRANSFER', items: [{ variantId: fx.priced.id, qty: 10 }] }).expect(201);
    const order = await prisma.order.findUniqueOrThrow({ where: { code: placed.body.code } });
    const sales = await staffAgent(app, 'SALES');
    const warehouse = await staffAgent(app, 'WAREHOUSE');
    const before = await stock(fx.priced.id);

    // Warehouse cannot confirm (needs order.write)
    await warehouse.post(`${API}/admin/orders/${order.id}/confirm`).send({ shippingFee: 30_000 }).expect(403);
    const confirmed = await sales.post(`${API}/admin/orders/${order.id}/confirm`).send({ shippingFee: 30_000 }).expect(200);
    expect(confirmed.body.total).toBe(10 * 100_000 + 30_000);

    // The amount due now includes the shipping fee
    const view = await http().get(`${API}/store/orders/${order.code}?t=${order.accessToken}`).expect(200);
    expect(view.body.payment.qrUrl).toContain('img.vietqr.io');
    expect(view.body.payment.amount).toBe(10 * 100_000 + 30_000);

    // Invalid jump is blocked
    await warehouse.post(`${API}/admin/orders/${order.id}/status`).send({ status: 'COMPLETED' }).expect(400);
    await warehouse.post(`${API}/admin/orders/${order.id}/status`).send({ status: 'PREPARING' }).expect(200);
    await warehouse.post(`${API}/admin/orders/${order.id}/status`).send({ status: 'SHIPPED', carrier: 'GHN', trackingCode: 'GHN123' }).expect(200);
    const after = await stock(fx.priced.id);
    expect(before.stockOnHand - after.stockOnHand).toBe(10);
    expect(before.stockReserved - after.stockReserved).toBe(10);

    const p1 = await sales.post(`${API}/admin/orders/${order.id}/payments`).send({ amount: 500_000, method: 'BANK_TRANSFER' }).expect(201);
    expect(p1.body.paymentStatus).toBe('PARTIALLY_PAID');
    const p2 = await sales.post(`${API}/admin/orders/${order.id}/payments`).send({ amount: 530_000, method: 'BANK_TRANSFER' }).expect(201);
    expect(p2.body.paymentStatus).toBe('PAID');
    await telegramAbout(order.code, 'Đơn đã thanh toán đủ');
    await warehouse.post(`${API}/admin/orders/${order.id}/status`).send({ status: 'COMPLETED' }).expect(200);

    const detail = await sales.get(`${API}/admin/orders/${order.id}`).expect(200);
    expect(detail.body.history.map((h: any) => h.toStatus)).toEqual(['PENDING_CONFIRMATION', 'CONFIRMED', 'PREPARING', 'SHIPPED', 'COMPLETED']);
  });

  it('cancelling releases the reservation and requires a reason', async () => {
    const placed = await http().post(`${API}/store/orders`).send({ contact, shipping, paymentMethod: 'COD', items: [{ variantId: fx.priced.id, qty: 12 }] }).expect(201);
    const order = await prisma.order.findUniqueOrThrow({ where: { code: placed.body.code } });
    const sales = await staffAgent(app, 'OWNER');
    const before = await stock(fx.priced.id);
    await sales.post(`${API}/admin/orders/${order.id}/status`).send({ status: 'CANCELLED' }).expect(400);
    await sales.post(`${API}/admin/orders/${order.id}/status`).send({ status: 'CANCELLED', cancelReason: 'Khách đổi ý' }).expect(200);
    expect(before.stockReserved - (await stock(fx.priced.id)).stockReserved).toBe(12);
  });
});

describe('RFQ → Quote → Order (AC-07, AC-08)', () => {
  it('full negotiation flow with snapshot of negotiated prices', async () => {
    const submitted = await http().post(`${API}/store/rfqs`).send({ contact, note: 'Cần giá tốt', items: [{ variantId: fx.priced.id, qty: 60 }] }).expect(201);
    expect(submitted.body.code).toMatch(/^RFQ-/);
    const rfq = await prisma.rfq.findUniqueOrThrow({ where: { code: submitted.body.code } });
    const sales = await staffAgent(app, 'SALES');

    const suggestion = await sales.get(`${API}/admin/rfqs/${rfq.id}/quote-suggestion`).expect(200);
    expect(suggestion.body[0].listUnitPrice).toBe(90_000);

    const quote = await sales
      .post(`${API}/admin/rfqs/${rfq.id}/quotes`)
      .send({ validUntil: new Date(Date.now() + 7 * 86_400_000).toISOString(), shippingFee: 50_000, items: [{ variantId: fx.priced.id, qty: 60, unitPrice: 85_000 }] })
      .expect(201);
    expect(quote.body.total).toBe(60 * 85_000 + 50_000);
    const sent = await sales.post(`${API}/admin/quotes/${quote.body.id}/send`).expect(200);
    const token = sent.body.acceptToken;

    const pub = await http().get(`${API}/store/quotes/${token}`).expect(200);
    expect(pub.body.status).toBe('SENT');

    const accepted = await http()
      .post(`${API}/store/quotes/${token}/accept`)
      .send({ contact: { fullName: contact.fullName, phone: contact.phone, email: contact.email }, shipping, paymentMethod: 'BANK_TRANSFER' })
      .expect(200);
    const order = await prisma.order.findUniqueOrThrow({ where: { code: accepted.body.code }, include: { items: true } });
    expect(order.source).toBe('RFQ');
    expect(order.purchaseType).toBe('WHOLESALE');
    await telegramAbout(submitted.body.code, 'Yêu cầu mua sỉ');
    await telegramAbout(order.code, 'Đơn hàng mới');
    expect(order.items[0]!.unitPrice).toBe(85_000);
    expect(order.shippingFee).toBe(50_000n);

    // Second acceptance is refused
    await http()
      .post(`${API}/store/quotes/${token}/accept`)
      .send({ contact: { fullName: contact.fullName, phone: contact.phone }, shipping, paymentMethod: 'COD' })
      .expect(409);

    const detail = await sales.get(`${API}/admin/rfqs/${rfq.id}`).expect(200);
    expect(detail.body.status).toBe('CONVERTED_TO_ORDER');
    expect(detail.body.history.map((h: any) => h.toStatus)).toEqual(['NEW', 'REVIEWING', 'QUOTED', 'CUSTOMER_CONFIRMED', 'CONVERTED_TO_ORDER']);
  });

  it('admin can convert when the customer confirmed offline', async () => {
    const submitted = await http().post(`${API}/store/rfqs`).send({ contact, items: [{ variantId: fx.priced.id, qty: 10 }] }).expect(201);
    const rfq = await prisma.rfq.findUniqueOrThrow({ where: { code: submitted.body.code } });
    const sales = await staffAgent(app, 'SALES');
    const quote = await sales
      .post(`${API}/admin/rfqs/${rfq.id}/quotes`)
      .send({ validUntil: new Date(Date.now() + 86_400_000).toISOString(), items: [{ variantId: fx.priced.id, qty: 10, unitPrice: 95_000 }] })
      .expect(201);
    await sales.post(`${API}/admin/quotes/${quote.body.id}/send`).expect(200);
    const order = await sales
      .post(`${API}/admin/rfqs/${rfq.id}/convert`)
      .send({ quoteId: quote.body.id, contact: { fullName: 'Khách B', phone: '0911111111' }, shipping, paymentMethod: 'COD' })
      .expect(201);
    expect(order.body.code).toMatch(/^ORD-/);
  });
});

describe('Access control (AC-05, BR-07)', () => {
  it('only settings managers can use the Telegram endpoints', async () => {
    await http().get(`${API}/admin/telegram/chats`).expect(401);
    const sales = await staffAgent(app, 'SALES');
    await sales.post(`${API}/admin/telegram/test`).send({ chatId: '12345' }).expect(403);
  });

  it('staff endpoints require login and the right permission', async () => {
    await http().get(`${API}/admin/orders`).expect(401);
    const marketing = await staffAgent(app, 'MARKETING');
    await marketing.get(`${API}/admin/orders`).expect(403);
    await marketing.get(`${API}/admin/suppliers`).expect(403);
    const sales = await staffAgent(app, 'SALES');
    await sales.put(`${API}/admin/settings/bank`).send({ bankBin: '970436', bankName: 'x', accountNo: '1234', accountName: 'x' }).expect(403);
    await sales.get(`${API}/admin/audit-logs`).expect(403);
  });

  it('cost prices are hidden from staff without cost.view', async () => {
    const sales = await staffAgent(app, 'SALES');
    const res = await sales.get(`${API}/admin/products/${fx.product.id}`).expect(200);
    expect(allKeys(res.body).has('costPrice')).toBe(false);
    const owner = await staffAgent(app, 'OWNER');
    const res2 = await owner.get(`${API}/admin/products/${fx.product.id}`).expect(200);
    expect(allKeys(res2.body).has('costPrice')).toBe(true);
  });

  it('customers only see their own orders', async () => {
    const [pa, pb] = [uniquePhone(), uniquePhone()];
    const a = request.agent(app.getHttpServer());
    const b = request.agent(app.getHttpServer());
    await a.post(`${API}/store/auth/register`).send({ email: uniqueEmail('a'), password: 'Password123', fullName: 'Khách A', phone: pa }).expect(201);
    await b.post(`${API}/store/auth/register`).send({ email: uniqueEmail('b'), password: 'Password123', fullName: 'Khách B', phone: pb }).expect(201);
    await a.post(`${API}/store/orders`).send({ contact: { fullName: 'Khách A', phone: pa }, shipping, paymentMethod: 'COD', items: [{ variantId: fx.priced.id, qty: 10 }] }).expect(201);
    const mineA = await a.get(`${API}/store/me/orders`).expect(200);
    const mineB = await b.get(`${API}/store/me/orders`).expect(200);
    expect(mineA.body.total).toBe(1);
    expect(mineB.body.total).toBe(0);
    await http().get(`${API}/store/me/orders`).expect(401);
  });

  it('audit log records price changes (BR-10)', async () => {
    const owner = await staffAgent(app, 'OWNER');
    await owner.patch(`${API}/admin/variants/${fx.priced.id}`).send({ basePrice: 101_000 }).expect(200);
    const v = await prisma.productVariant.findUniqueOrThrow({ where: { id: fx.priced.id }, include: { priceTiers: true } });
    expect(v.priceTiers).toHaveLength(1); // PATCH must not wipe tiers
    expect(v.isActive).toBe(true); // nor reset defaults
    const logs = await owner.get(`${API}/admin/audit-logs?entityId=${fx.priced.id}`).expect(200);
    expect(logs.body.items.some((l: any) => l.action === 'variant.price_change')).toBe(true);
  });
});

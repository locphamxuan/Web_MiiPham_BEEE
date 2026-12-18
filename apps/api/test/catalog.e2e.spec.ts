import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createApp, seedBase, staffAgent } from './helpers.js';

const API = '/api/v1';
const RUN = Date.now().toString(36);
let app: INestApplication;
let prisma: PrismaService;
let fx: Awaited<ReturnType<typeof seedBase>>;
let owner: ReturnType<typeof request.agent>;

beforeAll(async () => {
  ({ app, prisma } = await createApp());
  fx = await seedBase(prisma);
  owner = await staffAgent(app, 'OWNER');
});
afterAll(async () => app?.close());

const http = () => request(app.getHttpServer());

/** Admin product lifecycle as the admin dashboard drives it: create → list → edit → publish → variants → delete. */
describe('Admin product CRUD', () => {
  const sku = (s: string) => `CRUD-${RUN}-${s}`.toUpperCase();
  let id: string;
  let slug: string;
  let brandId: string;

  it('creates a product as a draft with variants, tiers, images and attributes', async () => {
    const brand = await owner.post(`${API}/admin/brands`).send({ name: `Brand ${RUN}` }).expect(201);
    brandId = brand.body.id;
    const res = await owner
      .post(`${API}/admin/products`)
      .send({
        name: `Kem dưỡng CRUD ${RUN}`,
        categoryId: fx.category.id,
        brandId,
        shortDescription: 'Kem dưỡng ẩm cho spa',
        description: '<p>Mô tả</p><script>alert(1)</script>',
        images: [{ url: 'https://example.com/crud.png', alt: 'Kem' }],
        attributes: [{ name: 'Dung tích', value: '50ml' }],
        variants: [
          { sku: sku('50'), name: '50ml', basePrice: 200_000, moq: 6, priceTiers: [{ minQty: 24, unitPrice: 180_000 }] },
          { sku: sku('100'), name: '100ml', basePrice: 350_000, moq: 6 },
        ],
      })
      .expect(201);
    id = res.body.id;
    slug = res.body.slug;
    expect(res.body.status).toBe('DRAFT');
    expect(slug).toMatch(/^kem-duong-crud-/);
    expect(res.body.description).not.toContain('<script');
    expect(res.body.variants).toHaveLength(2);
    expect(res.body.images).toHaveLength(1);
    expect((await prisma.product.findUniqueOrThrow({ where: { id } })).priceFrom).toBe(200_000);
  });

  it('rejects invalid input and duplicate SKUs', async () => {
    const base = { name: 'X', categoryId: fx.category.id, variants: [{ sku: sku('BAD'), name: 'a', basePrice: 1 }] };
    expect((await owner.post(`${API}/admin/products`).send(base).expect(400)).body.code).toBe('VALIDATION_ERROR');
    const dup = { ...base, name: 'Trùng SKU', variants: [base.variants[0], base.variants[0]] };
    expect((await owner.post(`${API}/admin/products`).send(dup).expect(400)).body.code).toBe('DUPLICATE_SKU');
  });

  it('lists, searches and filters the new product', async () => {
    const list = await owner.get(`${API}/admin/products?status=DRAFT&pageSize=100`).expect(200);
    expect(list.body.items.some((p: { id: string }) => p.id === id)).toBe(true);
    const found = await owner.get(`${API}/admin/products?q=${encodeURIComponent(`kem duong crud ${RUN}`)}`).expect(200);
    expect(found.body.items.map((p: { id: string }) => p.id)).toContain(id);
    const byBrand = await owner.get(`${API}/admin/products?brandId=${brandId}`).expect(200);
    expect(byBrand.body.items.map((p: { id: string }) => p.id)).toEqual([id]);
  });

  it('shows the full product for editing', async () => {
    const res = await owner.get(`${API}/admin/products/${id}`).expect(200);
    expect(res.body.variants.find((v: { sku: string }) => v.sku === sku('50')).priceTiers).toEqual([expect.objectContaining({ minQty: 24, unitPrice: 180_000 })]);
    expect(res.body.attributes).toEqual([expect.objectContaining({ name: 'Dung tích', value: '50ml' })]);
  });

  it('updates only the fields sent (PATCH keeps omitted fields)', async () => {
    const res = await owner
      .patch(`${API}/admin/products/${id}`)
      .send({ name: `Kem dưỡng CRUD sửa ${RUN}`, isFeatured: true, images: [{ url: 'https://example.com/a.png' }, { url: 'https://example.com/b.png' }] })
      .expect(200);
    expect(res.body.name).toBe(`Kem dưỡng CRUD sửa ${RUN}`);
    expect(res.body.isFeatured).toBe(true);
    expect(res.body.images).toHaveLength(2);
    expect(res.body.shortDescription).toBe('Kem dưỡng ẩm cho spa');
    expect(res.body.attributes).toHaveLength(1);
    expect(res.body.brandId).toBe(brandId);
  });

  it('publishes the product so the storefront shows it, and unpublishes it again', async () => {
    await http().get(`${API}/store/products/${slug}`).expect(404);
    expect((await owner.post(`${API}/admin/products/${id}/status`).send({ status: 'PUBLISHED' }).expect(200)).body.status).toBe('PUBLISHED');
    const store = await http().get(`${API}/store/products/${slug}`).expect(200);
    expect(store.body.isFeatured).toBe(true);
    await owner.post(`${API}/admin/products/${id}/status`).send({ status: 'DRAFT' }).expect(200);
    await http().get(`${API}/store/products/${slug}`).expect(404);
    await owner.post(`${API}/admin/products/${id}/status`).send({ status: 'PUBLISHED' }).expect(200);
  });

  it('refuses to publish an incomplete product', async () => {
    const bare = await owner
      .post(`${API}/admin/products`)
      .send({ name: `Thiếu dữ liệu ${RUN}`, categoryId: fx.category.id, variants: [{ sku: sku('BARE'), name: 'a', basePrice: 1000 }] })
      .expect(201);
    const res = await owner.post(`${API}/admin/products/${bare.body.id}/status`).send({ status: 'PUBLISHED' }).expect(400);
    expect(res.body.code).toBe('PRODUCT_INCOMPLETE');
  });

  it('adds, edits and removes variants, keeping priceFrom in sync', async () => {
    const added = await owner.post(`${API}/admin/products/${id}/variants`).send({ sku: sku('10'), name: '10ml', basePrice: 90_000, moq: 12 }).expect(201);
    const priceFrom = async () => (await prisma.product.findUniqueOrThrow({ where: { id } })).priceFrom;
    expect(await priceFrom()).toBe(90_000);

    const edited = await owner.patch(`${API}/admin/variants/${added.body.id}`).send({ name: '10ml mini', basePrice: 95_000 }).expect(200);
    expect(edited.body).toMatchObject({ name: '10ml mini', basePrice: 95_000, moq: 12, sku: sku('10') });
    expect(await priceFrom()).toBe(95_000);

    await owner.delete(`${API}/admin/variants/${added.body.id}`).expect(204);
    expect(await priceFrom()).toBe(200_000);
    const detail = await owner.get(`${API}/admin/products/${id}`).expect(200);
    expect(detail.body.variants.map((v: { sku: string }) => v.sku).sort()).toEqual([sku('100'), sku('50')]);
  });

  it('keeps at least one variant', async () => {
    const detail = await owner.get(`${API}/admin/products/${id}`).expect(200);
    const [first, second] = detail.body.variants;
    await owner.delete(`${API}/admin/variants/${first.id}`).expect(204);
    expect((await owner.delete(`${API}/admin/variants/${second.id}`).expect(400)).body.code).toBe('LAST_VARIANT');
  });

  it('only lets staff with catalog rights write', async () => {
    const sales = await staffAgent(app, 'SALES');
    await sales.get(`${API}/admin/products/${id}`).expect(200);
    await sales.patch(`${API}/admin/products/${id}`).send({ name: 'Hack' }).expect(403);
    await sales.delete(`${API}/admin/products/${id}`).expect(403);
    await http().get(`${API}/admin/products`).expect(401);
  });

  it('soft-deletes the product: gone from admin and store, row kept, slug freed', async () => {
    await owner.delete(`${API}/admin/products/${id}`).expect(204);
    await owner.get(`${API}/admin/products/${id}`).expect(404);
    await http().get(`${API}/store/products/${slug}`).expect(404);
    const list = await owner.get(`${API}/admin/products?pageSize=100&q=${encodeURIComponent(`crud sua ${RUN}`)}`).expect(200);
    expect(list.body.items.map((p: { id: string }) => p.id)).not.toContain(id);
    const row = await prisma.product.findUniqueOrThrow({ where: { id } });
    expect(row.deletedAt).not.toBeNull();
    expect(row.slug).not.toBe(slug);
    const audits = await prisma.auditLog.findMany({ where: { entityId: id }, select: { action: true } });
    expect(audits.map((a) => a.action)).toEqual(expect.arrayContaining(['product.create', 'product.update', 'product.delete']));
  });
});

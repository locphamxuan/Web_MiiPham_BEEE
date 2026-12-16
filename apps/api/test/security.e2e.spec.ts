import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Permission } from '@b2b/shared';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { MailMessage, MailService } from '../src/modules/notifications/mail.service.js';
import { hashPassword } from '../src/modules/auth/password.js';
import { contact, createApp, PASSWORD, seedBase, shipping, staffAgent, uniqueEmail, uniquePhone } from './helpers.js';

const API = '/api/v1';
let app: INestApplication;
let prisma: PrismaService;
let fx: Awaited<ReturnType<typeof seedBase>>;
const mails: MailMessage[] = [];

beforeAll(async () => {
  ({ app, prisma } = await createApp([{ token: MailService, value: { send: (m: MailMessage) => mails.push(m) } }]));
  fx = await seedBase(prisma);
});
afterAll(async () => app?.close());

const http = () => request(app.getHttpServer());
const linkToken = (to: string) => {
  const m = [...mails].reverse().find((x) => x.to === to);
  return m?.html.match(/token=([\w-]+)/)?.[1];
};

describe('Database hardening', () => {
  it('enables row level security on every public table (blocks the Supabase Data API)', async () => {
    const rows = await prisma.$queryRaw<{ relname: string }[]>`
      SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND NOT c.relrowsecurity`;
    expect(rows.map((r) => r.relname)).toEqual([]);
  });
});

describe('Login brute-force protection', () => {
  it('locks a staff account after 5 failures, even for the right password, and audits it', async () => {
    const email = uniqueEmail('lock-staff');
    const role = await prisma.role.findUniqueOrThrow({ where: { code: 'SALES' } });
    const staff = await prisma.staffUser.create({ data: { email, fullName: 'Lock', passwordHash: await hashPassword(PASSWORD), roleId: role.id } });
    for (let i = 0; i < 5; i++) await http().post(`${API}/admin/auth/login`).send({ email, password: 'wrong-pass-1' }).expect(401);
    const locked = await http().post(`${API}/admin/auth/login`).send({ email, password: PASSWORD }).expect(429);
    expect(locked.body.code).toBe('ACCOUNT_LOCKED');
    expect(await prisma.auditLog.count({ where: { entityId: staff.id, action: 'staff.login_locked' } })).toBe(1);

    // An owner resetting the password lifts the lock.
    const owner = await staffAgent(app, 'OWNER');
    await owner.post(`${API}/admin/staff/${staff.id}/password`).send({ password: 'NewStaffPass99' }).expect(200);
    await http().post(`${API}/admin/auth/login`).send({ email, password: 'NewStaffPass99' }).expect(200);
  });

  it('locks a customer account after 5 failures', async () => {
    const email = uniqueEmail('lock-cus');
    await http().post(`${API}/store/auth/register`).send({ email, password: 'Password123', fullName: 'Khách khoá', phone: uniquePhone() }).expect(201);
    for (let i = 0; i < 5; i++) await http().post(`${API}/store/auth/login`).send({ email, password: 'Wrong12345' }).expect(401);
    await http().post(`${API}/store/auth/login`).send({ email, password: 'Password123' }).expect(429);
  });

  it('rejects weak passwords', async () => {
    const res = await http().post(`${API}/store/auth/register`).send({ email: uniqueEmail('weak'), password: 'abcdefgh', fullName: 'Yếu', phone: uniquePhone() }).expect(400);
    expect(JSON.stringify(res.body)).toContain('chữ số');
  });
});

describe('Session revocation', () => {
  it('a customer password change kills access tokens of other devices but keeps the current one', async () => {
    const email = uniqueEmail('revoke');
    const a = request.agent(app.getHttpServer());
    const b = request.agent(app.getHttpServer());
    await a.post(`${API}/store/auth/register`).send({ email, password: 'Password123', fullName: 'Hai máy', phone: uniquePhone() }).expect(201);
    await b.post(`${API}/store/auth/login`).send({ email, password: 'Password123' }).expect(200);
    // JWT iat has second precision: make sure the change happens in a later second than b's token.
    await new Promise((r) => setTimeout(r, 1100));
    await a.post(`${API}/store/auth/change-password`).send({ currentPassword: 'Password123', newPassword: 'Password456' }).expect(200);
    await a.get(`${API}/store/auth/me`).expect(200);
    await b.get(`${API}/store/auth/me`).expect(401);
  });

  it('staff can change their own password', async () => {
    const email = uniqueEmail('self-pw');
    const role = await prisma.role.findUniqueOrThrow({ where: { code: 'WAREHOUSE' } });
    await prisma.staffUser.create({ data: { email, fullName: 'Self', passwordHash: await hashPassword(PASSWORD), roleId: role.id } });
    const agent = request.agent(app.getHttpServer());
    await agent.post(`${API}/admin/auth/login`).send({ email, password: PASSWORD }).expect(200);
    await agent.post(`${API}/admin/auth/change-password`).send({ currentPassword: PASSWORD, newPassword: 'short1' }).expect(400);
    await agent.post(`${API}/admin/auth/change-password`).send({ currentPassword: 'nope', newPassword: 'LongEnough123' }).expect(400);
    await agent.post(`${API}/admin/auth/change-password`).send({ currentPassword: PASSWORD, newPassword: 'LongEnough123' }).expect(200);
    await agent.get(`${API}/admin/auth/me`).expect(200);
    await http().post(`${API}/admin/auth/login`).send({ email, password: 'LongEnough123' }).expect(200);
  });
});

describe('Account claim for guest-order emails', () => {
  it('does not hand guest order history to whoever registers first; the email owner must confirm', async () => {
    const email = uniqueEmail('claim');
    const phone = uniquePhone();
    await http()
      .post(`${API}/store/orders`)
      .send({ contact: { ...contact, email, phone }, shipping, paymentMethod: 'COD', items: [{ variantId: fx.priced.id, qty: 10 }] })
      .expect(201);

    const attacker = request.agent(app.getHttpServer());
    const res = await attacker.post(`${API}/store/auth/register`).send({ email, password: 'Password123', fullName: 'Kẻ lạ', phone: uniquePhone() }).expect(202);
    expect(res.body.pendingVerification).toBe(true);
    expect(res.headers['set-cookie']).toBeUndefined();
    await http().post(`${API}/store/auth/login`).send({ email, password: 'Password123' }).expect(401);

    // The real owner registers too and confirms from the inbox: only the confirmed request activates the account.
    await http().post(`${API}/store/auth/register`).send({ email, password: 'Owner12345', fullName: 'Chủ email', phone }).expect(202);
    const token = linkToken(email)!;
    const ok = await http().post(`${API}/store/auth/verify-email`).send({ token }).expect(200);
    expect(ok.body.claimed).toBe(true);
    await http().post(`${API}/store/auth/verify-email`).send({ token }).expect(400);

    const owner = request.agent(app.getHttpServer());
    await owner.post(`${API}/store/auth/login`).send({ email, password: 'Owner12345' }).expect(200);
    const orders = await owner.get(`${API}/store/me/orders`).expect(200);
    expect(orders.body.items ?? orders.body).toHaveLength(1);
    await http().post(`${API}/store/auth/login`).send({ email, password: 'Password123' }).expect(401);
  });
});

describe('Guest order lookup', () => {
  it('locks lookups of one order after 5 wrong phone numbers', async () => {
    const phone = uniquePhone();
    const order = await http()
      .post(`${API}/store/orders`)
      .send({ contact: { ...contact, email: undefined, phone }, shipping, paymentMethod: 'COD', items: [{ variantId: fx.priced.id, qty: 10 }] })
      .expect(201);
    const wrong = phone === '0900000000' ? '0900000001' : '0900000000';
    for (let i = 0; i < 5; i++) await http().post(`${API}/store/orders/lookup`).send({ code: order.body.code, phone: wrong }).expect(404);
    const locked = await http().post(`${API}/store/orders/lookup`).send({ code: order.body.code, phone }).expect(429);
    expect(locked.body.code).toBe('TOO_MANY_ATTEMPTS');
    const row = await prisma.order.findUniqueOrThrow({ where: { code: order.body.code } });
    expect(row.lookupLockedUntil!.getTime()).toBeGreaterThan(Date.now());
  });
});

describe('Staff privilege escalation', () => {
  it('staff.manage without ownership cannot grant more power than it holds or touch owners', async () => {
    const hr = await prisma.role.create({ data: { code: `HR_${Date.now()}`, name: 'HR', permissions: [Permission.StaffManage] } });
    const email = uniqueEmail('hr');
    await prisma.staffUser.create({ data: { email, fullName: 'HR', passwordHash: await hashPassword(PASSWORD), roleId: hr.id } });
    const agent = request.agent(app.getHttpServer());
    await agent.post(`${API}/admin/auth/login`).send({ email, password: PASSWORD }).expect(200);

    const roles = await prisma.role.findMany();
    const id = (code: string) => roles.find((r) => r.code === code)!.id;
    const owner = await prisma.staffUser.findUniqueOrThrow({ where: { email: 'owner@test.local' } });
    const sales = await prisma.staffUser.findUniqueOrThrow({ where: { email: 'sales@test.local' } });

    const newStaff = { email: uniqueEmail('esc'), fullName: 'Esc', password: 'StaffPass123' };
    await agent.post(`${API}/admin/staff`).send({ ...newStaff, roleId: id('OWNER') }).expect(403);
    await agent.post(`${API}/admin/staff`).send({ ...newStaff, roleId: id('SALES') }).expect(403);
    await agent.patch(`${API}/admin/staff/${sales.id}`).send({ roleId: id('OWNER') }).expect(403);
    await agent.patch(`${API}/admin/staff/${owner.id}`).send({ isActive: false }).expect(403);
    await agent.post(`${API}/admin/staff/${owner.id}/password`).send({ password: 'Hijacked12345' }).expect(403);
    await agent.patch(`${API}/admin/roles/${hr.id}`).send({ permissions: [Permission.StaffManage, Permission.CostView] }).expect(403);
    await agent.patch(`${API}/admin/roles/${id('SALES')}`).send({ permissions: [Permission.StaffManage] }).expect(403);

    // Assigning a role within its own permissions is still allowed.
    await agent.post(`${API}/admin/staff`).send({ ...newStaff, roleId: hr.id }).expect(201);
  });
});

describe('Customer self-deletion (Decree 13/2023)', () => {
  it('erases personal data, signs out and keeps the order snapshot', async () => {
    const email = uniqueEmail('erase');
    const phone = uniquePhone();
    const agent = request.agent(app.getHttpServer());
    await agent.post(`${API}/store/auth/register`).send({ email, password: 'Password123', fullName: 'Xoá tôi', phone, companyName: 'Shop X' }).expect(201);
    const order = await agent
      .post(`${API}/store/orders`)
      .send({ contact: { ...contact, email, phone }, shipping, paymentMethod: 'COD', items: [{ variantId: fx.priced.id, qty: 10 }] })
      .expect(201);

    await agent.delete(`${API}/store/auth/me`).send({ password: 'wrong' }).expect(400);
    await agent.delete(`${API}/store/auth/me`).send({ password: 'Password123' }).expect(204);
    await agent.get(`${API}/store/auth/me`).expect(401);
    await http().post(`${API}/store/auth/login`).send({ email, password: 'Password123' }).expect(401);

    const row = await prisma.order.findUniqueOrThrow({ where: { code: order.body.code }, include: { customer: true } });
    expect(row.customer).toMatchObject({ email: null, phone: '', passwordHash: null, companyName: null, isActive: false });
    expect(row.customer!.deletedAt).not.toBeNull();
    expect(row.code).toBe(order.body.code);

    // The email is free again.
    await http().post(`${API}/store/auth/register`).send({ email, password: 'Password123', fullName: 'Mới', phone: uniquePhone() }).expect(201);
  });
});

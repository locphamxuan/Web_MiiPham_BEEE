import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '../../config/env.js';
import type { SettingsService } from '../settings/settings.service.js';
import { NotifiedOrder, telegramMessages, vnTime } from './telegram-messages.js';
import { TelegramService } from './telegram.service.js';

const TOKEN = '123456:unit-test-token';
const bank = { bankBin: '970436', bankName: 'Vietcombank', accountNo: '0123456789', accountName: 'CONG TY XQ' };
const order: NotifiedOrder = {
  id: 'o1', code: 'ORD-261228-0001', purchaseType: 'RETAIL', paymentMethod: 'BANK_TRANSFER', fullName: 'Lan <b>& Co</b>', phone: '0912345678', email: null,
  companyName: null, address: '1 Lê Lợi', ward: null, district: null, province: 'TP. Hồ Chí Minh', note: null, total: 250_000n, paidAmount: 0n,
  createdAt: new Date('2026-12-28T18:05:09Z'), items: [{ productName: 'Serum', variantName: '30ml', qty: 1, lineTotal: 250_000n }],
};

describe('telegram messages', () => {
  it('shows the date and time in Vietnam', () => {
    expect(vnTime(order.createdAt)).toMatch(/01:05:09/);
    expect(vnTime(order.createdAt)).toMatch(/29\/12\/2026/);
  });

  it('contains the transfer details and escapes customer input', () => {
    const msg = telegramMessages.orderPlaced(order, bank, 'https://admin.test/don-hang/o1');
    for (const part of ['ORD-261228-0001', 'Mua lẻ', '0123456789', '250.000', '0912345678', 'https://admin.test/don-hang/o1']) expect(msg).toContain(part);
    expect(msg).toContain('Lan &lt;b&gt;&amp; Co&lt;/b&gt;');
  });

  it('omits transfer details for COD and warns when no bank account is set', () => {
    expect(telegramMessages.orderPlaced({ ...order, paymentMethod: 'COD' }, bank, 'x')).not.toContain('0123456789');
    expect(telegramMessages.orderPlaced(order, null, 'x')).toContain('Chưa cấu hình tài khoản ngân hàng');
  });

  it('stays below the Telegram limit for very large carts', () => {
    const items = Array.from({ length: 200 }, () => ({ productName: 'S'.repeat(200), variantName: 'V'.repeat(120), qty: 1_000_000, lineTotal: 999_999_999_999n }));
    const msg = telegramMessages.orderPlaced({ ...order, items, note: 'n'.repeat(1000), address: 'a'.repeat(300) }, bank, 'x');
    expect(msg.length).toBeLessThan(4096);
    expect(msg).toContain('185 sản phẩm khác');
  });

  it('reports what is still due after a payment', () => {
    const p = { amount: 100_000n, method: 'BANK_TRANSFER' as const, reference: 'FT123', paidAt: order.createdAt };
    expect(telegramMessages.paymentRecorded({ ...order, paidAmount: 100_000n }, p, 'x')).toContain('150.000');
    expect(telegramMessages.paymentRecorded({ ...order, paidAmount: 250_000n }, p, 'x')).toContain('thanh toán đủ');
  });
});

describe('TelegramService', () => {
  const service = (ids: string[]) => new TelegramService({ get: () => Promise.resolve(ids) } as unknown as SettingsService);
  const reply = (body: object) => Promise.resolve(new Response(JSON.stringify(body)));
  const original = env().TELEGRAM_BOT_TOKEN;

  beforeEach(() => {
    env().TELEGRAM_BOT_TOKEN = TOKEN;
  });
  afterEach(() => {
    env().TELEGRAM_BOT_TOKEN = original;
    vi.unstubAllGlobals();
  });

  it('sends to every configured chat', async () => {
    const fetchMock = vi.fn(() => reply({ ok: true, result: {} }));
    vi.stubGlobal('fetch', fetchMock);
    await service(['11111', '-22222']).notify('hi');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('does nothing without a token', async () => {
    env().TELEGRAM_BOT_TOKEN = '';
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await service(['11111']).notify('hi');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('never throws from notify and never exposes the token', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error(`connect https://api.telegram.org/bot${TOKEN}/sendMessage`))));
    await expect(service(['11111']).notify('hi')).resolves.toBeUndefined();
    await expect(service([]).sendMessage('11111', 'hi')).rejects.not.toThrow(TOKEN);
  });

  it('lists each chat that wrote to the bot once', async () => {
    const chat = { id: -100123, type: 'supergroup', title: 'Đơn hàng XQ' };
    vi.stubGlobal('fetch', vi.fn(() => reply({ ok: true, result: [{ message: { chat } }, { my_chat_member: { chat } }, {}] })));
    expect(await service([]).recentChats()).toEqual([{ id: '-100123', name: 'Đơn hàng XQ', type: 'supergroup' }]);
  });
});

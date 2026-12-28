import { formatVnd, PAYMENT_METHOD_LABEL, PaymentMethod, PURCHASE_TYPE_LABEL, PurchaseType } from '@b2b/shared';
import { escapeHtml } from './mail.service.js';
import type { BankInfo } from './templates.js';

/** Telegram rejects messages over 4096 characters: long carts are summarised instead. */
const MAX_LINES = 15;

export interface NotifiedOrder {
  id: string;
  code: string;
  purchaseType: PurchaseType;
  paymentMethod: PaymentMethod;
  fullName: string;
  phone: string;
  email: string | null;
  companyName: string | null;
  address: string;
  ward: string | null;
  district: string | null;
  province: string;
  note: string | null;
  total: bigint;
  paidAmount: bigint;
  createdAt: Date;
  items: { productName: string; variantName: string; qty: number; lineTotal: bigint }[];
}

export interface NotifiedRfq {
  id: string;
  code: string;
  fullName: string;
  phone: string;
  companyName: string | null;
  note: string | null;
  createdAt: Date;
  items: { productName: string; variantName: string; qty: number }[];
}

export interface NotifiedPayment {
  amount: bigint;
  method: PaymentMethod;
  reference: string | null;
  paidAt: Date;
}

const money = (v: bigint) => escapeHtml(formatVnd(Number(v)));
const text = (v: string, max = 200) => escapeHtml(v.length > max ? `${v.slice(0, max)}…` : v);

const dateTime = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', second: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric', hour12: false,
});
export const vnTime = (d: Date) => dateTime.format(d);

function itemLines<T extends { productName: string; variantName: string; qty: number }>(items: T[], suffix: (i: T) => string) {
  const rows = items.slice(0, MAX_LINES).map((i) => `• ${text(i.productName, 80)} (${text(i.variantName, 40)}) × ${i.qty}${suffix(i)}`);
  if (items.length > MAX_LINES) rows.push(`… và ${items.length - MAX_LINES} sản phẩm khác`);
  return rows;
}

const link = (href: string, label: string) => `<a href="${escapeHtml(href)}">${label}</a>`;
const join = (lines: (string | null | false | undefined)[]) => lines.filter((l) => typeof l === 'string').join('\n');

/** What the customer was asked to transfer, so staff can match the bank statement. */
function transferLines(o: NotifiedOrder, bank: BankInfo | null) {
  if (o.paymentMethod !== 'BANK_TRANSFER') return [];
  if (!bank) return ['', '⚠️ Chưa cấu hình tài khoản ngân hàng: khách chưa thấy thông tin chuyển khoản.'];
  return [
    '',
    '<b>Thông tin chuyển khoản</b>',
    `Ngân hàng: ${text(bank.bankName)}`,
    `Số TK: <code>${escapeHtml(bank.accountNo)}</code> – ${text(bank.accountName)}`,
    `Số tiền: <b>${money(o.total - o.paidAmount)}</b>`,
    `Nội dung: <code>${escapeHtml(o.code)}</code>`,
  ];
}

function customerLine(c: { fullName: string; companyName: string | null }): string {
  const company = c.companyName ? ` (${text(c.companyName)})` : '';
  return `Khách: <b>${text(c.fullName)}</b>${company}`;
}

export const telegramMessages = {
  orderPlaced(o: NotifiedOrder, bank: BankInfo | null, href: string) {
    const address = [o.address, o.ward, o.district, o.province].filter(Boolean).join(', ');
    return join([
      `🛒 <b>Đơn hàng mới ${escapeHtml(o.code)}</b>`,
      `${PURCHASE_TYPE_LABEL[o.purchaseType]} · ${vnTime(o.createdAt)}`,
      '',
      customerLine(o),
      `SĐT: ${escapeHtml(o.phone)}`,
      o.email && `Email: ${text(o.email)}`,
      `Giao đến: ${text(address, 400)}`,
      '',
      ...itemLines(o.items, (i) => ` = ${money(i.lineTotal)}`),
      '',
      `Tổng tiền: <b>${money(o.total)}</b>`,
      `Thanh toán: ${PAYMENT_METHOD_LABEL[o.paymentMethod]}`,
      ...transferLines(o, bank),
      o.note && `\nGhi chú: ${text(o.note, 500)}`,
      '',
      link(href, 'Mở đơn trong Admin'),
    ]);
  },
  rfqSubmitted(r: NotifiedRfq, href: string) {
    return join([
      `💬 <b>Yêu cầu mua sỉ ${escapeHtml(r.code)}</b>`,
      vnTime(r.createdAt),
      '',
      customerLine(r),
      `SĐT/Zalo: ${escapeHtml(r.phone)}`,
      '',
      ...itemLines(r.items, () => ''),
      r.note && `\nGhi chú: ${text(r.note, 500)}`,
      '',
      link(href, 'Mở yêu cầu trong Admin'),
    ]);
  },
  /** The customer's own claim: staff must still check the bank account before recording the payment. */
  transferReported(o: NotifiedOrder, reportedAt: Date, href: string) {
    return join([
      `💸 <b>Khách báo đã chuyển khoản – ${escapeHtml(o.code)}</b>`,
      `Lúc báo: ${vnTime(reportedAt)}`,
      `Khách: ${text(o.fullName)} – ${escapeHtml(o.phone)}`,
      `Số tiền cần nhận: <b>${money(o.total - o.paidAmount)}</b>`,
      `Nội dung chuyển khoản: <code>${escapeHtml(o.code)}</code>`,
      '',
      'Hãy kiểm tra tài khoản ngân hàng rồi ghi nhận thanh toán trong Admin.',
      link(href, 'Mở đơn trong Admin'),
    ]);
  },
  paymentRecorded(o: NotifiedOrder, p: NotifiedPayment, href: string) {
    const left = o.total - o.paidAmount;
    return join([
      `✅ <b>Đã nhận thanh toán – ${escapeHtml(o.code)}</b>`,
      `Số tiền: <b>${money(p.amount)}</b> (${PAYMENT_METHOD_LABEL[p.method]})`,
      p.reference && `Mã giao dịch: <code>${text(p.reference)}</code>`,
      `Ngày giờ: ${vnTime(p.paidAt)}`,
      `Khách: ${text(o.fullName)} – ${escapeHtml(o.phone)}`,
      left > 0n ? `Còn thiếu: <b>${money(left)}</b>` : 'Đơn đã thanh toán đủ.',
      link(href, 'Mở đơn trong Admin'),
    ]);
  },
};

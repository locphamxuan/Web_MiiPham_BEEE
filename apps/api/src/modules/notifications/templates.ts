import { formatVnd, ORDER_STATUS_LABEL, PAYMENT_METHOD_LABEL, OrderStatus, PaymentMethod } from '@b2b/shared';
import { escapeHtml, layout } from './mail.service.js';

interface Line {
  productName: string;
  variantName: string;
  sku: string;
  qty: number;
  unitPrice?: number;
  lineTotal?: bigint | number;
}

export interface BankInfo {
  bankBin: string;
  bankName: string;
  accountNo: string;
  accountName: string;
}

const money = (v: bigint | number) => formatVnd(Number(v));

const CELL = 'padding:6px;border-bottom:1px solid #eee;text-align:right';
const priceCells = (i: Line) => `<td style="${CELL}">${money(i.unitPrice ?? 0)}</td><td style="${CELL}">${money(i.lineTotal ?? 0)}</td>`;

/** Shipping details for shipped orders, the reason for cancelled ones. */
function statusExtra(o: { status: OrderStatus; carrier?: string | null; trackingCode?: string | null; cancelReason?: string | null }) {
  if (o.status === 'SHIPPED' && o.trackingCode) {
    return `<p>Đơn vị vận chuyển: ${escapeHtml(o.carrier ?? '')} – Mã vận đơn: <b>${escapeHtml(o.trackingCode)}</b></p>`;
  }
  if (o.status === 'CANCELLED' && o.cancelReason) return `<p>Lý do: ${escapeHtml(o.cancelReason)}</p>`;
  return '';
}

function itemsTable(items: Line[], withPrice: boolean) {
  const rows = items
    .map(
      (i) => `<tr><td style="padding:6px;border-bottom:1px solid #eee">${escapeHtml(i.productName)}<br><small>${escapeHtml(i.variantName)} – ${escapeHtml(i.sku)}</small></td>
<td style="padding:6px;border-bottom:1px solid #eee;text-align:right">${i.qty}</td>
${withPrice ? priceCells(i) : ''}</tr>`,
    )
    .join('');
  return `<table style="width:100%;border-collapse:collapse;font-size:14px"><tr style="background:#fce7f3">
<th style="padding:6px;text-align:left">Sản phẩm</th><th style="padding:6px;text-align:right">SL</th>
${withPrice ? '<th style="padding:6px;text-align:right">Đơn giá</th><th style="padding:6px;text-align:right">Thành tiền</th>' : ''}</tr>${rows}</table>`;
}

export function vietQrUrl(bank: BankInfo, amount: number, memo: string) {
  const q = new URLSearchParams({ amount: String(amount), addInfo: memo, accountName: bank.accountName });
  return `https://img.vietqr.io/image/${bank.bankBin}-${bank.accountNo}-compact2.png?${q}`;
}

export function paymentBlock(bank: BankInfo | null, amount: number, code: string) {
  if (!bank) return '';
  return `<h3>Thông tin chuyển khoản</h3>
<p>Ngân hàng: <b>${escapeHtml(bank.bankName)}</b><br>Số tài khoản: <b>${escapeHtml(bank.accountNo)}</b><br>Chủ tài khoản: <b>${escapeHtml(bank.accountName)}</b><br>
Số tiền: <b>${money(amount)}</b><br>Nội dung: <b>${escapeHtml(code)}</b></p>
<p><img src="${vietQrUrl(bank, amount, code)}" alt="VietQR" width="260"></p>`;
}

export const tpl = {
  orderPlaced(o: { code: string; fullName: string; subtotal: bigint; total: bigint; paymentMethod: PaymentMethod; items: Line[] }, bank: BankInfo | null, link: string) {
    return {
      subject: `Đã nhận đơn hàng ${o.code}`,
      html: layout(
        `Cảm ơn bạn đã đặt hàng!`,
        `<p>Xin chào ${escapeHtml(o.fullName)}, chúng tôi đã nhận đơn <b>${o.code}</b>.</p>${itemsTable(o.items, true)}
<p>Tạm tính: <b>${money(o.subtotal)}</b> (chưa gồm phí vận chuyển).<br>Hình thức thanh toán: ${PAYMENT_METHOD_LABEL[o.paymentMethod]}.</p>
${o.paymentMethod === 'BANK_TRANSFER' ? paymentBlock(bank, Number(o.total), o.code) : ''}
<p>Nhân viên sẽ liên hệ xác nhận đơn và phí vận chuyển. Theo dõi đơn tại: <a href="${link}">${link}</a></p>`,
      ),
    };
  },
  orderConfirmed(o: { code: string; fullName: string; subtotal: bigint; shippingFee: bigint; discount: bigint; total: bigint; paymentMethod: PaymentMethod }, bank: BankInfo | null, link: string) {
    return {
      subject: `Đơn hàng ${o.code} đã được xác nhận`,
      html: layout(
        'Đơn hàng đã được xác nhận',
        `<p>Xin chào ${escapeHtml(o.fullName)}, đơn <b>${o.code}</b> đã được xác nhận.</p>
<p>Tạm tính: ${money(o.subtotal)}<br>Phí vận chuyển: ${money(o.shippingFee)}<br>${o.discount > 0n ? `Giảm giá: -${money(o.discount)}<br>` : ''}<b>Tổng thanh toán: ${money(o.total)}</b></p>
${o.paymentMethod === 'BANK_TRANSFER' ? paymentBlock(bank, Number(o.total), o.code) : '<p>Bạn sẽ thanh toán khi nhận hàng (COD).</p>'}
<p>Theo dõi đơn: <a href="${link}">${link}</a></p>`,
      ),
    };
  },
  orderStatus(o: { code: string; fullName: string; status: OrderStatus; carrier?: string | null; trackingCode?: string | null; cancelReason?: string | null }, link: string) {
    const extra = statusExtra(o);
    return {
      subject: `Đơn hàng ${o.code}: ${ORDER_STATUS_LABEL[o.status]}`,
      html: layout(`Cập nhật đơn hàng ${o.code}`, `<p>Xin chào ${escapeHtml(o.fullName)}, đơn hàng của bạn đã chuyển sang trạng thái <b>${ORDER_STATUS_LABEL[o.status]}</b>.</p>${extra}<p><a href="${link}">Xem chi tiết đơn hàng</a></p>`),
    };
  },
  rfqReceived(r: { code: string; fullName: string; items: Line[] }, link: string) {
    return {
      subject: `Đã nhận yêu cầu báo giá ${r.code}`,
      html: layout('Đã nhận yêu cầu báo giá', `<p>Xin chào ${escapeHtml(r.fullName)}, chúng tôi đã nhận yêu cầu <b>${r.code}</b> và sẽ phản hồi sớm nhất.</p>${itemsTable(r.items, false)}<p>Theo dõi yêu cầu: <a href="${link}">${link}</a></p>`),
    };
  },
  quoteSent(q: { code: string; rfqCode: string; fullName: string; total: bigint; validUntil: Date; items: Line[] }, link: string) {
    return {
      subject: `Báo giá ${q.code} cho yêu cầu ${q.rfqCode}`,
      html: layout(
        'Báo giá của bạn đã sẵn sàng',
        `<p>Xin chào ${escapeHtml(q.fullName)}, đây là báo giá cho yêu cầu <b>${q.rfqCode}</b>.</p>${itemsTable(q.items, true)}
<p><b>Tổng: ${money(q.total)}</b><br>Hiệu lực đến: ${q.validUntil.toLocaleDateString('vi-VN')}</p>
<p><a href="${link}" style="background:#db2777;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none">Xem và xác nhận báo giá</a></p>`,
      ),
    };
  },
  staffNewOrder(kind: 'đơn hàng' | 'yêu cầu báo giá', code: string, name: string, phone: string, link: string) {
    return {
      subject: `[Mới] ${kind} ${code}`,
      html: layout(`Có ${kind} mới`, `<p><b>${code}</b> từ ${escapeHtml(name)} – ${escapeHtml(phone)}</p><p><a href="${link}">Mở trong Admin</a></p>`),
    };
  },
};

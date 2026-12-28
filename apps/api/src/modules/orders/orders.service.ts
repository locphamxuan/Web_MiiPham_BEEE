import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { canTransition, ORDER_TRANSITIONS, OrderStatus, PlaceOrderInput, PurchaseType } from '@b2b/shared';
import { PrismaService, Tx } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { CodeService } from '../audit/code.service.js';
import { InventoryService } from '../inventory/inventory.service.js';
import { MailService } from '../notifications/mail.service.js';
import { StaffNotifier } from '../notifications/staff-notifier.service.js';
import { tpl } from '../notifications/templates.js';
import { SettingsService } from '../settings/settings.service.js';
import { randomToken } from '../../common/utils/crypto.js';
import { env } from '../../config/env.js';
import { Prisma } from '../../generated/prisma/client.js';
import { LineResolverService } from './line-resolver.service.js';
import { CustomersService } from './customers.service.js';

export const ORDER_DETAIL_INCLUDE = {
  items: true,
  payments: { orderBy: { paidAt: 'asc' } },
  customer: { select: { id: true, fullName: true, email: true, phone: true, companyName: true } },
  rfq: { select: { id: true, code: true } },
  quote: { select: { id: true, code: true } },
} satisfies Prisma.OrderInclude;

export interface OrderLine {
  variantId: string;
  productName: string;
  variantName: string;
  sku: string;
  qty: number;
  unitPrice: number;
}

export interface ShippingContact {
  fullName: string;
  phone: string;
  email?: string | null;
  companyName?: string | null;
  taxCode?: string | null;
  address: string;
  ward?: string | null;
  district?: string | null;
  province: string;
}

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly codes: CodeService,
    private readonly inventory: InventoryService,
    private readonly lines: LineResolverService,
    private readonly customers: CustomersService,
    private readonly mail: MailService,
    private readonly staff: StaffNotifier,
    private readonly settings: SettingsService,
  ) {}

  orderLink(order: { code: string; accessToken: string }) {
    return `${env().WEB_URL}/don-hang/${order.code}?t=${order.accessToken}`;
  }

  /** Direct checkout from the storefront (guest or logged-in customer). */
  async placeOrder(input: PlaceOrderInput, customerId?: string) {
    const order = await this.prisma.$transaction(async (tx) => {
      const resolved = await this.lines.resolve(input.items, tx);
      this.lines.assertValid(resolved, 'ORDER');
      const custId = customerId ?? (await this.customers.upsertLead(tx, { ...input.contact, source: 'order' }));
      return this.createOrder(tx, {
        source: 'DIRECT',
        purchaseType: input.purchaseType,
        customerId: custId,
        contact: { ...input.contact, ...input.shipping },
        paymentMethod: input.paymentMethod,
        note: input.note,
        lines: resolved.map((l) => ({ variantId: l.variantId, productName: l.productName, variantName: l.variantName, sku: l.sku, qty: l.qty, unitPrice: l.unitPrice! })),
      });
    });
    void this.notifyPlaced(order);
    return { code: order.code, accessToken: order.accessToken, subtotal: order.subtotal, status: order.status };
  }

  /** Shared creation path (direct checkout, quote acceptance, admin conversion). Must run inside a transaction. */
  async createOrder(
    tx: Tx,
    p: {
      source: 'DIRECT' | 'RFQ' | 'ADMIN';
      purchaseType: PurchaseType;
      customerId?: string | null;
      rfqId?: string;
      quoteId?: string;
      contact: ShippingContact;
      paymentMethod: 'BANK_TRANSFER' | 'COD';
      note?: string | null;
      lines: OrderLine[];
      shippingFee?: bigint;
    },
  ) {
    const code = await this.codes.next(tx, 'ORD');
    const items = p.lines.map((l) => ({ ...l, lineTotal: BigInt(l.unitPrice) * BigInt(l.qty) }));
    const subtotal = items.reduce((s, i) => s + i.lineTotal, 0n);
    const shippingFee = p.shippingFee ?? 0n;
    const c = p.contact;
    const order = await tx.order.create({
      data: {
        code,
        source: p.source,
        purchaseType: p.purchaseType,
        customerId: p.customerId ?? null,
        rfqId: p.rfqId,
        quoteId: p.quoteId,
        paymentMethod: p.paymentMethod,
        fullName: c.fullName,
        phone: c.phone,
        email: c.email || null,
        companyName: c.companyName || null,
        taxCode: c.taxCode || null,
        address: c.address,
        ward: c.ward || null,
        district: c.district || null,
        province: c.province,
        note: p.note || null,
        subtotal,
        shippingFee,
        total: subtotal + shippingFee,
        accessToken: randomToken(24),
        items: { create: items }, // BR-08 snapshot of name/SKU/qty/unit price
      },
      include: ORDER_DETAIL_INCLUDE,
    });
    if (p.customerId) await tx.customer.update({ where: { id: p.customerId }, data: { type: 'CUSTOMER' } });
    await this.inventory.reserve(tx, items.map((i) => ({ variantId: i.variantId, qty: i.qty })), { type: 'Order', id: order.id });
    await this.audit.statusChange('Order', order.id, null, 'PENDING_CONFIRMATION', `Tạo đơn (${p.source})`, tx);
    return order;
  }

  async confirm(id: string, input: { shippingFee: number; discount: number; note?: string }) {
    const order = await this.prisma.$transaction(async (tx) => {
      const o = await this.lockOrder(tx, id);
      this.assertTransition(o.status, 'CONFIRMED');
      const shippingFee = BigInt(input.shippingFee);
      const discount = BigInt(input.discount);
      const total = o.subtotal + shippingFee - discount;
      if (total < 0n) throw new BadRequestException({ code: 'INVALID_DISCOUNT', message: 'Giảm giá lớn hơn giá trị đơn hàng' });
      const updated = await tx.order.update({
        where: { id },
        data: { status: 'CONFIRMED', confirmedAt: new Date(), shippingFee, discount, total, paymentStatus: this.paymentStatus(o.paidAmount, total) },
        include: ORDER_DETAIL_INCLUDE,
      });
      await this.audit.statusChange('Order', id, o.status, 'CONFIRMED', input.note, tx);
      return updated;
    });
    if (order.email) {
      const bank = await this.settings.bankAccount();
      this.mail.send({ to: order.email, ...tpl.orderConfirmed(order, bank, this.orderLink(order)) });
    }
    return order;
  }

  async changeStatus(id: string, to: OrderStatus, input: { note?: string; carrier?: string; trackingCode?: string; cancelReason?: string }) {
    if (to === 'CONFIRMED') throw new BadRequestException({ code: 'USE_CONFIRM', message: 'Dùng chức năng xác nhận đơn để nhập phí vận chuyển' });
    const order = await this.prisma.$transaction(async (tx) => {
      const o = await this.lockOrder(tx, id);
      this.assertTransition(o.status, to);
      const lines = o.items.map((i) => ({ variantId: i.variantId, qty: i.qty }));
      const ref = { type: 'Order', id };
      const data: Prisma.OrderUpdateInput = { status: to };
      if (to === 'SHIPPED') {
        await this.inventory.ship(tx, lines, ref);
        Object.assign(data, { shippedAt: new Date(), carrier: input.carrier ?? o.carrier, trackingCode: input.trackingCode ?? o.trackingCode });
      } else if (to === 'COMPLETED') {
        data.completedAt = new Date();
      } else if (to === 'CANCELLED') {
        if (!input.cancelReason) throw new BadRequestException({ code: 'CANCEL_REASON_REQUIRED', message: 'Vui lòng nhập lý do huỷ' });
        await this.inventory.release(tx, lines, ref);
        Object.assign(data, { cancelledAt: new Date(), cancelReason: input.cancelReason });
      }
      const updated = await tx.order.update({ where: { id }, data, include: ORDER_DETAIL_INCLUDE });
      await this.audit.statusChange('Order', id, o.status, to, input.note ?? input.cancelReason, tx);
      return updated;
    });
    if (order.email && ['SHIPPED', 'COMPLETED', 'CANCELLED'].includes(to)) {
      this.mail.send({ to: order.email, ...tpl.orderStatus(order, this.orderLink(order)) });
    }
    return order;
  }

  /** Manual payment record (bank transfer received / COD collected). */
  async addPayment(id: string, input: { amount: number; method: 'BANK_TRANSFER' | 'COD'; reference?: string; note?: string; paidAt?: Date }, staffId: string) {
    const { order, payment } = await this.prisma.$transaction(async (tx) => {
      const o = await this.lockOrder(tx, id);
      if (o.status === 'CANCELLED') throw new ConflictException({ code: 'ORDER_CANCELLED', message: 'Đơn hàng đã huỷ' });
      const amount = BigInt(input.amount);
      const paidAmount = o.paidAmount + amount;
      const payment = await tx.payment.create({
        data: { orderId: id, amount, method: input.method, reference: input.reference, note: input.note, paidAt: input.paidAt ?? new Date(), recordedById: staffId },
      });
      const paymentStatus = this.paymentStatus(paidAmount, o.total);
      // Money is still due: let the customer report the next transfer.
      const reopenReport = paymentStatus === 'PAID' ? {} : { transferReportedAt: null };
      await tx.order.update({ where: { id }, data: { paidAmount, paymentStatus, ...reopenReport } });
      await this.audit.log(
        { action: 'order.payment', entityType: 'Order', entityId: id, before: { paidAmount: o.paidAmount, paymentStatus: o.paymentStatus }, after: { paidAmount, paymentStatus, paymentId: payment.id } },
        tx,
      );
      return { order: await tx.order.findUniqueOrThrow({ where: { id }, include: ORDER_DETAIL_INCLUDE }), payment };
    });
    void this.staff.paymentRecorded(order, payment);
    return order;
  }

  /** The customer says the transfer was made. Reported once per amount due; staff still verify and record the payment. */
  async reportTransfer(id: string) {
    const now = new Date();
    const { count } = await this.prisma.order.updateMany({
      where: { id, transferReportedAt: null, paymentMethod: 'BANK_TRANSFER', paymentStatus: { not: 'PAID' }, status: { not: 'CANCELLED' } },
      data: { transferReportedAt: now },
    });
    const order = await this.prisma.order.findUniqueOrThrow({ where: { id }, include: ORDER_DETAIL_INCLUDE });
    if (count) {
      await this.audit.log({ action: 'order.transfer_reported', entityType: 'Order', entityId: id, after: { transferReportedAt: now } });
      void this.staff.transferReported(order, now);
    }
    return order;
  }

  removePayment(orderId: string, paymentId: string) {
    return this.prisma.$transaction(async (tx) => {
      const o = await this.lockOrder(tx, orderId);
      const p = await tx.payment.findFirst({ where: { id: paymentId, orderId } });
      if (!p) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Không tìm thấy khoản thanh toán' });
      await tx.payment.delete({ where: { id: paymentId } });
      const paidAmount = o.paidAmount - p.amount;
      await tx.order.update({ where: { id: orderId }, data: { paidAmount, paymentStatus: this.paymentStatus(paidAmount, o.total) } });
      await this.audit.log({ action: 'order.payment_removed', entityType: 'Order', entityId: orderId, before: { payment: p }, after: { paidAmount } }, tx);
      return tx.order.findUniqueOrThrow({ where: { id: orderId }, include: ORDER_DETAIL_INCLUDE });
    });
  }

  async updateInfo(id: string, input: Partial<ShippingContact> & { internalNote?: string | null; carrier?: string | null; trackingCode?: string | null }) {
    const before = await this.prisma.order.findUniqueOrThrow({ where: { id } });
    const order = await this.prisma.order.update({ where: { id }, data: input, include: ORDER_DETAIL_INCLUDE });
    await this.audit.log({ action: 'order.update', entityType: 'Order', entityId: id, before, after: input });
    return order;
  }

  paymentStatus(paid: bigint, total: bigint) {
    if (paid <= 0n) return 'UNPAID' as const;
    return paid >= total ? ('PAID' as const) : ('PARTIALLY_PAID' as const);
  }

  private assertTransition(from: OrderStatus, to: OrderStatus) {
    if (!canTransition(ORDER_TRANSITIONS, from, to)) {
      throw new BadRequestException({ code: 'INVALID_TRANSITION', message: `Không thể chuyển đơn từ ${from} sang ${to}` });
    }
  }

  /** Serializes concurrent changes to the same order. */
  private async lockOrder(tx: Tx, id: string) {
    await tx.$queryRaw`SELECT id FROM "Order" WHERE id = ${id} FOR UPDATE`;
    const o = await tx.order.findUnique({ where: { id }, include: { items: true } });
    if (!o) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Không tìm thấy đơn hàng' });
    return o;
  }

  /** Tells the customer (email) and the shop (email + Telegram). Also used when a quote is accepted. */
  async notifyPlaced(order: Prisma.OrderGetPayload<{ include: typeof ORDER_DETAIL_INCLUDE }>) {
    void this.staff.orderPlaced(order);
    if (order.email) this.mail.send({ to: order.email, ...tpl.orderPlaced(order, await this.settings.bankAccount(), this.orderLink(order)) });
  }
}

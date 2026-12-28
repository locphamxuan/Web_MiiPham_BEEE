import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { canTransition, QUOTE_TRANSITIONS, resolveUnitPrice, RFQ_TRANSITIONS, RfqStatus, SubmitRfqInput } from '@b2b/shared';
import { PrismaService, Tx } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { CodeService } from '../audit/code.service.js';
import { MailService } from '../notifications/mail.service.js';
import { StaffNotifier } from '../notifications/staff-notifier.service.js';
import { tpl } from '../notifications/templates.js';
import { randomToken } from '../../common/utils/crypto.js';
import { env } from '../../config/env.js';
import { Prisma } from '../../generated/prisma/client.js';
import { LineResolverService } from './line-resolver.service.js';
import { CustomersService } from './customers.service.js';
import { OrdersService, ShippingContact } from './orders.service.js';

export const RFQ_DETAIL_INCLUDE = {
  items: true,
  quotes: { orderBy: { createdAt: 'desc' }, include: { items: true } },
  orders: { select: { id: true, code: true, status: true, total: true } },
  customer: { select: { id: true, fullName: true, email: true, phone: true, companyName: true } },
  assignedTo: { select: { id: true, fullName: true } },
} satisfies Prisma.RfqInclude;

export interface QuoteInput {
  validUntil: Date;
  shippingFee: number;
  note?: string;
  terms?: string;
  items: { variantId: string; qty: number; unitPrice: number }[];
}

@Injectable()
export class RfqService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly codes: CodeService,
    private readonly lines: LineResolverService,
    private readonly customers: CustomersService,
    private readonly orders: OrdersService,
    private readonly mail: MailService,
    private readonly staff: StaffNotifier,
  ) {}

  rfqLink(r: { code: string; accessToken: string }) {
    return `${env().WEB_URL}/yeu-cau-bao-gia/${r.code}?t=${r.accessToken}`;
  }

  quoteLink(q: { acceptToken: string }) {
    return `${env().WEB_URL}/bao-gia/${q.acceptToken}`;
  }

  async submit(input: SubmitRfqInput, customerId?: string) {
    const rfq = await this.prisma.$transaction(async (tx) => {
      const resolved = await this.lines.resolve(input.items, tx);
      this.lines.assertValid(resolved, 'RFQ');
      const custId = customerId ?? (await this.customers.upsertLead(tx, { ...input.contact, source: 'rfq' }));
      const c = input.contact;
      const created = await tx.rfq.create({
        data: {
          code: await this.codes.next(tx, 'RFQ'),
          customerId: custId,
          fullName: c.fullName,
          phone: c.phone,
          email: c.email || null,
          companyName: c.companyName || null,
          taxCode: c.taxCode || null,
          note: input.note || null,
          accessToken: randomToken(24),
          items: {
            create: resolved.map((l) => ({ variantId: l.variantId, productName: l.productName, variantName: l.variantName, sku: l.sku, qty: l.qty, note: l.note })),
          },
        },
        include: { items: true },
      });
      await this.audit.statusChange('Rfq', created.id, null, 'NEW', 'Khách gửi yêu cầu', tx); // BR-06
      return created;
    });
    if (rfq.email) this.mail.send({ to: rfq.email, ...tpl.rfqReceived(rfq, this.rfqLink(rfq)) });
    void this.staff.rfqSubmitted(rfq);
    return { code: rfq.code, accessToken: rfq.accessToken, status: rfq.status };
  }

  changeStatus(id: string, to: RfqStatus, note?: string) {
    if (!['REVIEWING', 'REJECTED', 'CLOSED'].includes(to)) {
      throw new BadRequestException({ code: 'INVALID_TRANSITION', message: 'Trạng thái này được cập nhật tự động' });
    }
    return this.prisma.$transaction(async (tx) => {
      const r = await tx.rfq.findUniqueOrThrow({ where: { id } });
      this.assertRfq(r.status, to);
      const updated = await tx.rfq.update({ where: { id }, data: { status: to }, include: RFQ_DETAIL_INCLUDE });
      if (to !== 'REVIEWING') await tx.quote.updateMany({ where: { rfqId: id, status: { in: ['DRAFT', 'SENT'] } }, data: { status: 'EXPIRED' } });
      await this.audit.statusChange('Rfq', id, r.status, to, note, tx);
      return updated;
    });
  }

  /** Suggested quote lines from current list prices – admin can override any unit price. */
  async suggestQuote(id: string) {
    const r = await this.prisma.rfq.findUniqueOrThrow({ where: { id }, include: { items: { include: { variant: { include: { priceTiers: true } } } } } });
    return r.items.map((i) => ({
      variantId: i.variantId,
      productName: i.productName,
      variantName: i.variantName,
      sku: i.sku,
      qty: i.qty,
      listUnitPrice: resolveUnitPrice({ basePrice: i.variant.basePrice, tiers: i.variant.priceTiers }, i.qty),
    }));
  }

  createQuote(rfqId: string, input: QuoteInput, staffId: string) {
    return this.prisma.$transaction(async (tx) => {
      const r = await tx.rfq.findUniqueOrThrow({ where: { id: rfqId } });
      if (!['NEW', 'REVIEWING', 'QUOTED'].includes(r.status)) {
        throw new ConflictException({ code: 'RFQ_CLOSED', message: 'Yêu cầu đã đóng, không thể lập báo giá' });
      }
      if (input.validUntil <= new Date()) throw new BadRequestException({ code: 'INVALID_VALIDITY', message: 'Ngày hiệu lực phải ở tương lai' });
      const variants = await tx.productVariant.findMany({ where: { id: { in: input.items.map((i) => i.variantId) } }, include: { product: { select: { name: true } } } });
      const byId = new Map(variants.map((v) => [v.id, v]));
      const items = input.items.map((i) => {
        const v = byId.get(i.variantId);
        if (!v) throw new BadRequestException({ code: 'VARIANT_NOT_FOUND', message: 'Sản phẩm trong báo giá không tồn tại' });
        return { variantId: v.id, productName: v.product.name, variantName: v.name, sku: v.sku, qty: i.qty, unitPrice: i.unitPrice, lineTotal: BigInt(i.unitPrice) * BigInt(i.qty) };
      });
      const subtotal = items.reduce((s, i) => s + i.lineTotal, 0n);
      const shippingFee = BigInt(input.shippingFee);
      const quote = await tx.quote.create({
        data: {
          code: await this.codes.next(tx, 'QUO'),
          rfqId,
          validUntil: input.validUntil,
          subtotal,
          shippingFee,
          total: subtotal + shippingFee,
          note: input.note,
          terms: input.terms,
          acceptToken: randomToken(24),
          createdById: staffId,
          items: { create: items },
        },
        include: { items: true },
      });
      if (r.status === 'NEW') {
        await tx.rfq.update({ where: { id: rfqId }, data: { status: 'REVIEWING' } });
        await this.audit.statusChange('Rfq', rfqId, 'NEW', 'REVIEWING', 'Lập báo giá', tx);
      }
      await this.audit.log({ action: 'quote.create', entityType: 'Quote', entityId: quote.id, after: quote }, tx);
      return quote;
    });
  }

  async sendQuote(quoteId: string) {
    const { quote, rfq } = await this.prisma.$transaction(async (tx) => {
      const q = await tx.quote.findUniqueOrThrow({ where: { id: quoteId }, include: { items: true, rfq: true } });
      this.assertQuote(q.status, 'SENT');
      // Only one live quote per RFQ: older sent quotes expire.
      await tx.quote.updateMany({ where: { rfqId: q.rfqId, status: 'SENT', id: { not: q.id } }, data: { status: 'EXPIRED' } });
      const updated = await tx.quote.update({ where: { id: quoteId }, data: { status: 'SENT', sentAt: new Date() }, include: { items: true } });
      if (q.rfq.status !== 'QUOTED') {
        this.assertRfq(q.rfq.status, 'QUOTED');
        await tx.rfq.update({ where: { id: q.rfqId }, data: { status: 'QUOTED' } });
        await this.audit.statusChange('Rfq', q.rfqId, q.rfq.status, 'QUOTED', `Gửi báo giá ${q.code}`, tx);
      }
      await this.audit.statusChange('Quote', q.id, q.status, 'SENT', undefined, tx);
      return { quote: updated, rfq: q.rfq };
    });
    if (rfq.email) {
      this.mail.send({ to: rfq.email, ...tpl.quoteSent({ ...quote, rfqCode: rfq.code, fullName: rfq.fullName }, this.quoteLink(quote)) });
    }
    return { ...quote, link: this.quoteLink(quote) };
  }

  /** Public view of a quote by its secret token. */
  async publicQuote(token: string) {
    const q = await this.prisma.quote.findUnique({
      where: { acceptToken: token },
      include: { items: true, rfq: { select: { code: true, fullName: true, phone: true, email: true, companyName: true, taxCode: true } }, orders: { select: { code: true, accessToken: true } } },
    });
    if (!q || q.status === 'DRAFT') throw new NotFoundException({ code: 'NOT_FOUND', message: 'Không tìm thấy báo giá' });
    const expired = q.status === 'SENT' && q.validUntil < new Date();
    return {
      code: q.code,
      status: expired ? 'EXPIRED' : q.status,
      validUntil: q.validUntil,
      subtotal: q.subtotal,
      shippingFee: q.shippingFee,
      total: q.total,
      note: q.note,
      terms: q.terms,
      rfq: q.rfq,
      items: q.items.map((i) => ({ productName: i.productName, variantName: i.variantName, sku: i.sku, qty: i.qty, unitPrice: i.unitPrice, lineTotal: i.lineTotal })),
      order: q.orders[0] ?? null,
    };
  }

  /** Customer accepts → quote ACCEPTED, RFQ CUSTOMER_CONFIRMED → CONVERTED_TO_ORDER with a new order. */
  async acceptQuote(token: string, shipping: ShippingContact, paymentMethod: 'BANK_TRANSFER' | 'COD', note?: string) {
    const order = await this.prisma.$transaction(async (tx) => {
      const q = await this.lockQuoteByToken(tx, token);
      if (q.status !== 'SENT') throw new ConflictException({ code: 'QUOTE_NOT_OPEN', message: 'Báo giá không còn hiệu lực' });
      if (q.validUntil < new Date()) {
        await tx.quote.update({ where: { id: q.id }, data: { status: 'EXPIRED' } });
        throw new ConflictException({ code: 'QUOTE_EXPIRED', message: 'Báo giá đã hết hạn, vui lòng liên hệ để được báo giá lại' });
      }
      await tx.quote.update({ where: { id: q.id }, data: { status: 'ACCEPTED', respondedAt: new Date() } });
      await this.audit.statusChange('Quote', q.id, 'SENT', 'ACCEPTED', 'Khách chấp nhận', tx);
      await tx.rfq.update({ where: { id: q.rfqId }, data: { status: 'CUSTOMER_CONFIRMED' } });
      await this.audit.statusChange('Rfq', q.rfqId, q.rfq.status, 'CUSTOMER_CONFIRMED', `Khách chấp nhận ${q.code}`, tx);
      return this.convertInTx(tx, q.rfqId, q.id, shipping, paymentMethod, note);
    });
    void this.orders.notifyPlaced(order);
    return { code: order.code, accessToken: order.accessToken };
  }

  async rejectQuote(token: string, reason?: string) {
    await this.prisma.$transaction(async (tx) => {
      const q = await this.lockQuoteByToken(tx, token);
      if (q.status !== 'SENT') throw new ConflictException({ code: 'QUOTE_NOT_OPEN', message: 'Báo giá không còn hiệu lực' });
      await tx.quote.update({ where: { id: q.id }, data: { status: 'REJECTED', respondedAt: new Date() } });
      await this.audit.statusChange('Quote', q.id, 'SENT', 'REJECTED', reason || 'Khách từ chối', tx);
    });
    return { ok: true };
  }

  /** Admin conversion (customer confirmed by phone/Zalo). Marks the quote accepted on the customer's behalf. */
  convertByAdmin(rfqId: string, quoteId: string, shipping: ShippingContact, paymentMethod: 'BANK_TRANSFER' | 'COD', note?: string) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Quote" WHERE id = ${quoteId} FOR UPDATE`;
      const q = await tx.quote.findUniqueOrThrow({ where: { id: quoteId }, include: { rfq: true } });
      if (q.rfqId !== rfqId) throw new BadRequestException({ code: 'QUOTE_MISMATCH', message: 'Báo giá không thuộc yêu cầu này' });
      if (!['SENT', 'ACCEPTED'].includes(q.status)) throw new ConflictException({ code: 'QUOTE_NOT_OPEN', message: 'Chỉ chuyển đơn từ báo giá đã gửi' });
      if (q.status === 'SENT') {
        await tx.quote.update({ where: { id: q.id }, data: { status: 'ACCEPTED', respondedAt: new Date() } });
        await this.audit.statusChange('Quote', q.id, 'SENT', 'ACCEPTED', 'Admin xác nhận thay khách', tx);
      }
      if (q.rfq.status === 'QUOTED') {
        await tx.rfq.update({ where: { id: rfqId }, data: { status: 'CUSTOMER_CONFIRMED' } });
        await this.audit.statusChange('Rfq', rfqId, 'QUOTED', 'CUSTOMER_CONFIRMED', 'Admin xác nhận thay khách', tx);
      }
      return this.convertInTx(tx, rfqId, q.id, shipping, paymentMethod, note);
    });
  }

  private async convertInTx(tx: Tx, rfqId: string, quoteId: string, shipping: ShippingContact, paymentMethod: 'BANK_TRANSFER' | 'COD', note?: string) {
    const rfq = await tx.rfq.findUniqueOrThrow({ where: { id: rfqId } });
    this.assertRfq(rfq.status, 'CONVERTED_TO_ORDER');
    const quote = await tx.quote.findUniqueOrThrow({ where: { id: quoteId }, include: { items: true } });
    const order = await this.orders.createOrder(tx, {
      source: 'RFQ',
      purchaseType: 'WHOLESALE',
      customerId: rfq.customerId,
      rfqId,
      quoteId,
      contact: { ...shipping, companyName: shipping.companyName ?? rfq.companyName, taxCode: shipping.taxCode ?? rfq.taxCode, email: shipping.email ?? rfq.email },
      paymentMethod,
      note,
      shippingFee: quote.shippingFee,
      // BR-08: snapshot from the accepted quote (negotiated prices)
      lines: quote.items.map((i) => ({ variantId: i.variantId, productName: i.productName, variantName: i.variantName, sku: i.sku, qty: i.qty, unitPrice: i.unitPrice })),
    });
    await tx.rfq.update({ where: { id: rfqId }, data: { status: 'CONVERTED_TO_ORDER' } });
    await this.audit.statusChange('Rfq', rfqId, rfq.status, 'CONVERTED_TO_ORDER', `Tạo đơn ${order.code}`, tx);
    return order;
  }

  private async lockQuoteByToken(tx: Tx, token: string) {
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM "Quote" WHERE "acceptToken" = ${token} FOR UPDATE`;
    if (!rows[0]) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Không tìm thấy báo giá' });
    return tx.quote.findUniqueOrThrow({ where: { id: rows[0].id }, include: { rfq: true } });
  }

  private assertRfq(from: RfqStatus, to: RfqStatus) {
    if (!canTransition(RFQ_TRANSITIONS, from, to)) throw new BadRequestException({ code: 'INVALID_TRANSITION', message: `Không thể chuyển yêu cầu từ ${from} sang ${to}` });
  }

  private assertQuote(from: 'DRAFT' | 'SENT' | 'ACCEPTED' | 'REJECTED' | 'EXPIRED', to: 'SENT') {
    if (!canTransition(QUOTE_TRANSITIONS, from, to)) throw new BadRequestException({ code: 'INVALID_TRANSITION', message: 'Báo giá không thể gửi ở trạng thái hiện tại' });
  }
}

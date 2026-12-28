import { Controller, Get, HttpCode, HttpException, HttpStatus, NotFoundException, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { cartLineSchema, placeOrderSchema, PlaceOrderInput, shippingAddressSchema, contactSchema, submitRfqSchema, SubmitRfqInput, vnPhone } from '@b2b/shared';
import { CustomerAuthGuard, OptionalCustomerGuard } from '../../common/guards/customer-auth.guard.js';
import { CurrentCustomer, CustomerPrincipal } from '../../common/decorators/auth.decorators.js';
import { ApiZodBody, ZBody, ZQuery } from '../../common/pipes/zod.pipe.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { vietQrUrl } from '../notifications/templates.js';
import { LineResolverService } from './line-resolver.service.js';
import { OrdersService } from './orders.service.js';
import { RfqService } from './rfq.service.js';

const cartSchema = z.object({ items: z.array(cartLineSchema).max(200) });
const lookupSchema = z.object({ code: z.string().trim().toUpperCase().max(30), phone: vnPhone });
const acceptSchema = z.object({
  shipping: shippingAddressSchema,
  contact: contactSchema.pick({ fullName: true, phone: true, email: true }),
  paymentMethod: z.enum(['BANK_TRANSFER', 'COD']),
  note: z.string().trim().max(1000).optional(),
});

const MAX_LOOKUP_FAILURES = 5;
const LOOKUP_LOCK_MS = 15 * 60_000;

const safeEqual = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Customer-facing order projection: no internal notes, no staff data. */
function publicOrder(o: any) {
  return {
    code: o.code,
    status: o.status,
    paymentStatus: o.paymentStatus,
    paymentMethod: o.paymentMethod,
    source: o.source,
    purchaseType: o.purchaseType,
    fullName: o.fullName,
    phone: o.phone,
    email: o.email,
    companyName: o.companyName,
    taxCode: o.taxCode,
    address: o.address,
    ward: o.ward,
    district: o.district,
    province: o.province,
    note: o.note,
    subtotal: o.subtotal,
    shippingFee: o.shippingFee,
    discount: o.discount,
    total: o.total,
    paidAmount: o.paidAmount,
    transferReportedAt: o.transferReportedAt,
    carrier: o.carrier,
    trackingCode: o.trackingCode,
    cancelReason: o.cancelReason,
    createdAt: o.createdAt,
    confirmedAt: o.confirmedAt,
    shippedAt: o.shippedAt,
    completedAt: o.completedAt,
    cancelledAt: o.cancelledAt,
    items: o.items.map((i: any) => ({ productName: i.productName, variantName: i.variantName, sku: i.sku, qty: i.qty, unitPrice: i.unitPrice, lineTotal: i.lineTotal })),
  };
}

function publicRfq(r: any) {
  return {
    code: r.code,
    status: r.status,
    fullName: r.fullName,
    phone: r.phone,
    email: r.email,
    companyName: r.companyName,
    note: r.note,
    createdAt: r.createdAt,
    items: r.items.map((i: any) => ({ productName: i.productName, variantName: i.variantName, sku: i.sku, qty: i.qty, note: i.note })),
    quotes: (r.quotes ?? [])
      .filter((q: any) => q.status !== 'DRAFT')
      .map((q: any) => ({ code: q.code, status: q.status, total: q.total, validUntil: q.validUntil, token: q.status === 'SENT' ? q.acceptToken : undefined })),
    orders: (r.orders ?? []).map((o: any) => ({ code: o.code, status: o.status })),
  };
}

@ApiTags('store/orders')
@Controller('store')
export class StoreOrdersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly lines: LineResolverService,
    private readonly orders: OrdersService,
    private readonly rfqs: RfqService,
    private readonly settings: SettingsService,
  ) {}

  /** Live price/stock check for the cart page (cart itself lives in the browser). */
  @Post('cart/price')
  @HttpCode(200)
  @ApiZodBody(cartSchema)
  async priceCart(@ZBody(cartSchema) body: z.infer<typeof cartSchema>) {
    const items = body.items.length ? await this.lines.resolve(body.items) : [];
    const priced = items.filter((i) => i.lineTotal != null);
    return {
      items,
      subtotal: priced.reduce((s, i) => s + (i.lineTotal ?? 0), 0),
      canOrder: items.length > 0 && items.every((i) => i.problems.length === 0),
      canRequestQuote: items.length > 0 && items.every((i) => !i.problems.includes('NOT_AVAILABLE')),
    };
  }

  @Post('orders')
  @UseGuards(OptionalCustomerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiZodBody(placeOrderSchema)
  placeOrder(@ZBody(placeOrderSchema) body: PlaceOrderInput, @CurrentCustomer() customer?: CustomerPrincipal) {
    return this.orders.placeOrder(body, customer?.id);
  }

  @Post('rfqs')
  @UseGuards(OptionalCustomerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiZodBody(submitRfqSchema)
  submitRfq(@ZBody(submitRfqSchema) body: SubmitRfqInput, @CurrentCustomer() customer?: CustomerPrincipal) {
    return this.rfqs.submit(body, customer?.id);
  }

  /** Order page via secret link (sent by email) – works for guests (BR-07). */
  @Get('orders/:code')
  async orderByToken(@Param('code') code: string, @Query('t') token?: string) {
    return this.withPayment(await this.findByToken(code, token));
  }

  /** "I have transferred" button: alerts staff on Telegram, does not change the payment status. */
  @Post('orders/:code/transfer-report')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async reportTransfer(@Param('code') code: string, @Query('t') token?: string) {
    const o = await this.findByToken(code, token);
    return this.withPayment(await this.orders.reportTransfer(o.id));
  }

  /** Guest lookup by order code + phone used at checkout. */
  @Post('orders/lookup')
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async lookup(@ZBody(lookupSchema) body: z.infer<typeof lookupSchema>) {
    const o = await this.prisma.order.findUnique({ where: { code: body.code }, include: { items: true } });
    const notFound = new NotFoundException({ code: 'NOT_FOUND', message: 'Không tìm thấy đơn hàng với thông tin đã nhập' });
    if (!o) throw notFound;
    // Order codes are sequential, so the phone number is the only secret: cap guesses per order, not just per IP.
    if (o.lookupLockedUntil && o.lookupLockedUntil > new Date()) {
      throw new HttpException({ code: 'TOO_MANY_ATTEMPTS', message: 'Bạn đã nhập sai quá nhiều lần. Vui lòng thử lại sau 15 phút hoặc liên hệ cửa hàng.' }, HttpStatus.TOO_MANY_REQUESTS);
    }
    const normalize = (p: string) => p.replace(/^\+84/, '0');
    if (!safeEqual(normalize(o.phone), normalize(body.phone))) {
      const { lookupFailures } = await this.prisma.order.update({ where: { id: o.id }, data: { lookupFailures: { increment: 1 } }, select: { lookupFailures: true } });
      if (lookupFailures >= MAX_LOOKUP_FAILURES) {
        await this.prisma.order.update({ where: { id: o.id }, data: { lookupFailures: 0, lookupLockedUntil: new Date(Date.now() + LOOKUP_LOCK_MS) } });
      }
      throw notFound;
    }
    if (o.lookupFailures > 0) await this.prisma.order.update({ where: { id: o.id }, data: { lookupFailures: 0, lookupLockedUntil: null } });
    return { ...(await this.withPayment(o)), accessToken: o.accessToken };
  }

  @Get('rfqs/:code')
  async rfqByToken(@Param('code') code: string, @Query('t') token?: string) {
    const r = await this.prisma.rfq.findUnique({ where: { code }, include: { items: true, quotes: true, orders: true } });
    if (!r || !token || !safeEqual(r.accessToken, token)) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Không tìm thấy yêu cầu' });
    return publicRfq(r);
  }

  @Get('quotes/:token')
  quote(@Param('token') token: string) {
    return this.rfqs.publicQuote(token);
  }

  @Post('quotes/:token/accept')
  @HttpCode(200)
  @ApiZodBody(acceptSchema)
  accept(@Param('token') token: string, @ZBody(acceptSchema) body: z.infer<typeof acceptSchema>) {
    return this.rfqs.acceptQuote(token, { ...body.contact, ...body.shipping }, body.paymentMethod, body.note);
  }

  @Post('quotes/:token/reject')
  @HttpCode(200)
  reject(@Param('token') token: string, @ZBody(z.object({ reason: z.string().trim().max(500).optional() })) body: { reason?: string }) {
    return this.rfqs.rejectQuote(token, body.reason);
  }

  // ───── Logged-in history (CUS-09) ─────
  @Get('me/orders')
  @UseGuards(CustomerAuthGuard)
  async myOrders(@CurrentCustomer() c: CustomerPrincipal, @ZQuery(z.object({ page: z.coerce.number().int().min(1).default(1) })) q: { page: number }) {
    const where = { customerId: c.id };
    const [items, total] = await Promise.all([
      this.prisma.order.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (q.page - 1) * 20, take: 20, include: { items: true } }),
      this.prisma.order.count({ where }),
    ]);
    return { items: items.map((o) => ({ ...publicOrder(o), accessToken: o.accessToken })), total, page: q.page, pageSize: 20 };
  }

  @Get('me/rfqs')
  @UseGuards(CustomerAuthGuard)
  async myRfqs(@CurrentCustomer() c: CustomerPrincipal) {
    const items = await this.prisma.rfq.findMany({ where: { customerId: c.id }, orderBy: { createdAt: 'desc' }, take: 50, include: { items: true, quotes: true, orders: true } });
    return items.map((r) => ({ ...publicRfq(r), accessToken: r.accessToken }));
  }

  private async findByToken(code: string, token?: string) {
    const o = await this.prisma.order.findUnique({ where: { code }, include: { items: true } });
    if (!o || !token || !safeEqual(o.accessToken, token)) throw new NotFoundException({ code: 'NOT_FOUND', message: 'Không tìm thấy đơn hàng' });
    return o;
  }

  /** Bank details are available right after checkout; the shipping fee is added to the amount due once staff confirm it. */
  private async withPayment(o: any) {
    const base = publicOrder(o);
    if (o.paymentMethod !== 'BANK_TRANSFER' || o.paymentStatus === 'PAID' || o.status === 'CANCELLED') {
      return { ...base, payment: null };
    }
    const bank = await this.settings.bankAccount();
    const due = Number(o.total - o.paidAmount);
    return { ...base, payment: bank ? { ...bank, amount: due, memo: o.code, qrUrl: vietQrUrl(bank, due, o.code) } : null };
  }
}

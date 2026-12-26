import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { canTransition, GOODS_RECEIPT_TRANSITIONS, type GoodsReceiptDecision, type GoodsReceiptInput, GoodsReceiptStatus, Permission } from '@b2b/shared';
import { StaffPrincipal } from '../../common/decorators/auth.decorators.js';
import { paginate, skipTake } from '../../common/utils/pagination.js';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService, Tx } from '../../prisma/prisma.service.js';
import { AuditService } from '../audit/audit.service.js';
import { CodeService } from '../audit/code.service.js';
import { InventoryService } from '../inventory/inventory.service.js';

const DAY = 86_400_000;
const EXPIRY_WARNING_DAYS = 180;
const SERIES_MONTHS = 6;
const ENTITY = 'GoodsReceipt';
const EDITABLE: GoodsReceiptStatus[] = [GoodsReceiptStatus.Draft, GoodsReceiptStatus.ChangesRequested];

const person = { select: { id: true, fullName: true } } as const;
const LIST_SELECT = {
  id: true, code: true, status: true, referenceNo: true, arrivalDate: true, totalQty: true, totalCost: true, submittedAt: true, reviewedAt: true, createdAt: true,
  supplier: { select: { id: true, name: true } },
  createdBy: person,
  _count: { select: { items: true, messages: { where: { body: { not: null } } } } },
} satisfies Prisma.GoodsReceiptSelect;
const DETAIL_INCLUDE = {
  supplier: { select: { id: true, name: true } },
  createdBy: person,
  reviewedBy: person,
  items: { orderBy: { sortOrder: 'asc' } },
  messages: { orderBy: { createdAt: 'asc' }, include: { author: person } },
} satisfies Prisma.GoodsReceiptInclude;

/** Calendar day in Vietnam as yyyy-mm-dd. */
const vnDay = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(d);
const toDate = (day: string | null | undefined) => (day ? new Date(`${day}T00:00:00Z`) : null);

const isReviewer = (me: StaffPrincipal) => me.permissions.includes(Permission.ReceiptApprove) && me.permissions.includes(Permission.CostView);

/** Reviewers see every receipt except other people's drafts; everyone else sees only their own. */
function visibleTo(me: StaffPrincipal): Prisma.GoodsReceiptWhereInput {
  const own = { createdById: me.id };
  return { deletedAt: null, AND: [isReviewer(me) ? { OR: [{ status: { not: GoodsReceiptStatus.Draft } }, own] } : own] };
}

function assertNotExpired(items: { sku: string; lotNumber: string; expiryDate: Date | null }[]) {
  const today = vnDay(new Date());
  const expired = items.filter((i) => i.expiryDate && i.expiryDate.toISOString().slice(0, 10) <= today);
  if (!expired.length) return;
  const lots = expired.map((i) => `${i.sku} (lô ${i.lotNumber})`).join(', ');
  throw new BadRequestException({ code: 'LOT_EXPIRED', message: `Lô đã hết hạn sử dụng: ${lots}` });
}

@Injectable()
export class GoodsReceiptsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly codes: CodeService,
    private readonly inventory: InventoryService,
  ) {}

  async list(q: { page: number; pageSize: number; q?: string; status?: GoodsReceiptStatus }, me: StaffPrincipal) {
    const contains = { contains: q.q, mode: 'insensitive' as const };
    const where: Prisma.GoodsReceiptWhereInput = {
      ...visibleTo(me),
      status: q.status,
      ...(q.q
        ? {
            OR: [
              { code: contains },
              { referenceNo: contains },
              { supplier: { name: contains } },
              { createdBy: { fullName: contains } },
              { items: { some: { OR: [{ sku: contains }, { lotNumber: contains }, { productName: contains }] } } },
            ],
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.goodsReceipt.findMany({ where, select: LIST_SELECT, orderBy: { createdAt: 'desc' }, ...skipTake(q.page, q.pageSize) }),
      this.prisma.goodsReceipt.count({ where }),
    ]);
    return paginate(items, total, q.page, q.pageSize);
  }

  async get(id: string, me: StaffPrincipal) {
    const receipt = await this.prisma.goodsReceipt.findFirst({ where: { id, ...visibleTo(me) }, include: DETAIL_INCLUDE });
    if (!receipt) throw new NotFoundException({ code: 'RECEIPT_NOT_FOUND', message: 'Không tìm thấy phiếu nhập hàng' });
    return receipt;
  }

  /** Figures for the importer dashboard and the reviewer badge, limited to the receipts the user may see. */
  async summary(me: StaffPrincipal) {
    const where = visibleTo(me);
    const now = new Date();
    const months = this.lastMonths(now);
    const approved = { ...where, status: GoodsReceiptStatus.Approved };
    const [byStatus, totals, recent, feedback, expiringLots] = await Promise.all([
      this.prisma.goodsReceipt.groupBy({ by: ['status'], where, _count: true }),
      this.prisma.goodsReceipt.aggregate({ where: approved, _sum: { totalQty: true, totalCost: true } }),
      this.prisma.goodsReceipt.findMany({
        where: { ...approved, reviewedAt: { gte: new Date(`${months[0]}-01T00:00:00+07:00`) } },
        select: { reviewedAt: true, totalQty: true, totalCost: true },
      }),
      this.prisma.goodsReceiptMessage.findMany({
        where: { receipt: where, authorId: { not: me.id }, body: { not: null } },
        orderBy: { createdAt: 'desc' },
        take: 6,
        select: { id: true, body: true, status: true, createdAt: true, author: person, receipt: { select: { id: true, code: true, status: true } } },
      }),
      this.prisma.goodsReceiptItem.findMany({
        where: { receipt: approved, expiryDate: { gte: toDate(vnDay(now))!, lte: new Date(now.getTime() + EXPIRY_WARNING_DAYS * DAY) } },
        orderBy: { expiryDate: 'asc' },
        take: 6,
        select: { id: true, productName: true, variantName: true, sku: true, lotNumber: true, expiryDate: true, qty: true, receiptId: true },
      }),
    ]);

    const series = new Map(months.map((month) => [month, { month, qty: 0, cost: 0 }]));
    for (const r of recent) {
      const point = series.get(vnDay(r.reviewedAt!).slice(0, 7));
      if (!point) continue;
      point.qty += r.totalQty;
      point.cost += Number(r.totalCost);
    }
    return {
      counts: Object.fromEntries(byStatus.map((s) => [s.status, s._count])),
      approvedQty: totals._sum.totalQty ?? 0,
      approvedCost: totals._sum.totalCost ?? 0n,
      series: [...series.values()],
      recentFeedback: feedback,
      expiringLots,
    };
  }

  variantOptions(q?: string) {
    const contains = { contains: q, mode: 'insensitive' as const };
    return this.prisma.productVariant.findMany({
      where: { deletedAt: null, isActive: true, product: { deletedAt: null }, ...(q ? { OR: [{ sku: contains }, { product: { name: contains } }] } : {}) },
      orderBy: { sku: 'asc' },
      take: 30,
      select: { id: true, sku: true, name: true, unit: true, product: { select: { name: true } } },
    });
  }

  supplierOptions() {
    return this.prisma.supplier.findMany({ where: { deletedAt: null, isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } });
  }

  async create(input: GoodsReceiptInput, me: StaffPrincipal) {
    return this.prisma.$transaction(async (tx) => {
      const { header, items } = await this.resolve(tx, input);
      const code = await this.codes.next(tx, 'IMP');
      const receipt = await tx.goodsReceipt.create({ data: { ...header, code, createdById: me.id, items: { create: items } }, include: DETAIL_INCLUDE });
      await this.audit.log({ action: 'goods_receipt.create', entityType: ENTITY, entityId: receipt.id, after: receipt }, tx);
      return receipt;
    });
  }

  async update(id: string, input: GoodsReceiptInput, me: StaffPrincipal) {
    const before = await this.getOwn(id, me);
    return this.prisma.$transaction(async (tx) => {
      const { header, items } = await this.resolve(tx, input);
      // The status guard makes a concurrent submit/decision win over a late edit.
      const { count } = await tx.goodsReceipt.updateMany({ where: { id, deletedAt: null, status: { in: EDITABLE } }, data: header });
      if (!count) throw this.wrongStatus();
      await tx.goodsReceiptItem.deleteMany({ where: { receiptId: id } });
      const after = await tx.goodsReceipt.update({ where: { id }, data: { items: { create: items } }, include: DETAIL_INCLUDE });
      await this.audit.log({ action: 'goods_receipt.update', entityType: ENTITY, entityId: id, before, after }, tx);
      return after;
    });
  }

  async remove(id: string, me: StaffPrincipal) {
    await this.getOwn(id, me);
    const { count } = await this.prisma.goodsReceipt.updateMany({ where: { id, deletedAt: null, status: GoodsReceiptStatus.Draft }, data: { deletedAt: new Date() } });
    if (!count) throw this.wrongStatus('Chỉ xoá được phiếu nháp');
    await this.audit.log({ action: 'goods_receipt.delete', entityType: ENTITY, entityId: id });
  }

  async submit(id: string, me: StaffPrincipal) {
    const receipt = await this.getOwn(id, me);
    await this.prisma.$transaction(async (tx) => {
      await this.transition(tx, receipt, GoodsReceiptStatus.Submitted, me, { submittedAt: new Date() });
      // Read the lines after the status is locked in, so an edit racing with the submit is checked too.
      assertNotExpired(await tx.goodsReceiptItem.findMany({ where: { receiptId: id } }));
    });
    return this.get(id, me);
  }

  /** Approving puts the goods into stock in the same transaction; other decisions only send feedback. */
  async decide(id: string, decision: GoodsReceiptDecision, me: StaffPrincipal) {
    const receipt = await this.get(id, me);
    await this.prisma.$transaction(async (tx) => {
      await this.transition(tx, receipt, decision.status, me, { reviewedAt: new Date(), reviewedById: me.id }, decision.note);
      if (decision.status !== GoodsReceiptStatus.Approved) return;
      const items = await tx.goodsReceiptItem.findMany({ where: { receiptId: id } });
      assertNotExpired(items);
      await this.inventory.receive(tx, items, { type: ENTITY, id }, `Nhập kho theo phiếu ${receipt.code}`);
    });
    return this.get(id, me);
  }

  async addMessage(id: string, body: string, me: StaffPrincipal) {
    await this.get(id, me);
    return this.prisma.goodsReceiptMessage.create({ data: { receiptId: id, authorId: me.id, body }, include: { author: person } });
  }

  /** Editing, submitting and deleting are reserved for the person who declared the goods. */
  private async getOwn(id: string, me: StaffPrincipal) {
    const receipt = await this.get(id, me);
    if (receipt.createdById !== me.id) throw new NotFoundException({ code: 'RECEIPT_NOT_FOUND', message: 'Không tìm thấy phiếu nhập hàng của bạn' });
    return receipt;
  }

  private wrongStatus(message = 'Phiếu nhập đã đổi trạng thái, vui lòng tải lại trang') {
    return new ConflictException({ code: 'INVALID_TRANSITION', message });
  }

  private async transition(
    tx: Tx,
    receipt: { id: string; status: GoodsReceiptStatus },
    to: GoodsReceiptStatus,
    me: StaffPrincipal,
    data: Prisma.GoodsReceiptUncheckedUpdateManyInput,
    note?: string,
  ) {
    if (!canTransition(GOODS_RECEIPT_TRANSITIONS, receipt.status, to)) throw this.wrongStatus();
    const { count } = await tx.goodsReceipt.updateMany({ where: { id: receipt.id, deletedAt: null, status: receipt.status }, data: { ...data, status: to } });
    if (!count) throw this.wrongStatus();
    await tx.goodsReceiptMessage.create({ data: { receiptId: receipt.id, authorId: me.id, status: to, body: note || null } });
    await this.audit.statusChange(ENTITY, receipt.id, receipt.status, to, note, tx);
  }

  /** Validates references, snapshots names/SKUs and computes totals on the server. */
  private async resolve(tx: Tx, input: GoodsReceiptInput) {
    if (input.supplierId && !(await tx.supplier.count({ where: { id: input.supplierId, deletedAt: null } }))) {
      throw new BadRequestException({ code: 'SUPPLIER_NOT_FOUND', message: 'Nhà cung cấp không tồn tại' });
    }
    const variants = await tx.productVariant.findMany({
      where: { id: { in: input.items.map((i) => i.variantId) }, deletedAt: null, product: { deletedAt: null } },
      select: { id: true, sku: true, name: true, product: { select: { name: true } } },
    });
    const byId = new Map(variants.map((v) => [v.id, v]));
    const items = input.items.map((i, sortOrder) => {
      const v = byId.get(i.variantId);
      if (!v) throw new BadRequestException({ code: 'VARIANT_NOT_FOUND', message: `Sản phẩm ở dòng ${sortOrder + 1} không tồn tại` });
      return {
        variantId: v.id,
        productName: v.product.name,
        variantName: v.name,
        sku: v.sku,
        lotNumber: i.lotNumber,
        manufactureDate: toDate(i.manufactureDate),
        expiryDate: toDate(i.expiryDate),
        qty: i.qty,
        unitCost: i.unitCost,
        lineTotal: BigInt(i.qty) * BigInt(i.unitCost),
        note: i.note || null,
        sortOrder,
      };
    });
    const header = {
      supplierId: input.supplierId || null,
      referenceNo: input.referenceNo || null,
      arrivalDate: toDate(input.arrivalDate)!,
      note: input.note || null,
      totalQty: items.reduce((sum, i) => sum + i.qty, 0),
      totalCost: items.reduce((sum, i) => sum + i.lineTotal, 0n),
    };
    return { header, items };
  }

  /** The last months including the current one, oldest first, as yyyy-mm. */
  private lastMonths(now: Date): string[] {
    const [year, month] = vnDay(now).split('-').map(Number) as [number, number];
    return Array.from({ length: SERIES_MONTHS }, (_, i) => new Date(Date.UTC(year, month - SERIES_MONTHS + i, 1)).toISOString().slice(0, 7));
  }
}

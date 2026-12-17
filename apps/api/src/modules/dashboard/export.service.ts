import { Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import { ORDER_STATUS_LABEL, PAYMENT_STATUS_LABEL, PRODUCT_STATUS_LABEL, RFQ_STATUS_LABEL } from '@b2b/shared';
import { PrismaService } from '../../prisma/prisma.service.js';
import { bigintReplacer } from '../../common/utils/bigint-json.js';

export type ExportKind = 'products' | 'orders' | 'rfqs' | 'customers';
type Row = Record<string, string | number | Date | null>;
interface Sheet {
  columns: { header: string; key: string; width?: number }[];
  rows: Row[];
}

const MAX_ROWS = 50_000;


function toCell(v: unknown): string {
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object') return JSON.stringify(v, bigintReplacer);
  return String(v as string | number | boolean | bigint);
}
@Injectable()
export class ExportService {
  constructor(private readonly prisma: PrismaService) {}

  async build(kind: ExportKind, f: { from?: Date; to?: Date; status?: string }, includeCost: boolean): Promise<Sheet> {
    const createdAt = f.from || f.to ? { gte: f.from, lte: f.to } : undefined;
    switch (kind) {
      case 'products': {
        const variants = await this.prisma.productVariant.findMany({
          where: { deletedAt: null, product: { deletedAt: null } },
          orderBy: { sku: 'asc' },
          take: MAX_ROWS,
          include: {
            product: { include: { category: true, brand: true } },
            priceTiers: { orderBy: { minQty: 'asc' } },
            supplyItems: includeCost ? { where: { isPreferred: true }, take: 1 } : false,
          },
        });
        return {
          columns: [
            { header: 'SKU', key: 'sku', width: 18 }, { header: 'Sản phẩm', key: 'product', width: 40 }, { header: 'Biến thể', key: 'variant', width: 20 },
            { header: 'Danh mục', key: 'category', width: 20 }, { header: 'Thương hiệu', key: 'brand', width: 20 }, { header: 'Trạng thái', key: 'status', width: 12 },
            { header: 'Giá cơ bản', key: 'price', width: 14 }, { header: 'MOQ', key: 'moq', width: 8 }, { header: 'Bậc giá', key: 'tiers', width: 30 },
            { header: 'Tồn thực tế', key: 'onHand', width: 12 }, { header: 'Đang giữ', key: 'reserved', width: 10 },
            ...(includeCost ? [{ header: 'Giá nhập (NCC ưu tiên)', key: 'cost', width: 18 }] : []),
          ],
          rows: variants.map((v) => ({
            sku: v.sku, product: v.product.name, variant: v.name, category: v.product.category.name, brand: v.product.brand?.name ?? '',
            status: PRODUCT_STATUS_LABEL[v.product.status], price: v.basePrice, moq: v.moq,
            tiers: v.priceTiers.map((t) => `≥${t.minQty}: ${t.unitPrice}`).join('; '),
            onHand: v.stockOnHand, reserved: v.stockReserved,
            ...(includeCost ? { cost: (v as { supplyItems?: { costPrice: number }[] }).supplyItems?.[0]?.costPrice ?? null } : {}),
          })),
        };
      }
      case 'orders': {
        const orders = await this.prisma.order.findMany({
          where: { createdAt, status: f.status as never },
          orderBy: { createdAt: 'desc' },
          take: MAX_ROWS,
          include: { _count: { select: { items: true } } },
        });
        return {
          columns: [
            { header: 'Mã đơn', key: 'code', width: 18 }, { header: 'Ngày tạo', key: 'createdAt', width: 18 }, { header: 'Khách hàng', key: 'name', width: 24 },
            { header: 'Doanh nghiệp', key: 'company', width: 24 }, { header: 'SĐT', key: 'phone', width: 14 }, { header: 'Tỉnh/TP', key: 'province', width: 16 },
            { header: 'Trạng thái', key: 'status', width: 14 }, { header: 'Thanh toán', key: 'payment', width: 16 }, { header: 'Số dòng', key: 'lines', width: 8 },
            { header: 'Tạm tính', key: 'subtotal', width: 14 }, { header: 'Phí ship', key: 'shipping', width: 12 }, { header: 'Giảm giá', key: 'discount', width: 12 },
            { header: 'Tổng', key: 'total', width: 14 }, { header: 'Đã thu', key: 'paid', width: 14 },
          ],
          rows: orders.map((o) => ({
            code: o.code, createdAt: o.createdAt, name: o.fullName, company: o.companyName, phone: o.phone, province: o.province,
            status: ORDER_STATUS_LABEL[o.status], payment: PAYMENT_STATUS_LABEL[o.paymentStatus], lines: o._count.items,
            subtotal: Number(o.subtotal), shipping: Number(o.shippingFee), discount: Number(o.discount), total: Number(o.total), paid: Number(o.paidAmount),
          })),
        };
      }
      case 'rfqs': {
        const rfqs = await this.prisma.rfq.findMany({
          where: { createdAt, status: f.status as never },
          orderBy: { createdAt: 'desc' },
          take: MAX_ROWS,
          include: { items: true, assignedTo: { select: { fullName: true } } },
        });
        return {
          columns: [
            { header: 'Mã yêu cầu', key: 'code', width: 18 }, { header: 'Ngày tạo', key: 'createdAt', width: 18 }, { header: 'Khách hàng', key: 'name', width: 24 },
            { header: 'Doanh nghiệp', key: 'company', width: 24 }, { header: 'SĐT', key: 'phone', width: 14 }, { header: 'Email', key: 'email', width: 24 },
            { header: 'Trạng thái', key: 'status', width: 16 }, { header: 'Phụ trách', key: 'assignee', width: 18 }, { header: 'Sản phẩm', key: 'items', width: 50 },
          ],
          rows: rfqs.map((r) => ({
            code: r.code, createdAt: r.createdAt, name: r.fullName, company: r.companyName, phone: r.phone, email: r.email,
            status: RFQ_STATUS_LABEL[r.status], assignee: r.assignedTo?.fullName ?? '', items: r.items.map((i) => `${i.sku} x${i.qty}`).join('; '),
          })),
        };
      }
      case 'customers': {
        const customers = await this.prisma.customer.findMany({
          where: { deletedAt: null, createdAt },
          orderBy: { createdAt: 'desc' },
          take: MAX_ROWS,
          include: { _count: { select: { orders: true, rfqs: true } } },
        });
        return {
          columns: [
            { header: 'Họ tên', key: 'name', width: 24 }, { header: 'Doanh nghiệp', key: 'company', width: 24 }, { header: 'SĐT', key: 'phone', width: 14 },
            { header: 'Email', key: 'email', width: 26 }, { header: 'MST', key: 'tax', width: 14 }, { header: 'Tỉnh/TP', key: 'province', width: 16 },
            { header: 'Loại', key: 'type', width: 10 }, { header: 'Có tài khoản', key: 'account', width: 12 }, { header: 'Số đơn', key: 'orders', width: 8 },
            { header: 'Số RFQ', key: 'rfqs', width: 8 }, { header: 'Ngày tạo', key: 'createdAt', width: 18 },
          ],
          rows: customers.map((c) => ({
            name: c.fullName, company: c.companyName, phone: c.phone, email: c.email, tax: c.taxCode, province: c.province,
            type: c.type === 'CUSTOMER' ? 'Khách hàng' : 'Lead', account: c.passwordHash ? 'Có' : 'Không',
            orders: c._count.orders, rfqs: c._count.rfqs, createdAt: c.createdAt,
          })),
        };
      }
    }
  }

  async xlsx(sheet: Sheet, title: string): Promise<Buffer> {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet(title);
    ws.columns = sheet.columns;
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    sheet.rows.forEach((r) => ws.addRow(r));
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  csv(sheet: Sheet): Buffer {
    const esc = (v: unknown) => {
      if (v == null) return '';
      let s = toCell(v);
      // Neutralise spreadsheet formula injection
      if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
      return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
    };
    const lines = [sheet.columns.map((c) => esc(c.header)).join(','), ...sheet.rows.map((r) => sheet.columns.map((c) => esc(r[c.key])).join(','))];
    // BOM so Excel opens UTF-8 Vietnamese correctly
    return Buffer.from('\uFEFF' + lines.join('\r\n'), 'utf8');
  }
}

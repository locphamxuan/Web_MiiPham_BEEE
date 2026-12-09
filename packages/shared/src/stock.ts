import { StockStatus } from './status';

export interface StockInfo {
  stockOnHand: number;
  stockReserved: number;
  lowStockThreshold: number;
  allowBackorder: boolean;
}

export const availableStock = (v: Pick<StockInfo, 'stockOnHand' | 'stockReserved'>) => Math.max(0, v.stockOnHand - v.stockReserved);

/** Public stock status – exact quantities are never exposed to the storefront. */
export function stockStatus(v: StockInfo): StockStatus {
  const available = availableStock(v);
  if (available <= 0) return v.allowBackorder ? StockStatus.PreOrder : StockStatus.OutOfStock;
  if (available <= v.lowStockThreshold) return StockStatus.LowStock;
  return StockStatus.InStock;
}

export const STOCK_STATUS_LABEL: Record<StockStatus, string> = {
  IN_STOCK: 'Còn hàng',
  LOW_STOCK: 'Sắp hết hàng',
  OUT_OF_STOCK: 'Hết hàng',
  PRE_ORDER: 'Đặt trước',
};

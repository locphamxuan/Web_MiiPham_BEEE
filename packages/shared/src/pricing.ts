export interface PriceTierInput {
  minQty: number;
  unitPrice: number;
}

export interface PriceableVariant {
  basePrice: number | null;
  moq: number;
  tiers: PriceTierInput[];
}

/** Returns the unit price (VND, integer) for a quantity, or null when price is "contact us". */
export function resolveUnitPrice(variant: PriceableVariant, qty: number): number | null {
  if (variant.basePrice == null) return null;
  let price = variant.basePrice;
  const sorted = [...variant.tiers].sort((a, b) => a.minQty - b.minQty);
  for (const tier of sorted) {
    if (qty >= tier.minQty) price = tier.unitPrice;
  }
  return price;
}

export type TierValidationError = 'DUPLICATE_MIN_QTY' | 'NON_DECREASING_PRICE' | 'TIER_BELOW_MOQ' | 'INVALID_VALUE' | 'TIER_NOT_CHEAPER_THAN_BASE';

/** BR-04: tiers must not conflict – unique min qty, >= MOQ, strictly decreasing price. */
export function validatePriceTiers(variant: PriceableVariant): TierValidationError | null {
  const sorted = [...variant.tiers].sort((a, b) => a.minQty - b.minQty);
  let prev: PriceTierInput | undefined;
  for (const t of sorted) {
    const error = tierError(t, variant) ?? (prev ? orderError(prev, t) : null);
    if (error) return error;
    prev = t;
  }
  return null;
}

/** Checks one tier on its own against the variant. */
function tierError(t: PriceTierInput, variant: PriceableVariant): TierValidationError | null {
  if (!Number.isInteger(t.minQty) || t.minQty <= 0 || !Number.isInteger(t.unitPrice) || t.unitPrice < 0) return 'INVALID_VALUE';
  if (t.minQty < variant.moq) return 'TIER_BELOW_MOQ';
  if (variant.basePrice != null && t.unitPrice >= variant.basePrice) return 'TIER_NOT_CHEAPER_THAN_BASE';
  return null;
}

/** Checks a tier against the previous (smaller) one. */
function orderError(prev: PriceTierInput, t: PriceTierInput): TierValidationError | null {
  if (prev.minQty === t.minQty) return 'DUPLICATE_MIN_QTY';
  if (t.unitPrice >= prev.unitPrice) return 'NON_DECREASING_PRICE';
  return null;
}

export function lineTotal(unitPrice: number, qty: number): number {
  return unitPrice * qty;
}

export function formatVnd(amount: number): string {
  return new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND', maximumFractionDigits: 0 }).format(amount);
}

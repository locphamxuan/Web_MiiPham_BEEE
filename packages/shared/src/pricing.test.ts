import { describe, expect, it } from 'vitest';
import { resolveUnitPrice, validatePriceTiers } from './pricing';
import { slugify } from './slug';
import { canTransition, ORDER_TRANSITIONS } from './state-machine';

const v = { basePrice: 100_000, moq: 10, tiers: [{ minQty: 50, unitPrice: 90_000 }, { minQty: 100, unitPrice: 80_000 }] };

describe('resolveUnitPrice', () => {
  it('uses base price below first tier', () => expect(resolveUnitPrice(v, 10)).toBe(100_000));
  it('uses tier at boundary', () => expect(resolveUnitPrice(v, 50)).toBe(90_000));
  it('uses highest matching tier', () => expect(resolveUnitPrice(v, 500)).toBe(80_000));
  it('returns null for contact-price', () => expect(resolveUnitPrice({ ...v, basePrice: null }, 50)).toBeNull());
});

describe('validatePriceTiers', () => {
  it('accepts valid tiers', () => expect(validatePriceTiers(v)).toBeNull());
  it('rejects duplicate min qty', () =>
    expect(validatePriceTiers({ ...v, tiers: [{ minQty: 50, unitPrice: 90_000 }, { minQty: 50, unitPrice: 85_000 }] })).toBe('DUPLICATE_MIN_QTY'));
  it('rejects non-decreasing price', () =>
    expect(validatePriceTiers({ ...v, tiers: [{ minQty: 50, unitPrice: 80_000 }, { minQty: 100, unitPrice: 85_000 }] })).toBe('NON_DECREASING_PRICE'));
  it('rejects tier below MOQ', () => expect(validatePriceTiers({ ...v, tiers: [{ minQty: 5, unitPrice: 90_000 }] })).toBe('TIER_BELOW_MOQ'));
  it('rejects tier not cheaper than base', () =>
    expect(validatePriceTiers({ ...v, tiers: [{ minQty: 50, unitPrice: 100_000 }] })).toBe('TIER_NOT_CHEAPER_THAN_BASE'));
});

describe('slugify', () => {
  it('handles Vietnamese', () => expect(slugify('Sữa rửa mặt Đẹp Da 100ml')).toBe('sua-rua-mat-dep-da-100ml'));
});

describe('order state machine', () => {
  it('allows confirm from pending', () => expect(canTransition(ORDER_TRANSITIONS, 'PENDING_CONFIRMATION', 'CONFIRMED')).toBe(true));
  it('blocks completed -> cancelled', () => expect(canTransition(ORDER_TRANSITIONS, 'COMPLETED', 'CANCELLED')).toBe(false));
});

import { stockStatus } from './stock';
import { registerSchema } from './schemas';

describe('stockStatus', () => {
  const base = { stockOnHand: 100, stockReserved: 0, lowStockThreshold: 10, allowBackorder: false };
  it('in stock', () => expect(stockStatus(base)).toBe('IN_STOCK'));
  it('low stock counts reservations', () => expect(stockStatus({ ...base, stockReserved: 95 })).toBe('LOW_STOCK'));
  it('out of stock', () => expect(stockStatus({ ...base, stockOnHand: 0 })).toBe('OUT_OF_STOCK'));
  it('pre-order when backorder allowed', () => expect(stockStatus({ ...base, stockOnHand: 0, allowBackorder: true })).toBe('PRE_ORDER'));
});

describe('zod vietnamese locale', () => {
  it('uses vietnamese messages', () => {
    const r = registerSchema.safeParse({ email: 'a@b.co', password: '12345678', fullName: 'A', phone: '0912345678' });
    expect(r.success).toBe(false);
    expect(r.error!.issues[0]!.message).not.toMatch(/Too small/);
  });
});

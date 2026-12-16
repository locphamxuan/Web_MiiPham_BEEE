import { z } from 'zod';
import { toPatch } from '../../common/pipes/zod.pipe.js';

const optStr = (max: number) => z.string().trim().max(max).nullish();

export const categorySchema = z.object({
  name: z.string().trim().min(2).max(120),
  slug: z.string().trim().regex(/^[a-z0-9-]+$/).max(140).optional(),
  description: optStr(2000),
  imageUrl: optStr(1000),
  parentId: z.string().nullish(),
  sortOrder: z.number().int().default(0),
  isActive: z.boolean().default(true),
  isFeatured: z.boolean().default(false),
});

export const brandSchema = z.object({
  name: z.string().trim().min(1).max(120),
  slug: z.string().trim().regex(/^[a-z0-9-]+$/).max(140).optional(),
  logoUrl: optStr(1000),
  origin: optStr(100),
  description: optStr(2000),
  isActive: z.boolean().default(true),
});

export const priceTierSchema = z.object({ minQty: z.number().int().positive(), unitPrice: z.number().int().nonnegative() });

export const variantSchema = z.object({
  sku: z.string().trim().toUpperCase().regex(/^[A-Z0-9._-]+$/, 'SKU chỉ gồm chữ, số, dấu chấm, gạch').min(2).max(64),
  name: z.string().trim().min(1).max(120),
  barcode: optStr(64),
  basePrice: z.number().int().nonnegative().nullable(),
  moq: z.number().int().positive().default(1),
  unit: z.string().trim().max(30).default('cái'),
  weightGram: z.number().int().nonnegative().nullish(),
  lowStockThreshold: z.number().int().nonnegative().default(10),
  allowBackorder: z.boolean().default(false),
  isActive: z.boolean().default(true),
  sortOrder: z.number().int().default(0),
  priceTiers: z.array(priceTierSchema).max(20).default([]),
});
export type VariantInput = z.infer<typeof variantSchema>;

const productBase = z.object({
  name: z.string().trim().min(2).max(200),
  slug: z.string().trim().regex(/^[a-z0-9-]+$/).max(220).optional(),
  shortDescription: optStr(500),
  description: optStr(20000),
  categoryId: z.string().min(1),
  brandId: z.string().nullish(),
  origin: optStr(100),
  ingredients: optStr(5000),
  usage: optStr(5000),
  confirmedClaims: z.array(z.string().trim().min(1).max(300)).max(30).default([]),
  isFeatured: z.boolean().default(false),
  seoTitle: optStr(200),
  seoDescription: optStr(400),
  images: z.array(z.object({ url: z.string().url().max(1000), alt: optStr(200) })).max(20).default([]),
  attributes: z.array(z.object({ name: z.string().trim().min(1).max(80), value: z.string().trim().min(1).max(300) })).max(50).default([]),
});

export const createProductSchema = productBase.extend({ variants: z.array(variantSchema).min(1).max(50) });
export const updateProductSchema = toPatch(productBase);
export const productStatusSchema = z.object({ status: z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']) });

export const adminProductQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  q: z.string().trim().max(100).optional(),
  status: z.enum(['DRAFT', 'PUBLISHED', 'ARCHIVED']).optional(),
  categoryId: z.string().optional(),
  brandId: z.string().optional(),
});

import { z } from 'zod';
import { PaymentMethod } from './status';

// Vietnamese default error messages for every schema.
z.config(z.locales.vi());

export const vnPhone = z.string().trim().regex(/^(\+84|0)(3|5|7|8|9)\d{8}$/, 'Số điện thoại không hợp lệ');

export const contactSchema = z.object({
  fullName: z.string().trim().min(2, 'Vui lòng nhập họ tên').max(120),
  phone: vnPhone,
  email: z.string().trim().email('Email không hợp lệ').max(200).optional().or(z.literal('')),
  companyName: z.string().trim().max(200).optional(),
  taxCode: z.string().trim().max(20).optional(),
});

export const cartLineSchema = z.object({
  variantId: z.string().min(1),
  qty: z.number().int().positive().max(1_000_000),
});

export const shippingAddressSchema = z.object({
  address: z.string().trim().min(5, 'Vui lòng nhập địa chỉ').max(300),
  ward: z.string().trim().max(100).optional(),
  district: z.string().trim().max(100).optional(),
  province: z.string().trim().min(2, 'Vui lòng nhập tỉnh/thành').max(100),
});

export const placeOrderSchema = z.object({
  contact: contactSchema,
  shipping: shippingAddressSchema,
  paymentMethod: z.enum([PaymentMethod.BankTransfer, PaymentMethod.Cod]),
  note: z.string().trim().max(1000).optional(),
  items: z.array(cartLineSchema).min(1, 'Giỏ hàng trống').max(200),
});
export type PlaceOrderInput = z.infer<typeof placeOrderSchema>;

export const submitRfqSchema = z.object({
  contact: contactSchema,
  note: z.string().trim().max(2000).optional(),
  items: z.array(cartLineSchema.extend({ note: z.string().max(500).optional() })).min(1).max(200),
});
export type SubmitRfqInput = z.infer<typeof submitRfqSchema>;

export const registerSchema = z.object({
  email: z.string().trim().toLowerCase().email('Email không hợp lệ'),
  password: z.string().min(8, 'Mật khẩu tối thiểu 8 ký tự').max(128),
  fullName: z.string().trim().min(2).max(120),
  phone: vnPhone,
  companyName: z.string().trim().max(200).optional(),
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email(),
  password: z.string().min(1).max(128),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const paginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(24),
});

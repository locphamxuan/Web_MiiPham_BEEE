import { z } from 'zod';
import { AdCallToAction, AdObjective, GoodsReceiptStatus, PaymentMethod, PurchaseType } from './status';

// Vietnamese default error messages for every schema.
z.config(z.locales.vi());

export const vnPhone = z.string().trim().regex(/^(\+84|0)[35789]\d{8}$/, 'Số điện thoại không hợp lệ');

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
  purchaseType: z.enum([PurchaseType.Retail, PurchaseType.Wholesale]).default(PurchaseType.Retail),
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

/** Customer passwords: at least 8 characters with both letters and digits. */
export const passwordSchema = z
  .string()
  .min(8, 'Mật khẩu tối thiểu 8 ký tự')
  .max(128)
  .regex(/[A-Za-zÀ-ỹ]/, 'Mật khẩu phải có ít nhất một chữ cái')
  .regex(/\d/, 'Mật khẩu phải có ít nhất một chữ số');
/** Staff passwords protect business data: at least 10 characters with letters and digits. */
export const staffPasswordSchema = passwordSchema.min(10, 'Mật khẩu nhân viên tối thiểu 10 ký tự');

export const changePasswordSchema = z
  .object({ currentPassword: z.string().min(1).max(128), newPassword: passwordSchema })
  .refine((v) => v.currentPassword !== v.newPassword, { message: 'Mật khẩu mới phải khác mật khẩu hiện tại', path: ['newPassword'] });
export const staffChangePasswordSchema = z
  .object({ currentPassword: z.string().min(1).max(128), newPassword: staffPasswordSchema })
  .refine((v) => v.currentPassword !== v.newPassword, { message: 'Mật khẩu mới phải khác mật khẩu hiện tại', path: ['newPassword'] });
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
export type StaffChangePasswordInput = z.infer<typeof staffChangePasswordSchema>;

export const registerSchema = z.object({
  email: z.string().trim().toLowerCase().email('Email không hợp lệ'),
  password: passwordSchema,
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

// ───── Ads (Meta) ─────
const vndAmount = z.number().int().positive();

export const adAccountSchema = z.object({
  name: z.string().trim().min(1).max(200),
  /** Meta ad account id, digits only (without the `act_` prefix). */
  externalId: z.string().trim().regex(/^\d{5,25}$/, 'ID tài khoản quảng cáo chỉ gồm chữ số (bỏ tiền tố act_)'),
  /** Facebook Page the ads run as. */
  pageId: z.string().trim().regex(/^\d{5,25}$/, 'ID Fanpage chỉ gồm chữ số'),
  accessToken: z.string().trim().min(10).max(4000),
  /** Hard cap: total daily budget of all running campaigns on this account (VND). */
  dailyBudgetCap: vndAmount.max(1_000_000_000),
});
export const adAccountUpdateSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  dailyBudgetCap: vndAmount.max(1_000_000_000).optional(),
  isActive: z.boolean().optional(),
  accessToken: z.string().trim().min(10).max(4000).optional(),
});

export const adTargetingSchema = z.object({
  ageMin: z.number().int().min(18).max(65).default(22),
  ageMax: z.number().int().min(18).max(65).default(55),
  genders: z.enum(['ALL', 'MALE', 'FEMALE']).default('ALL'),
  /** Free-text interest hints for the reviewer; Meta Advantage+ audience does the actual matching. */
  interests: z.array(z.string().trim().min(1).max(80)).max(15).default([]),
});

const adCreativeFields = {
  name: z.string().trim().min(3).max(200),
  objective: z.enum([AdObjective.Awareness, AdObjective.Traffic, AdObjective.Engagement]),
  primaryText: z.string().trim().min(10).max(2000),
  headline: z.string().trim().min(3).max(80),
  description: z.string().trim().max(120).nullish(),
  callToAction: z.enum([AdCallToAction.ShopNow, AdCallToAction.LearnMore, AdCallToAction.ContactUs, AdCallToAction.GetQuote, AdCallToAction.OrderNow]),
  imageUrl: z.string().url().nullish(),
  link: z.string().url(),
  dailyBudget: vndAmount.max(1_000_000_000),
  startAt: z.coerce.date(),
  endAt: z.coerce.date(),
  targeting: adTargetingSchema,
};

const adDatesValid = (v: { startAt?: Date; endAt?: Date }) => !v.startAt || !v.endAt || v.endAt > v.startAt;
const AD_DATE_MSG = { message: 'Ngày kết thúc phải sau ngày bắt đầu', path: ['endAt'] };

export const adCampaignSchema = z
  .object({ adAccountId: z.string().min(1), productId: z.string().min(1).nullish(), ...adCreativeFields })
  .refine(adDatesValid, AD_DATE_MSG);

export const adCampaignUpdateSchema = z
  .object({
    name: adCreativeFields.name.optional(),
    objective: adCreativeFields.objective.optional(),
    primaryText: adCreativeFields.primaryText.optional(),
    headline: adCreativeFields.headline.optional(),
    description: adCreativeFields.description,
    callToAction: adCreativeFields.callToAction.optional(),
    imageUrl: adCreativeFields.imageUrl,
    link: adCreativeFields.link.optional(),
    dailyBudget: adCreativeFields.dailyBudget.optional(),
    startAt: adCreativeFields.startAt.optional(),
    endAt: adCreativeFields.endAt.optional(),
    targeting: adTargetingSchema.optional(),
  })
  .refine(adDatesValid, AD_DATE_MSG);

export const adGenerateSchema = z.object({
  adAccountId: z.string().min(1),
  productId: z.string().min(1),
  objective: adCreativeFields.objective.default(AdObjective.Traffic),
  /** Budget the owner has in mind; the AI may suggest less, never more. */
  dailyBudget: vndAmount.max(1_000_000_000),
  durationDays: z.number().int().min(1).max(90).default(7),
  instructions: z.string().trim().max(1000).optional(),
});

// ───── Goods receipts (import batches) ─────
/** Calendar day as yyyy-mm-dd (no time zone). */
const isoDay = z.iso.date('Ngày không hợp lệ');

export const goodsReceiptItemSchema = z
  .object({
    variantId: z.string().min(1, 'Chọn sản phẩm'),
    lotNumber: z.string().trim().min(1, 'Nhập số lô').max(60),
    manufactureDate: isoDay.nullish(),
    expiryDate: isoDay.nullish(),
    qty: z.number({ error: 'Nhập số lượng' }).int('Số lượng phải là số nguyên').positive('Số lượng phải lớn hơn 0').max(1_000_000),
    /** Purchase price per unit (VND). Internal data, never exposed by store APIs. */
    unitCost: z.number({ error: 'Nhập giá nhập' }).int('Giá nhập phải là số nguyên').nonnegative('Giá nhập không được âm').max(1_000_000_000),
    note: z.string().trim().max(300).nullish(),
  })
  .refine((v) => !v.manufactureDate || !v.expiryDate || v.expiryDate > v.manufactureDate, { message: 'Hạn dùng phải sau ngày sản xuất', path: ['expiryDate'] });

export const goodsReceiptSchema = z
  .object({
    supplierId: z.string().min(1).nullish(),
    referenceNo: z.string().trim().max(60).nullish(),
    arrivalDate: isoDay,
    note: z.string().trim().max(2000).nullish(),
    items: z.array(goodsReceiptItemSchema).min(1, 'Thêm ít nhất một lô sản phẩm').max(100),
  })
  .superRefine((v, ctx) => {
    const seen = new Set<string>();
    v.items.forEach((item, i) => {
      const key = `${item.variantId}|${item.lotNumber.toUpperCase()}`;
      if (seen.has(key)) ctx.addIssue({ code: 'custom', message: 'Số lô bị trùng cho cùng một sản phẩm', path: ['items', i, 'lotNumber'] });
      seen.add(key);
    });
  });
export type GoodsReceiptInput = z.infer<typeof goodsReceiptSchema>;

const feedbackText = z.string().trim().max(2000);
export const goodsReceiptDecisionSchema = z
  .object({
    status: z.enum([GoodsReceiptStatus.Approved, GoodsReceiptStatus.ChangesRequested, GoodsReceiptStatus.Rejected]),
    note: feedbackText.optional(),
  })
  .refine((v) => v.status === GoodsReceiptStatus.Approved || (v.note?.length ?? 0) >= 3, { message: 'Vui lòng ghi phản hồi (tối thiểu 3 ký tự)', path: ['note'] });
export type GoodsReceiptDecision = z.infer<typeof goodsReceiptDecisionSchema>;

export const goodsReceiptMessageSchema = z.object({ body: feedbackText.min(1, 'Nhập nội dung phản hồi') });

export const ProductStatus = { Draft: 'DRAFT', Published: 'PUBLISHED', Archived: 'ARCHIVED' } as const;
export type ProductStatus = (typeof ProductStatus)[keyof typeof ProductStatus];

export const OrderStatus = {
  PendingConfirmation: 'PENDING_CONFIRMATION',
  Confirmed: 'CONFIRMED',
  Preparing: 'PREPARING',
  Shipped: 'SHIPPED',
  Completed: 'COMPLETED',
  Cancelled: 'CANCELLED',
} as const;
export type OrderStatus = (typeof OrderStatus)[keyof typeof OrderStatus];

export const PaymentStatus = { Unpaid: 'UNPAID', PartiallyPaid: 'PARTIALLY_PAID', Paid: 'PAID' } as const;
export type PaymentStatus = (typeof PaymentStatus)[keyof typeof PaymentStatus];

export const PaymentMethod = { BankTransfer: 'BANK_TRANSFER', Cod: 'COD' } as const;
export type PaymentMethod = (typeof PaymentMethod)[keyof typeof PaymentMethod];

/** How the customer chose to buy. Informational: the unit price always follows the quantity. */
export const PurchaseType = { Retail: 'RETAIL', Wholesale: 'WHOLESALE' } as const;
export type PurchaseType = (typeof PurchaseType)[keyof typeof PurchaseType];

/** News sections of the storefront. */
export const PostTopic = { Cosmetics: 'COSMETICS', Supplements: 'SUPPLEMENTS', Ginseng: 'GINSENG' } as const;
export type PostTopic = (typeof PostTopic)[keyof typeof PostTopic];

export const RfqStatus = {
  New: 'NEW',
  Reviewing: 'REVIEWING',
  Quoted: 'QUOTED',
  CustomerConfirmed: 'CUSTOMER_CONFIRMED',
  ConvertedToOrder: 'CONVERTED_TO_ORDER',
  Rejected: 'REJECTED',
  Closed: 'CLOSED',
} as const;
export type RfqStatus = (typeof RfqStatus)[keyof typeof RfqStatus];

export const QuoteStatus = { Draft: 'DRAFT', Sent: 'SENT', Accepted: 'ACCEPTED', Rejected: 'REJECTED', Expired: 'EXPIRED' } as const;
export type QuoteStatus = (typeof QuoteStatus)[keyof typeof QuoteStatus];

export const SocialPostStatus = {
  Draft: 'DRAFT',
  AiGenerated: 'AI_GENERATED',
  InReview: 'IN_REVIEW',
  Approved: 'APPROVED',
  Scheduled: 'SCHEDULED',
  Published: 'PUBLISHED',
  Failed: 'FAILED',
  Rejected: 'REJECTED',
} as const;
export type SocialPostStatus = (typeof SocialPostStatus)[keyof typeof SocialPostStatus];

export const AdCampaignStatus = {
  Draft: 'DRAFT',
  AiGenerated: 'AI_GENERATED',
  InReview: 'IN_REVIEW',
  Approved: 'APPROVED',
  Active: 'ACTIVE',
  Paused: 'PAUSED',
  Completed: 'COMPLETED',
  Failed: 'FAILED',
  Rejected: 'REJECTED',
} as const;
export type AdCampaignStatus = (typeof AdCampaignStatus)[keyof typeof AdCampaignStatus];

export const AdObjective = { Awareness: 'AWARENESS', Traffic: 'TRAFFIC', Engagement: 'ENGAGEMENT' } as const;
export type AdObjective = (typeof AdObjective)[keyof typeof AdObjective];

export const AdCallToAction = { ShopNow: 'SHOP_NOW', LearnMore: 'LEARN_MORE', ContactUs: 'CONTACT_US', GetQuote: 'GET_QUOTE', OrderNow: 'ORDER_NOW' } as const;
export type AdCallToAction = (typeof AdCallToAction)[keyof typeof AdCallToAction];

export const SocialChannel = { Facebook: 'FACEBOOK', Instagram: 'INSTAGRAM', ZaloOa: 'ZALO_OA' } as const;
export type SocialChannel = (typeof SocialChannel)[keyof typeof SocialChannel];

export const StockStatus = { InStock: 'IN_STOCK', LowStock: 'LOW_STOCK', OutOfStock: 'OUT_OF_STOCK', PreOrder: 'PRE_ORDER' } as const;
export type StockStatus = (typeof StockStatus)[keyof typeof StockStatus];

export const GoodsReceiptStatus = {
  Draft: 'DRAFT',
  Submitted: 'SUBMITTED',
  ChangesRequested: 'CHANGES_REQUESTED',
  Approved: 'APPROVED',
  Rejected: 'REJECTED',
} as const;
export type GoodsReceiptStatus = (typeof GoodsReceiptStatus)[keyof typeof GoodsReceiptStatus];

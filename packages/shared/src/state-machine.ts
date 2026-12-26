import { AdCampaignStatus, GoodsReceiptStatus, OrderStatus, QuoteStatus, RfqStatus, SocialPostStatus, ProductStatus } from './status';

type Transitions<S extends string> = Readonly<Record<S, readonly S[]>>;

export const ORDER_TRANSITIONS: Transitions<OrderStatus> = {
  PENDING_CONFIRMATION: [OrderStatus.Confirmed, OrderStatus.Cancelled],
  CONFIRMED: [OrderStatus.Preparing, OrderStatus.Cancelled],
  PREPARING: [OrderStatus.Shipped, OrderStatus.Cancelled],
  SHIPPED: [OrderStatus.Completed],
  COMPLETED: [],
  CANCELLED: [],
};

export const RFQ_TRANSITIONS: Transitions<RfqStatus> = {
  NEW: [RfqStatus.Reviewing, RfqStatus.Rejected, RfqStatus.Closed],
  REVIEWING: [RfqStatus.Quoted, RfqStatus.Rejected, RfqStatus.Closed],
  QUOTED: [RfqStatus.Quoted, RfqStatus.CustomerConfirmed, RfqStatus.Rejected, RfqStatus.Closed],
  CUSTOMER_CONFIRMED: [RfqStatus.ConvertedToOrder, RfqStatus.Closed],
  CONVERTED_TO_ORDER: [],
  REJECTED: [],
  CLOSED: [],
};

export const QUOTE_TRANSITIONS: Transitions<QuoteStatus> = {
  DRAFT: [QuoteStatus.Sent],
  SENT: [QuoteStatus.Accepted, QuoteStatus.Rejected, QuoteStatus.Expired],
  ACCEPTED: [],
  REJECTED: [],
  EXPIRED: [],
};

export const PRODUCT_TRANSITIONS: Transitions<ProductStatus> = {
  DRAFT: [ProductStatus.Published, ProductStatus.Archived],
  PUBLISHED: [ProductStatus.Draft, ProductStatus.Archived],
  ARCHIVED: [ProductStatus.Draft],
};

export const SOCIAL_POST_TRANSITIONS: Transitions<SocialPostStatus> = {
  DRAFT: [SocialPostStatus.InReview, SocialPostStatus.AiGenerated],
  AI_GENERATED: [SocialPostStatus.InReview, SocialPostStatus.Draft],
  IN_REVIEW: [SocialPostStatus.Approved, SocialPostStatus.Rejected, SocialPostStatus.Draft],
  APPROVED: [SocialPostStatus.Scheduled, SocialPostStatus.Published, SocialPostStatus.Draft],
  SCHEDULED: [SocialPostStatus.Published, SocialPostStatus.Failed, SocialPostStatus.Approved],
  PUBLISHED: [],
  FAILED: [SocialPostStatus.Scheduled, SocialPostStatus.Draft],
  REJECTED: [SocialPostStatus.Draft],
};

/**
 * Ad campaigns: nothing spends money until a person with `ads.approve` approves AND launches it.
 * ACTIVE is only reached through the launch/resume endpoints (budget caps are checked there).
 */
export const AD_CAMPAIGN_TRANSITIONS: Transitions<AdCampaignStatus> = {
  DRAFT: [AdCampaignStatus.InReview],
  AI_GENERATED: [AdCampaignStatus.InReview, AdCampaignStatus.Draft],
  IN_REVIEW: [AdCampaignStatus.Approved, AdCampaignStatus.Rejected, AdCampaignStatus.Draft],
  APPROVED: [AdCampaignStatus.Active, AdCampaignStatus.Draft],
  ACTIVE: [AdCampaignStatus.Paused, AdCampaignStatus.Completed, AdCampaignStatus.Failed],
  PAUSED: [AdCampaignStatus.Active, AdCampaignStatus.Completed],
  COMPLETED: [],
  FAILED: [AdCampaignStatus.Active, AdCampaignStatus.Draft],
  REJECTED: [AdCampaignStatus.Draft],
};

/** Importers submit a batch; a reviewer approves it (goods enter stock), asks for changes or rejects it. */
export const GOODS_RECEIPT_TRANSITIONS: Transitions<GoodsReceiptStatus> = {
  DRAFT: [GoodsReceiptStatus.Submitted],
  SUBMITTED: [GoodsReceiptStatus.Approved, GoodsReceiptStatus.ChangesRequested, GoodsReceiptStatus.Rejected],
  CHANGES_REQUESTED: [GoodsReceiptStatus.Submitted],
  APPROVED: [],
  REJECTED: [],
};

export function canTransition<S extends string>(table: Transitions<S>, from: S, to: S): boolean {
  return table[from]?.includes(to) ?? false;
}

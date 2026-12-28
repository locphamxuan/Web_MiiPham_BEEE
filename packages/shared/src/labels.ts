import type { AdCallToAction, AdCampaignStatus, AdObjective, GoodsReceiptStatus, OrderStatus, PaymentMethod, PaymentStatus, PostTopic, ProductStatus, PurchaseType, QuoteStatus, RfqStatus, SocialPostStatus } from './status';

export const ORDER_STATUS_LABEL: Record<OrderStatus, string> = {
  PENDING_CONFIRMATION: 'Chờ xác nhận',
  CONFIRMED: 'Đã xác nhận',
  PREPARING: 'Đang chuẩn bị',
  SHIPPED: 'Đang giao',
  COMPLETED: 'Hoàn thành',
  CANCELLED: 'Đã huỷ',
};
export const PAYMENT_STATUS_LABEL: Record<PaymentStatus, string> = { UNPAID: 'Chưa thanh toán', PARTIALLY_PAID: 'Thanh toán một phần', PAID: 'Đã thanh toán' };
export const PAYMENT_METHOD_LABEL: Record<PaymentMethod, string> = { BANK_TRANSFER: 'Chuyển khoản', COD: 'Thanh toán khi nhận hàng (COD)' };
export const PURCHASE_TYPE_LABEL: Record<PurchaseType, string> = { RETAIL: 'Mua lẻ', WHOLESALE: 'Mua sỉ' };
export const POST_TOPIC_LABEL: Record<PostTopic, string> = { COSMETICS: 'Mỹ phẩm', SUPPLEMENTS: 'Thực phẩm chức năng', GINSENG: 'Sâm Hàn Quốc' };
export const RFQ_STATUS_LABEL: Record<RfqStatus, string> = {
  NEW: 'Mới',
  REVIEWING: 'Đang xem xét',
  QUOTED: 'Đã báo giá',
  CUSTOMER_CONFIRMED: 'Khách đã xác nhận',
  CONVERTED_TO_ORDER: 'Đã tạo đơn',
  REJECTED: 'Từ chối',
  CLOSED: 'Đã đóng',
};
export const QUOTE_STATUS_LABEL: Record<QuoteStatus, string> = { DRAFT: 'Nháp', SENT: 'Đã gửi', ACCEPTED: 'Khách chấp nhận', REJECTED: 'Khách từ chối', EXPIRED: 'Hết hạn' };
export const PRODUCT_STATUS_LABEL: Record<ProductStatus, string> = { DRAFT: 'Nháp', PUBLISHED: 'Đang bán', ARCHIVED: 'Lưu trữ' };
export const SOCIAL_POST_STATUS_LABEL: Record<SocialPostStatus, string> = {
  DRAFT: 'Nháp',
  AI_GENERATED: 'AI đã tạo',
  IN_REVIEW: 'Chờ duyệt',
  APPROVED: 'Đã duyệt',
  SCHEDULED: 'Đã lên lịch',
  PUBLISHED: 'Đã đăng',
  FAILED: 'Lỗi',
  REJECTED: 'Từ chối',
};

export const AD_CAMPAIGN_STATUS_LABEL: Record<AdCampaignStatus, string> = {
  DRAFT: 'Nháp',
  AI_GENERATED: 'AI đã đề xuất',
  IN_REVIEW: 'Chờ duyệt',
  APPROVED: 'Đã duyệt – chờ chạy',
  ACTIVE: 'Đang chạy',
  PAUSED: 'Tạm dừng',
  COMPLETED: 'Đã kết thúc',
  FAILED: 'Lỗi',
  REJECTED: 'Từ chối',
};
export const AD_OBJECTIVE_LABEL: Record<AdObjective, string> = {
  AWARENESS: 'Tăng nhận diện (tiếp cận)',
  TRAFFIC: 'Tăng lượt truy cập website',
  ENGAGEMENT: 'Tăng tương tác',
};
export const AD_CTA_LABEL: Record<AdCallToAction, string> = {
  SHOP_NOW: 'Mua ngay',
  LEARN_MORE: 'Tìm hiểu thêm',
  CONTACT_US: 'Liên hệ',
  GET_QUOTE: 'Nhận báo giá',
  ORDER_NOW: 'Đặt hàng',
};
export const GOODS_RECEIPT_STATUS_LABEL: Record<GoodsReceiptStatus, string> = {
  DRAFT: 'Nháp',
  SUBMITTED: 'Chờ duyệt',
  CHANGES_REQUESTED: 'Cần chỉnh sửa',
  APPROVED: 'Đã duyệt – đã nhập kho',
  REJECTED: 'Từ chối',
};

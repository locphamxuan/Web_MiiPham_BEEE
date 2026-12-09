import type { OrderStatus, PaymentMethod, PaymentStatus, ProductStatus, QuoteStatus, RfqStatus, SocialPostStatus } from './status';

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

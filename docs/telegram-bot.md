# Bot Telegram báo đơn hàng

Bot gửi tin cho nhân viên mỗi khi khách:

| Sự kiện | Nội dung tin |
|---|---|
| Đặt đơn mới (mua lẻ hoặc mua sỉ) | mã đơn, ngày giờ (giờ Việt Nam), khách, SĐT, địa chỉ, từng sản phẩm, tổng tiền, cách thanh toán, tài khoản nhận tiền và nội dung chuyển khoản |
| Bấm **Tôi đã chuyển khoản** | mã đơn, thời điểm báo, số tiền cần đối chiếu, tài khoản nhận và nội dung chuyển khoản |
| Gửi yêu cầu mua sỉ (báo giá) | mã yêu cầu, ngày giờ, khách, SĐT, danh sách sản phẩm và ghi chú |

Mỗi tin có link mở đúng đơn trong Admin.

> Bot **không tự biết tiền đã vào tài khoản**. Tin "khách báo đã chuyển khoản" là lời báo của khách: nhân viên đối chiếu sao kê rồi mới ghi nhận thanh toán trong Admin. Muốn tự động đối soát cần thêm dịch vụ đọc biến động số dư, hiện chưa tích hợp.

## Cài đặt (khoảng 5 phút)

1. **Tạo bot**: mở Telegram, tìm **@BotFather** → gửi `/newbot` → đặt tên (ví dụ *XQ Đơn hàng*) và username kết thúc bằng `bot`. BotFather trả về một **token** dạng `123456789:AA...`.
2. **Khai báo token** ở nơi chạy API, biến `TELEGRAM_BOT_TOKEN`:
   - Render: service `b2b-api` → **Environment** → thêm biến → **Save, rebuild, and deploy**.
   - Máy dev: file `.env` ở gốc repo backend.
   - VPS: `infra/.env.prod`, rồi chạy lại `docker compose ... up -d`.
3. **Mở cuộc trò chuyện với bot** (bot không thể nhắn trước cho người chưa từng nhắn nó):
   - Nhận riêng: tìm bot theo username → bấm **Start**.
   - Nhận theo nhóm: tạo nhóm, thêm bot vào nhóm rồi gửi `/start@<username_bot>` trong nhóm.
4. **Chọn nơi nhận**: Admin → **Cài đặt** → **Thông báo Telegram** → **Tìm cuộc trò chuyện** → chọn → **Gửi thử** → **Lưu**. Tối đa 10 nơi nhận.

## Khi không nhận được tin

| Hiện tượng | Cách xử lý |
|---|---|
| Cài đặt báo "Chưa cấu hình bot" | API chưa có `TELEGRAM_BOT_TOKEN`, hoặc chưa khởi động lại sau khi thêm |
| Không tìm thấy cuộc trò chuyện | Nhắn lại cho bot một tin mới rồi tìm lại: Telegram chỉ giữ tin chưa đọc trong 24 giờ |
| Nhóm ngừng nhận tin | Khi nhóm được nâng cấp thành supergroup, ID đổi: tìm và chọn lại nhóm |
| Gửi thử báo lỗi | Bot đã bị chặn hoặc bị xoá khỏi nhóm: thêm lại rồi gửi thử |

Telegram lỗi không làm hỏng việc đặt hàng: đơn vẫn được lưu, email vẫn được gửi, lỗi được ghi vào log của API.

## Bảo mật

- Token bot là mật khẩu: không gửi qua chat, không commit. Lộ token → BotFather → `/revoke` rồi thay biến môi trường.
- Tin có họ tên, SĐT và địa chỉ khách. Chỉ thêm nhân viên xử lý đơn vào nhóm; nhân viên nghỉ việc thì xoá khỏi nhóm.

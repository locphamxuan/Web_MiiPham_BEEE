# Hướng dẫn thiết lập quảng cáo Meta (Facebook / Instagram)

Tài liệu dành cho chủ doanh nghiệp và người phụ trách quảng cáo. Làm lần lượt từ trên xuống; phần 1–4 làm một lần, phần 5 lặp lại cho mỗi chiến dịch.

Kết quả sau khi xong: chọn sản phẩm trong Admin → AI viết nháp → người có quyền duyệt → bấm **Chạy** → quảng cáo lên Facebook/Instagram, số liệu tự về Admin.

## 1. Chuẩn bị tài sản trên Meta

Vào [business.facebook.com](https://business.facebook.com) bằng tài khoản Facebook cá nhân đã bật xác thực 2 lớp.

1. **Tạo Business Portfolio** (tài khoản doanh nghiệp): điền đúng tên pháp lý, địa chỉ, SĐT, email và website.
2. **Fanpage**: *Settings → Accounts → Pages → Add* → thêm Fanpage XQ Beauty & Health. Điền đủ địa chỉ, SĐT, website.
3. **Tài khoản quảng cáo**: *Settings → Accounts → Ad accounts → Add → Create a new ad account*. Chọn tiền tệ **VND** và múi giờ **Asia/Ho_Chi_Minh**. Hai mục này không sửa được sau khi tạo.
4. **Thanh toán**: *Billing & payments* → thêm thẻ quốc tế, rồi đặt **giới hạn chi tiêu của tài khoản** (account spending limit). Đây là lớp chặn cuối cùng nếu cấu hình sai ngân sách.
5. **Xác minh doanh nghiệp**: *Security Center → Start verification* nếu Meta hiển thị nút này. Chuẩn bị giấy phép kinh doanh.

## 2. Tạo Meta App

1. Vào [developers.facebook.com/apps](https://developers.facebook.com/apps) → **Create App** → chọn trường hợp sử dụng có **Marketing API** → gắn với đúng Business Portfolio ở phần 1.
2. *App settings → Basic*: điền Privacy Policy URL (`https://<website>/trang/chinh-sach-bao-mat`), biểu tượng và danh mục.
3. Chuyển app sang chế độ **Live**.

Chạy quảng cáo cho **chính tài khoản của doanh nghiệp** chỉ cần quyền `ads_management` và `ads_read` ở mức Standard access. Nếu chạy hộ tài khoản của người khác thì cần Advanced access (App Review).

## 3. Tạo System User và lấy token

1. *Business Settings → Users → System users → Add* → vai trò **Admin**.
2. **Assign assets** cho system user, đủ cả ba:
   - App vừa tạo: toàn quyền
   - Tài khoản quảng cáo: *Manage campaigns*
   - Fanpage: *Create ads* và *Create content*
3. **Generate new token** → chọn app → tích các quyền `ads_management`, `ads_read`, `pages_read_engagement`, `pages_show_list`. Nếu bước chạy báo thiếu quyền trên Page, tạo lại token và thêm `pages_manage_ads`.
4. Chọn thời hạn **Never** nếu có. Một số doanh nghiệp chỉ được chọn 60 ngày: đặt lịch nhắc thay token trước khi hết hạn.
5. Chép token ngay vì Meta chỉ hiện một lần. Không gửi token qua chat hay email.

## 4. Kết nối trong Admin

Admin → **Marketing → Quảng cáo → Tài khoản QC → Kết nối tài khoản**:

| Ô | Lấy ở đâu |
|---|---|
| Tên hiển thị | tự đặt |
| ID tài khoản quảng cáo | Ads Manager, góc trên bên trái (dãy số, có thể kèm `act_`) |
| ID Fanpage | Fanpage → *Giới thiệu → Tính minh bạch của trang* |
| Access token | token ở phần 3 |
| Trần ngân sách/ngày | tổng tối đa mọi chiến dịch được tiêu mỗi ngày. Nên bắt đầu thấp |

Token được mã hoá khi lưu và không hiện lại.

## 5. Chạy chiến dịch đầu tiên

1. **Tạo bằng AI** hoặc tự soạn: chọn sản phẩm, mục tiêu, ngân sách/ngày, số ngày.
2. **Kiểm tra bản nháp** theo danh sách ở phần 6. AI chỉ được dùng công dụng đã xác nhận của sản phẩm, nhưng người duyệt vẫn chịu trách nhiệm cuối cùng.
3. **Gửi duyệt → Duyệt** (cần quyền `ads.approve`) → **Chạy**. Từ lúc này quảng cáo tiêu tiền thật.
4. Meta tự xét duyệt trước khi phân phối. Bị từ chối: xem lý do trong Ads Manager, sửa nội dung rồi gửi duyệt lại.
5. Cần dừng gấp: **Dừng khẩn cấp** ở trang Quảng cáo dừng mọi chiến dịch của tài khoản.

Gợi ý chọn mục tiêu:

| Mục tiêu | Khi nào dùng |
|---|---|
| Nhận biết (Awareness) | mới mở Fanpage, muốn nhiều người biết |
| Lưu lượng (Traffic) | đưa người xem về trang sản phẩm. Phù hợp để bắt đầu |
| Tương tác (Engagement) | tăng bình luận, chia sẻ, tin nhắn |

Hệ thống chưa gắn Meta Pixel nên chưa tối ưu được theo đơn hàng (mục tiêu Sales). Theo dõi hiệu quả qua số click, chi tiêu và số đơn trong Admin.

Cách thử an toàn: 1 sản phẩm, 1 chiến dịch Traffic, ngân sách nhỏ, chạy 3–5 ngày. So sánh chi phí mỗi click giữa các nội dung rồi mới tăng dần ngân sách.

## 6. Quy định theo ngành hàng

**Chung (chính sách Meta)**
- Không hứa chữa bệnh hoặc kết quả chắc chắn.
- Không ám chỉ đặc điểm cá nhân của người xem ("Bạn đang bị mụn?").
- Tránh ảnh trước/sau và ảnh gây cảm giác xấu về cơ thể.
- Thực phẩm bổ sung: đối tượng từ **18 tuổi** trở lên.

**Mỹ phẩm**: chỉ nêu tính năng đúng với hồ sơ công bố; không dùng từ gây hiểu nhầm là thuốc ("trị", "đặc trị").

**Thực phẩm chức năng, sản phẩm sâm thuộc nhóm thực phẩm bảo vệ sức khoẻ**
- Phải được xác nhận nội dung quảng cáo **trước khi chạy**. Theo báo chí, từ 1/7/2026 việc này do UBND cấp tỉnh thực hiện (Nghị quyết 21/2026/NQ-CP).
- Quảng cáo phải có cụm từ "Thực phẩm bảo vệ sức khoẻ" và câu "Thực phẩm này không phải là thuốc, không có tác dụng thay thế thuốc chữa bệnh" (Nghị định 342/2025/NĐ-CP, hiệu lực 15/2/2026).
- Không dùng hình ảnh, tên của bác sĩ, dược sĩ, cơ sở y tế để quảng cáo.

> Phần pháp luật tóm tắt từ báo chí, chưa đối chiếu văn bản gốc. Hỏi đơn vị tư vấn pháp lý trước khi chạy quảng cáo thực phẩm bảo vệ sức khoẻ.

Danh sách kiểm tra trước khi duyệt:

- [ ] Tên, giá, dung tích khớp trang sản phẩm; trang mở được trên điện thoại
- [ ] Ảnh chụp sản phẩm thật, có quyền sử dụng (không dùng hình minh hoạ của dữ liệu mẫu)
- [ ] Không có lời hứa chữa bệnh, không có cam kết tuyệt đối
- [ ] TPCN/sâm: có giấy xác nhận nội dung quảng cáo và câu cảnh báo
- [ ] Ngân sách/ngày, ngày bắt đầu, ngày kết thúc đúng ý

## 7. Lỗi thường gặp

| Lỗi | Nguyên nhân và cách xử lý |
|---|---|
| Token không hợp lệ / hết hạn | Tạo token mới (phần 3) → Tài khoản QC → Sửa → dán vào *Access token mới* |
| Thiếu quyền trên tài khoản quảng cáo hoặc Page | System user chưa được gán đủ 3 tài sản ở phần 3 |
| App đang ở chế độ Development | Chuyển app sang **Live** |
| Vượt trần ngân sách | Dừng bớt chiến dịch hoặc nâng trần trong Tài khoản QC |
| Phiên bản API hết hạn | Đặt `META_GRAPH_VERSION` ở API sang phiên bản mới (mặc định `v27.0`), khởi động lại |

## Nguồn tham khảo

- [Marketing API – Authorization](https://developers.facebook.com/docs/marketing-api/get-started/authorization)
- [Tiêu chuẩn quảng cáo Meta – Health & Wellness](https://transparency.meta.com/policies/ad-standards/restricted-goods-services/health-wellness/)
- [LuatVietnam – Nội dung bắt buộc khi quảng cáo thực phẩm từ 15/2/2026](https://luatvietnam.vn/tin-van-ban-moi/thong-tin-bat-buoc-doi-voi-noi-dung-quang-cao-thuc-pham-tu-15-2026-186-106295-article.html)
- [Sức khoẻ và Đời sống – UBND tỉnh cấp phép quảng cáo thực phẩm bảo vệ sức khoẻ từ 1/7](https://suckhoedoisong.vn/tu-1-7-ubnd-tinh-thanh-se-cap-phep-quang-cao-thuc-pham-bao-ve-suc-khoe-thu-tuc-va-ho-so-chuan-bi-the-nao-169260505234426608.htm)

# Bảo mật dữ liệu

Tài liệu tóm tắt các lớp bảo vệ cho cơ sở dữ liệu, dữ liệu sản phẩm và dữ liệu người dùng, kèm checklist trước khi chạy thật.

## 1. Cơ sở dữ liệu

| Biện pháp | Chi tiết |
|---|---|
| **Row Level Security trên mọi bảng** | Migration `security_hardening` bật RLS cho toàn bộ bảng `public` và thu hồi quyền của role `anon`/`authenticated`. Trên Supabase, Data API (REST/GraphQL bằng anon key) **không đọc được bảng nào**. API của hệ thống kết nối bằng role chủ sở hữu (hoặc `b2b_app` có `BYPASSRLS`) nên không bị ảnh hưởng. |
| **Role quyền tối thiểu `b2b_app`** (VPS) | API chạy bằng `b2b_app`: chỉ SELECT/INSERT/UPDATE/DELETE dữ liệu, không tạo/xoá bảng, không TRUNCATE, không sửa bảng `_prisma_migrations`. Migration chạy bằng tài khoản chủ (`MIGRATION_DATABASE_URL`). Script: `infra/postgres/init/10-app-role.sh`. |
| **Nhật ký kiểm toán chỉ ghi thêm** | `b2b_app` không được UPDATE/DELETE `AuditLog` và `StatusHistory`: kể cả khi API bị chiếm quyền, lịch sử thay đổi giá, quyền và trạng thái đơn không bị xoá dấu vết. |
| **Backup mã hoá** | Đặt `BACKUP_PASSPHRASE` thì mỗi bản `pg_dump` được mã hoá AES-256 (openssl, PBKDF2 200k vòng) thành `*.dump.enc`; file backup chỉ chủ sở hữu đọc được (`umask 077`). |
| **Secret production** | API **từ chối khởi động** khi `NODE_ENV=production` mà JWT secret còn là giá trị mẫu, hai JWT secret trùng nhau, hoặc `ENCRYPTION_KEY` là khoá mẫu. Seed từ chối mật khẩu owner mặc định ở production. |
| **Token mạng xã hội** | Access token Meta/Zalo lưu mã hoá AES-256-GCM bằng `ENCRYPTION_KEY`. |

> Bảng mới: mỗi migration tạo bảng phải kèm `ALTER TABLE "<Bảng>" ENABLE ROW LEVEL SECURITY;`. Test `security.e2e.spec.ts` sẽ báo lỗi nếu quên.

## 2. Dữ liệu sản phẩm

- API công khai dùng mapper whitelist: không trả giá nhập, nhà cung cấp, tồn kho chính xác, ghi chú nội bộ (BR-05). Có e2e test kiểm tra.
- Giá nhập và nhà cung cấp chỉ hiện với quyền `cost.view`; file xuất Excel cũng bị chặn theo quyền này.
- Mọi thay đổi giá, quyền, trạng thái đơn, nội dung marketing được ghi `AuditLog` (BR-10); dữ liệu nghiệp vụ xoá mềm (BR-09).
- Ảnh tải lên: giới hạn dung lượng, chỉ nhận định dạng ảnh, được mã hoá lại sang WebP (xoá EXIF/GPS và nội dung ẩn).

## 3. Dữ liệu người dùng

| Rủi ro | Biện pháp |
|---|---|
| Dò mật khẩu | Khoá tài khoản 15 phút sau 5 lần sai liên tiếp (cả nhân viên và khách), cộng giới hạn tần suất theo IP. Nhân viên bị khoá được ghi audit `staff.login_locked`. Đặt lại mật khẩu sẽ mở khoá. |
| Mật khẩu yếu | Khách ≥ 8 ký tự, nhân viên ≥ 10 ký tự, phải có cả chữ và số. Lưu bằng argon2id. |
| Phiên cũ còn hiệu lực sau khi đổi mật khẩu | Đổi/đặt lại mật khẩu sẽ thu hồi mọi refresh token và vô hiệu access token phát hành trước đó (`passwordChangedAt`); thiết bị đang dùng nhận phiên mới. Nhân viên có thể tự đổi mật khẩu (`POST /admin/auth/change-password`). |
| Chiếm lịch sử đơn của khách vãng lai | Đăng ký bằng email đã từng đặt hàng/RFQ **không** tự gắn lịch sử: hệ thống gửi email xác nhận (hiệu lực 24 giờ, dùng một lần) và chỉ kích hoạt khi chủ email bấm link. |
| Dò đơn hàng bằng mã + SĐT | Mã đơn tăng dần nên SĐT là bí mật duy nhất: mỗi đơn chỉ cho nhập sai 5 lần, sau đó khoá tra cứu 15 phút. |
| Leo thang quyền nội bộ | Người có `staff.manage` nhưng không phải chủ doanh nghiệp không thể: gán vai trò chủ, gán vai trò có quyền vượt quyền mình, sửa/khoá/đặt lại mật khẩu tài khoản chủ, sửa vai trò của chính mình hoặc cấp thêm quyền mình không có. |
| Người nhập hàng tự duyệt hoặc xem dữ liệu ngoài phần việc | Vai trò `IMPORTER` chỉ xem và sửa phiếu nhập của chính mình; duyệt cần `receipt.approve` kèm `cost.view`. Tồn kho chỉ tăng khi phiếu được duyệt, trong cùng transaction, và mỗi lần đổi trạng thái đều ghi audit. |
| Quyền được xoá dữ liệu (Nghị định 13/2023/NĐ-CP) | Khách tự xoá tài khoản (`DELETE /store/auth/me`, cần nhập mật khẩu): họ tên, email, SĐT, công ty, MST, địa chỉ bị xoá, tài khoản không đăng nhập được nữa, có ghi audit. Đơn hàng giữ bản chụp thông tin giao hàng/giá vì chứng từ bán hàng phải lưu theo luật kế toán. |
| Thông tin khách gửi qua Telegram | Tin báo đơn có họ tên, SĐT, địa chỉ và chỉ gửi tới các chat do người có quyền `settings.write` chọn. Token bot chỉ nằm trong biến môi trường, không ghi log. Giới hạn thành viên nhóm nhận tin; nêu việc này trong chính sách bảo mật. |
| CSRF / XSS | Cookie httpOnly + SameSite=Lax, kiểm tra Origin theo `CORS_ORIGINS`, helmet, nội dung email được escape. |
| Link một lần bị dùng lại | Token xác thực email/đặt lại mật khẩu lưu dạng SHA-256, đánh dấu đã dùng bằng cập nhật có điều kiện (hai request đồng thời chỉ một request thành công). |

## 4. Checklist trước khi chạy thật

- [ ] Sinh secret mới: `openssl rand -base64 48` cho mỗi JWT secret, `openssl rand -base64 32` cho `ENCRYPTION_KEY`, `CRON_SECRET`, `BACKUP_PASSPHRASE`.
- [ ] `APP_DB_PASSWORD` khác `POSTGRES_PASSWORD`; Postgres không mở cổng ra Internet (compose prod không publish 5432).
- [ ] Lưu `BACKUP_PASSPHRASE` và `ENCRYPTION_KEY` ở nơi an toàn ngoài VPS (trình quản lý mật khẩu). Mất passphrase thì không khôi phục được backup.
- [ ] Chép thư mục `backups/` ra ngoài VPS định kỳ và thử khôi phục ít nhất một lần.
- [ ] Đăng nhập owner lần đầu rồi đổi mật khẩu ngay; tạo tài khoản riêng cho từng nhân viên, không dùng chung.
- [ ] Supabase (bản demo): kiểm tra **Advisors → Security** không còn cảnh báo "RLS disabled"; nếu không dùng Data API có thể tắt hẳn trong **Settings → API**.
- [ ] Bổ sung chính sách bảo mật thông tin trên storefront (mục đích thu thập, thời gian lưu, cách yêu cầu xoá) theo Nghị định 13/2023.

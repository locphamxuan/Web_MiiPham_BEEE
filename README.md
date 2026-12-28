# Web_MiiPham_BEEE – Backend XQ Beauty & Health (mỹ phẩm, thực phẩm chức năng, sâm Hàn Quốc – bán lẻ và sỉ)

REST API (NestJS + Prisma + PostgreSQL) cho Website khách hàng và Admin Dashboard.
Frontend nằm ở repo [Web_MiiPham_FEEE](https://github.com/locphamxuan/Web_MiiPham_FEEE).
Yêu cầu nghiệp vụ: [docs/Requirement_Document_B2B_Cosmetics_v1.0.docx](docs/Requirement_Document_B2B_Cosmetics_v1.0.docx).

## Cấu trúc

- `apps/api` – NestJS 12 (ESM), Prisma 7, Vitest
- `packages/shared` – schema zod, trạng thái, state machine, phân quyền, tính giá (bản sao giống hệt trong repo FE)
- `infra/` – docker compose môi trường dev (Postgres, SeaweedFS S3, Mailpit)

## Yêu cầu

- Node.js ≥ 22, pnpm (`corepack enable pnpm`), Docker Desktop

## Chạy môi trường phát triển

```bash
cp .env.example .env          # chỉnh secret nếu cần
pnpm install                  # tự sinh Prisma client
pnpm infra:up                 # Postgres :5432, SeaweedFS S3 :8333, Mailpit :8025
pnpm --filter @b2b/shared build
pnpm db:migrate               # áp dụng migration
pnpm db:seed                  # role, tài khoản owner, dữ liệu mẫu
pnpm --filter @b2b/api dev    # API http://localhost:4000/api/v1, Swagger: /api/docs
```

Tài khoản mặc định: `SEED_OWNER_EMAIL` / `SEED_OWNER_PASSWORD` trong `.env` (đổi ngay sau lần đăng nhập đầu).

## Kiểm thử

```bash
pnpm --filter @b2b/shared test     # unit
pnpm --filter @b2b/api test        # unit
pnpm --filter @b2b/api test:e2e    # e2e trên DB b2b_test (tạo sẵn bởi infra/postgres/init.sql)
```

## Triển khai

Xem [docs/deployment.md](docs/deployment.md): demo trên Vercel + Supabase, hoặc chạy thật trên VPS bằng Docker Compose (Caddy HTTPS, backup tự động).
Các biện pháp bảo mật dữ liệu và checklist trước khi chạy thật: [docs/security.md](docs/security.md).

## Quy trình nhánh

`main` (bản ổn định) ← `dev` (tích hợp) ← `feat/*`, `fix/*`, `chore/*`… tạo từ `dev`, merge qua Pull Request.

## Thông báo đơn hàng

Đơn mới, yêu cầu mua sỉ và báo chuyển khoản được gửi cho nhân viên qua email và bot Telegram: [docs/telegram-bot.md](docs/telegram-bot.md).

## AI & mạng xã hội

- AI viết nội dung qua adapter `AiProvider` (`apps/api/src/modules/ai`), chọn bằng `AI_PROVIDER`:
  - `anthropic` – Claude: cấu hình `ANTHROPIC_API_KEY` hoặc đăng nhập `ant auth login`.
  - `gemini` – Google Gemini, có gói miễn phí: lấy key tại https://aistudio.google.com/apikey, đặt `GEMINI_API_KEY` (model mặc định `GEMINI_MODEL=gemini-3.8-flash`). Lưu ý: dữ liệu gửi qua gói miễn phí có thể được Google dùng để cải thiện sản phẩm – chỉ gửi dữ liệu sản phẩm đã công khai (hệ thống không gửi giá nhập, nhà cung cấp hay dữ liệu khách hàng).
- Đăng bài: Facebook Page, Instagram Business (Graph API) và Zalo OA – cần app được Meta/Zalo cấp quyền. Token kênh được mã hoá AES-256-GCM.
- Quảng cáo Meta (Facebook/Instagram Ads, hướng dẫn thiết lập: [docs/meta-ads-setup.md](docs/meta-ads-setup.md)) có người duyệt – module `apps/api/src/modules/ads`:
  - AI đề xuất nội dung, đối tượng và ngân sách (không bao giờ vượt mức người dùng cho phép) → người có quyền `ads.approve` duyệt → bấm **Chạy** mới tạo chiến dịch trên Meta và bắt đầu tiêu tiền.
  - Mỗi tài khoản quảng cáo có **trần ngân sách/ngày**; tổng ngân sách các chiến dịch đang chạy không thể vượt trần (kiểm tra có khoá DB, chống bấm trùng).
  - Người có `ads.manage` tạo/sửa đề xuất, tạm dừng hoặc **dừng khẩn cấp toàn bộ** tài khoản; chạy lại phải có `ads.approve`. Sửa nội dung sẽ huỷ lượt duyệt cũ.
  - Mọi thao tác được ghi audit log; số liệu (hiển thị, click, chi tiêu) đồng bộ mỗi giờ, chiến dịch hết hạn tự chuyển "Đã kết thúc".
  - Cần Meta App có quyền `ads_management` (Marketing API, qua App Review) và token hệ thống của Business Manager có quyền trên tài khoản quảng cáo + Fanpage. Nên thử với tài khoản quảng cáo test/sandbox của Meta trước.

# Web_MiiPham_BEEE – Backend nền tảng phân phối mỹ phẩm sỉ B2B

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

## Quy trình nhánh

`main` (bản ổn định) ← `dev` (tích hợp) ← `feat/*`, `fix/*`, `chore/*`… tạo từ `dev`, merge qua Pull Request.

## AI & mạng xã hội

- AI dùng Claude (Anthropic) qua adapter `AiProvider` (`apps/api/src/modules/ai`). Cấu hình `ANTHROPIC_API_KEY` hoặc đăng nhập `ant auth login`.
- Đăng bài: Facebook Page, Instagram Business (Graph API) và Zalo OA – cần app được Meta/Zalo cấp quyền. Token kênh được mã hoá AES-256-GCM.

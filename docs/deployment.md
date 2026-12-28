# Triển khai Backend

Các cách triển khai:

| Mục đích | API | Database + ảnh | Frontend |
|---|---|---|---|
| **Demo cho khách** (khuyến nghị) | Render (Docker, [render.yaml](../render.yaml)) | Supabase (Postgres + Storage S3) | Storefront + Admin → Vercel (xem repo FE) |
| Demo (cách khác) | Vercel (serverless function) | Supabase | Vercel |
| **Chạy thật** (sau này) | VPS + Docker Compose | Postgres + SeaweedFS trên VPS | Cùng VPS, Caddy cấp HTTPS |

## CI/CD

- **CI** – [.github/workflows/ci.yml](../.github/workflows/ci.yml) chạy ở mọi lần push lên bất kỳ nhánh nào (check gắn với commit nên pull request cũng thấy):
  typecheck + unit test + build, e2e test trên PostgreSQL 16 (áp toàn bộ migration, gồm RLS), và build thử Docker image của API.
- **CD** – Render theo dõi nhánh đã chọn và chỉ deploy khi các check của CI trên commit đó đều qua (`autoDeployTrigger: checksPass`).
  Thay đổi chỉ ở docs/infra không làm build lại API (`buildFilter`).
- Nên bật **Settings → Branches → Branch protection** cho `dev` và `main`: bắt buộc pull request và bắt buộc 3 check `Typecheck, unit tests, build`, `E2E tests (PostgreSQL)`, `Docker image builds`.

---

## Demo: API trên Render + Supabase

1. **Supabase**: làm bước 1–2 của mục A bên dưới (tạo project, bucket `b2b-media`, khoá S3, chạy migration + seed từ máy).
   Render cần chuỗi **Session pooler** (port 5432) – chuỗi *Direct* chỉ có IPv6.
2. **Render** → **New → Blueprint** → chọn repo này và nhánh muốn deploy → Render đọc [render.yaml](../render.yaml):
   - `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `ENCRYPTION_KEY` được Render tự sinh (không đổi `ENCRYPTION_KEY` sau này, nếu không token mạng xã hội đã lưu sẽ không giải mã được).
   - Nhập các biến được hỏi: `DATABASE_URL`, `CORS_ORIGINS`, `WEB_URL`, `ADMIN_URL`, `S3_*` (xem bảng ở mục A), `GEMINI_API_KEY`.
     Chưa có domain frontend thì tạm điền `http://localhost:3000` rồi sửa sau khi deploy Vercel.
   - SMTP tuỳ chọn: thêm `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` trong tab **Environment** nếu muốn gửi email thật.
3. Container tự chạy `prisma migrate deploy` khi khởi động. Kiểm tra `https://<service>.onrender.com/api/v1/health` → `{"status":"ok","db":"up"}`.
4. Gói Free ngủ sau 15 phút không có request, lần gọi đầu chờ ~1 phút: mở `/api/v1/health` trước khi demo.
   Lịch đăng bài/đồng bộ quảng cáo chạy trong process nên chỉ chạy khi service đang thức.

---

## A. Demo: API trên Vercel + Supabase

### 1. Tạo Supabase project (miễn phí)
1. https://supabase.com → New project, chọn region (project hiện tại: eu-west-1). Đặt service Render ở region gần nhất (Ireland → Frankfurt, Singapore → Singapore) và sửa `region` trong `render.yaml` cho khớp.
2. **Database → Connect**: lấy 2 chuỗi kết nối
   - *Direct* hoặc *Session pooler* (port 5432) – dùng để chạy migration/seed từ máy.
   - *Transaction pooler* (port 6543) – dùng cho Vercel (`DATABASE_URL`).
3. **Storage → New bucket** tên `b2b-media`, bật **Public**.
4. **Storage → Settings → S3 Connection**: bật, tạo access key. Ghi lại *Endpoint*, *Region*, *Access key*, *Secret*.

### 2. Tạo bảng + dữ liệu mẫu (chạy trên máy)
```bash
pnpm install && pnpm --filter @b2b/shared build
export DATABASE_URL="postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres"
export SEED_OWNER_EMAIL=owner@demo.vn SEED_OWNER_PASSWORD='MatKhauManh!2026'
pnpm --filter @b2b/api prisma:deploy
pnpm --filter @b2b/api prisma:seed
```
(PowerShell: `$env:DATABASE_URL="..."`.)

Đặt thêm `WEB_URL=https://<web>.vercel.app` khi chạy seed: ảnh sản phẩm mẫu là file tĩnh của storefront và được lưu bằng URL đầy đủ. Danh mục, sản phẩm, giá và tồn kho do seed tạo là **dữ liệu mẫu**, thay bằng hàng thật trước khi bán.

Migration bật Row Level Security cho mọi bảng và thu hồi quyền của `anon`/`authenticated`, nên Data API của Supabase (anon key) không đọc được dữ liệu. Kiểm tra lại ở **Advisors → Security**. Chi tiết: [security.md](security.md).

### 3. Deploy API lên Vercel
```bash
vercel login
cd apps/api
vercel link            # tạo project mới, ví dụ "b2b-api"; Root Directory = apps/api
vercel env add ...     # hoặc nhập trên dashboard, xem bảng dưới
vercel --prod
```
Cấu hình build nằm sẵn trong [apps/api/vercel.json](../apps/api/vercel.json): cài đặt từ gốc monorepo, build bằng turbo, mọi request được chuyển vào function `api/index.js` (NestJS), và có cron hằng ngày cho lịch đăng bài.

Biến môi trường (Project → Settings → Environment Variables):

| Biến | Giá trị |
|---|---|
| `ENABLE_EXPERIMENTAL_COREPACK` | `1` (Vercel dùng đúng pnpm 12 theo `packageManager`) |
| `NODE_ENV` | `production` |
| `DATABASE_URL` | chuỗi *Transaction pooler* (port 6543) |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | chuỗi ngẫu nhiên ≥ 32 ký tự (`openssl rand -base64 48`) |
| `ENCRYPTION_KEY` | `openssl rand -base64 32` |
| `CORS_ORIGINS` | `https://<web>.vercel.app,https://<admin>.netlify.app` |
| `WEB_URL` / `ADMIN_URL` | URL storefront / admin (dùng trong email, link báo giá) |
| `TRUST_PROXY` | `true` (request đi qua proxy của frontend) |
| `CRON_SECRET` | chuỗi ngẫu nhiên ≥ 16 ký tự (Vercel Cron tự gửi kèm) |
| `S3_ENDPOINT` | `https://<ref>.storage.supabase.co/storage/v1/s3` |
| `S3_REGION` | region của project, ví dụ `ap-southeast-1` |
| `S3_BUCKET` | `b2b-media` |
| `S3_ACCESS_KEY` / `S3_SECRET_KEY` | key S3 của Supabase |
| `S3_PUBLIC_URL` | `https://<ref>.supabase.co/storage/v1/object/public/b2b-media` |
| `SMTP_*` | tuỳ chọn – nếu không cấu hình, email gửi lỗi sẽ chỉ ghi log, không làm hỏng đơn hàng |
| `TELEGRAM_BOT_TOKEN` | tuỳ chọn – bot báo đơn hàng, xem [telegram-bot.md](telegram-bot.md) |
| `AI_PROVIDER` | `gemini` (miễn phí, hợp cho demo) hoặc `anthropic` (Claude) |
| `GEMINI_API_KEY` | khi dùng Gemini – tạo miễn phí tại https://aistudio.google.com/apikey |
| `ANTHROPIC_API_KEY` | khi dùng Claude |

Kiểm tra: `https://<api>.vercel.app/api/v1/health` trả `{"status":"ok","db":"up"}`.

### Giới hạn của bản demo
- **Cron**: gói Vercel Hobby chỉ cho chạy cron 1 lần/ngày → bài đăng hẹn giờ được đăng trễ tối đa 1 ngày (nút "Đăng ngay" vẫn hoạt động tức thì). Gói Pro cho chạy mỗi phút: đổi `schedule` trong `vercel.json` thành `* * * * *`.
- **Quảng cáo**: cron đồng bộ số liệu quảng cáo cũng chỉ chạy 1 lần/ngày trên gói Hobby (nút "Cập nhật số liệu" trong admin vẫn lấy ngay). Việc chạy/tạm dừng chiến dịch không phụ thuộc cron.
- **Upload ảnh** tối đa ~4 MB/ảnh (giới hạn body của Vercel Functions).
- `TRUST_PROXY=true` lấy IP khách từ `X-Forwarded-For` để giới hạn tần suất; header này có thể bị giả mạo, chấp nhận được cho demo. Bản chạy thật trên VPS đặt API sau Caddy nên an toàn hơn.
- Lần gọi đầu sau một thời gian không dùng sẽ chậm vài giây (cold start).

---

## B. Chạy thật: VPS + Docker Compose

Yêu cầu: VPS Ubuntu 2 vCPU / 4 GB RAM trở lên, Docker + Compose plugin, 2 tên miền (storefront, admin) đã trỏ A record về IP VPS.

```bash
git clone https://github.com/locphamxuan/Web_MiiPham_BEEE.git
git clone https://github.com/locphamxuan/Web_MiiPham_FEEE.git
cd Web_MiiPham_BEEE
cp infra/.env.prod.example infra/.env.prod                         # điền domain, mật khẩu, secret, APP_DB_PASSWORD, BACKUP_PASSPHRASE
cp infra/seaweedfs/s3.prod.example.json infra/seaweedfs/s3.prod.json  # đổi access/secret key cho khớp .env.prod
docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod up -d --build
# Lần đầu: tạo role + tài khoản owner (+ dữ liệu mẫu)
docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod exec \
  -e SEED_OWNER_EMAIL=owner@congty.vn -e SEED_OWNER_PASSWORD='...' api node_modules/.bin/tsx prisma/seed.ts
```

Thành phần: `postgres`, `storage` (SeaweedFS S3), `api` (tự chạy `prisma migrate deploy` bằng tài khoản chủ DB, còn khi chạy dùng role quyền tối thiểu `b2b_app`), `web`, `admin`, `caddy` (HTTPS Let's Encrypt tự động; ảnh phục vụ tại `https://<web-domain>/media/...`), `backup`.

Cập nhật phiên bản: `git pull` ở cả 2 repo rồi chạy lại lệnh `up -d --build`.

**Nâng cấp từ bản trước khi có `b2b_app`** (volume Postgres đã có dữ liệu nên script init không tự chạy): thêm `APP_DB_PASSWORD` vào `infra/.env.prod`, rồi
```bash
docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod up -d postgres
docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod exec postgres sh /docker-entrypoint-initdb.d/10-app-role.sh
docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod up -d --build
```

### Sao lưu & khôi phục
- Lần đầu trên VPS tạo thư mục backup cho user `postgres` (uid 70) mà service `backup` dùng (không chạy bằng root): `sudo install -d -o 70 -g 70 -m 700 backups`.
- Service `backup` chạy `pg_dump` lúc khởi động và **mỗi ngày 02:00 (giờ VN)** vào thư mục `backups/`, giữ `BACKUP_RETENTION_DAYS` ngày (mặc định 14).
- Có `BACKUP_PASSPHRASE` thì file được mã hoá AES-256 (`*.dump.enc`). Lưu passphrase ngoài VPS: mất passphrase là mất backup.
- Sao lưu thủ công: `docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod exec backup sh /scripts/backup.sh`
- Khôi phục (ghi đè dữ liệu hiện tại, script hỏi xác nhận): `sh infra/scripts/restore.sh backups/b2b-<thời-điểm>.dump.enc` (file `.enc` được giải mã bằng `BACKUP_PASSPHRASE` trong `.env.prod`)
- Nên chép thư mục `backups/` sang nơi khác (Google Drive, S3…) định kỳ, ví dụ bằng `rclone` trong crontab của VPS.
- Ảnh sản phẩm nằm trong volume `storagedata`; sao lưu bằng `docker run --rm -v b2b-cosmetics_storagedata:/data -v $PWD/backups:/out alpine tar czf /out/media-$(date +%F).tgz -C /data .`

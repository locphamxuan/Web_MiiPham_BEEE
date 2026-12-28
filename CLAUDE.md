# Project rules – B2B Cosmetics platform (Backend repo)

## Git workflow (mandatory)

- **Always create a new branch from `dev` before any change** – new feature, bug fix, refactor or config. Never commit directly to `main` or `dev`; merge via pull request (`feature → dev → main`).
  - Naming: `feat/<short-name>`, `fix/<short-name>`, `chore/<short-name>`, `refactor/<short-name>`, `docs/<short-name>`.
- **Split commits by context** – one logical change per commit (e.g. schema/migration, backend module, UI, tests, config). Never one giant commit.
- Commit messages: English, concise, Conventional Commits style (`feat(api): ...`, `fix(web): ...`).
- **No co-author lines and no AI/tool attribution** in commit messages or PR descriptions – authorship stays with the repository owner.
- **Commit and push on your own once the work is verified** – no need to ask first. Author is the repository owner only: no `Co-Authored-By`, no AI/tool attribution.
- **Verify thoroughly before every commit**: typecheck, unit tests, e2e tests (backend) and build must pass; remove temporary files and dead code.
- **CI must be green**: reproduce the CI job from a clean checkout (fresh `pnpm install --frozen-lockfile`, no local `.env`/`node_modules`), e.g. in a `node:22` container, because a warm machine hides missing build-script approvals and env leaks. After pushing, check the GitHub Actions run for the pushed commit and fix any failure immediately.
- **SonarQube (SonarCloud) quality gate must pass** – project key `locphamxuan_Web_MiiPham_BEEE`; it is a required check (Render's `checksPass` waits for it too). Before pushing, scan locally with SonarQube (`docker run sonarqube:community` + `sonarsource/sonar-scanner-cli`) and fix what it reports; after pushing, read the gate via `https://sonarcloud.io/api/qualitygates/project_status?projectKey=locphamxuan_Web_MiiPham_BEEE&pullRequest=<n>` and fix any failure immediately.
- **Quality and security are mandatory, not optional**: no new bugs, vulnerabilities or security hotspots; duplicated lines on new code < 3% (share code instead of copying – in the frontend repo put code used by both apps in `packages/ui`); props are `Readonly<>`; no nested ternaries or nested template literals; no `async` without `await`; cognitive complexity ≤ 15; interactive elements are real `<button>`/`<a>` (keyboard accessible); promises are awaited or handled; pin GitHub Actions to commit SHAs; containers run as non-root. Never edit applied Prisma migrations to silence Sonar.
- **Always remove dead code** in the same change: unused files, exports, imports, variables, props, CSS and commented-out code. Leave the tree with nothing the build does not use.
- New dependencies with install scripts must be added to `allowBuilds` in `pnpm-workspace.yaml` (pnpm 12 fails the install otherwise).

## Stack & layout

- Monorepo: pnpm workspaces + Turborepo. Node ≥ 22, TypeScript 6 (TS 7 lacks the compiler API that tsup/Nest/vitest tooling needs).
- `apps/api` – NestJS 12 (**ESM only**: relative imports need the `.js` suffix), Prisma 7 + PostgreSQL, Vitest (+SWC) tests.
- `packages/shared` – zod schemas, status enums, state machines, permissions, pricing helpers. **The same package is copied in the frontend repo (`Web_MiiPham_FEEE`)** – any change here must be mirrored there in the same release.
- Frontend (storefront + admin, Next.js) lives in the separate repo `Web_MiiPham_FEEE`; both call this API through a same-origin `/api/v1` rewrite.
- `infra/` – dev compose (Postgres, SeaweedFS S3, Mailpit) and production compose for a VPS (Caddy, backups). Deployment guide: `docs/deployment.md` (demo: API on Vercel + Supabase).

## Business rules to preserve

- Prices/totals are always computed server-side (`resolveUnitPrice`). Customers can buy from one unit (no MOQ); wholesale prices are the quantity tiers (BR-03).
- Store APIs use explicit whitelist mappers – never expose cost prices, suppliers, exact stock or internal notes (BR-05).
- Orders and RFQ→order conversion run in a transaction and snapshot name/SKU/qty/price (BR-08); stock rows are locked in id order.
- Soft delete business data (BR-09); audit price, permission, order status and marketing changes (BR-10).
- AI content is a draft until a person with `marketing.approve` approves it; only `confirmedClaims` may be used (BR-11/12).
- For PATCH bodies use `toPatch(schema)`, never `schema.partial()` (zod would re-apply defaults and wipe omitted fields).

## Security rules

- Every migration that creates a table must also `ALTER TABLE "<Table>" ENABLE ROW LEVEL SECURITY;` (keeps the Supabase Data API locked out; `test/security.e2e.spec.ts` fails otherwise).
- The API runs as the least-privilege role `b2b_app` in production: never rely on DDL at runtime, and never update/delete `AuditLog` or `StatusHistory`.
- Password changes/resets must set `passwordChangedAt` and revoke refresh tokens. See `docs/security.md`.

# Build context: repository root (docker build -f apps/api/Dockerfile .)
FROM node:22-bookworm-slim AS build
RUN corepack enable
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile \
 && pnpm turbo run build --filter=@b2b/api

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /repo
# Full workspace incl. Prisma CLI so the container can run `prisma migrate deploy` on start.
COPY --from=build /repo /repo
WORKDIR /repo/apps/api
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD node -e "fetch('http://localhost:4000/api/v1/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Migrations run as the schema owner (MIGRATION_DATABASE_URL) when given; the app itself uses DATABASE_URL.
CMD ["sh", "-c", "DATABASE_URL=\"${MIGRATION_DATABASE_URL:-$DATABASE_URL}\" node_modules/.bin/prisma migrate deploy && node dist/main.js"]

# pg_dump/pg_restore + openssl for encrypted backups.
FROM postgres:16-alpine
RUN apk add --no-cache openssl
# Never run as root: the "postgres" user (uid 70) owns the mounted backups/ directory (see docs/deployment.md).
USER postgres

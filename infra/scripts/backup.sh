#!/bin/sh
# One PostgreSQL backup (custom format, compressed) + retention cleanup.
# Env: PGHOST PGUSER PGPASSWORD PGDATABASE, BACKUP_DIR (default ./backups), BACKUP_RETENTION_DAYS (default 14),
#      BACKUP_PASSPHRASE (optional): when set, the dump is encrypted with AES-256 (openssl, PBKDF2) → *.dump.enc
set -eu
umask 077
dir="${BACKUP_DIR:-./backups}"
keep="${BACKUP_RETENTION_DAYS:-14}"
mkdir -p "$dir"
file="$dir/${PGDATABASE}-$(date -u +%Y%m%dT%H%M%SZ).dump"
if [ -n "${BACKUP_PASSPHRASE:-}" ]; then
  file="$file.enc"
  pg_dump --format=custom --no-owner | openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:BACKUP_PASSPHRASE -out "$file.partial"
else
  pg_dump --format=custom --no-owner --file="$file.partial"
fi
mv "$file.partial" "$file"
echo "backup written: $file ($(du -h "$file" | cut -f1))"
find "$dir" \( -name "${PGDATABASE}-*.dump" -o -name "${PGDATABASE}-*.dump.enc" \) -type f -mtime +"$keep" -print -delete

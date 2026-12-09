#!/bin/sh
# One PostgreSQL backup (custom format, compressed) + retention cleanup.
# Env: PGHOST PGUSER PGPASSWORD PGDATABASE, BACKUP_DIR (default ./backups), BACKUP_RETENTION_DAYS (default 14)
set -eu
dir="${BACKUP_DIR:-./backups}"
keep="${BACKUP_RETENTION_DAYS:-14}"
mkdir -p "$dir"
file="$dir/${PGDATABASE}-$(date -u +%Y%m%dT%H%M%SZ).dump"
pg_dump --format=custom --no-owner --file="$file.partial"
mv "$file.partial" "$file"
echo "backup written: $file ($(du -h "$file" | cut -f1))"
find "$dir" -name "${PGDATABASE}-*.dump" -type f -mtime +"$keep" -print -delete

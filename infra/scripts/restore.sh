#!/bin/sh
# Restore a backup into the running prod stack. DESTRUCTIVE: replaces the current database contents.
# Usage (from repo root): sh infra/scripts/restore.sh backups/b2b-20261209T190000Z.dump[.enc]
# Encrypted *.enc files are decrypted inside the backup container with BACKUP_PASSPHRASE from infra/.env.prod.
set -eu
file="${1:?usage: restore.sh <dump-file>}"
[ -f "$file" ] || { echo "not found: $file" >&2; exit 1; }
compose="docker compose -f infra/docker-compose.prod.yml --env-file infra/.env.prod"
printf 'This will OVERWRITE the database with %s. Type "restore" to continue: ' "$file"
read -r answer
[ "$answer" = "restore" ] || { echo "aborted"; exit 1; }
$compose stop api
# shellcheck disable=SC2016
restore='pg_restore --clean --if-exists --no-owner -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
case "$file" in
  *.enc)
    # shellcheck disable=SC2016
    $compose run --rm -T --no-deps --entrypoint sh backup -c 'openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:BACKUP_PASSPHRASE' < "$file" \
      | $compose exec -T postgres sh -c "$restore"
    ;;
  *) $compose exec -T postgres sh -c "$restore" < "$file" ;;
esac
$compose start api
echo "restore finished"

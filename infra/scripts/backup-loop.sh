#!/bin/sh
# Runs inside the "backup" service: one backup at start, then every day at ~02:00 (container TZ = UTC → 19:00 UTC = 02:00 ICT).
set -eu
sh /scripts/backup.sh
while true; do
  now=$(date -u +%s)
  next=$(date -u -d "$(date -u +%Y-%m-%d) 19:00:00" +%s 2>/dev/null || echo $((now + 86400)))
  [ "$next" -le "$now" ] && next=$((next + 86400))
  sleep $((next - now))
  sh /scripts/backup.sh || echo "backup failed" >&2
done

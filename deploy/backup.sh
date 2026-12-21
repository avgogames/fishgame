#!/bin/sh
# Writes backups/fishtank-<timestamp>.tar.gz (database snapshot + all drawings).
# Safe while running. Schedule daily with cron, e.g.:
#   15 3 * * * cd /opt/fishtank && ./deploy/backup.sh >> backups/backup.log 2>&1
set -eu
cd "$(dirname "$0")/.."
mkdir -p backups
FILE="backups/fishtank-$(date +%Y%m%d-%H%M%S).tar.gz"
docker compose exec -T app sh -c \
  'node --disable-warning=ExperimentalWarning scripts/backup.js >&2 && tar czf - -C /app/data backups/latest.db images' > "$FILE"
echo "Saved $FILE ($(du -h "$FILE" | cut -f1))"
# Keep the 14 most recent backups.
ls -1t backups/fishtank-*.tar.gz | tail -n +15 | xargs -r rm --

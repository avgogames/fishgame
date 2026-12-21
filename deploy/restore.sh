#!/bin/sh
# Restores a backup made by backup.sh, replacing the current tank. Usage: ./deploy/restore.sh backups/fishtank-XXXX.tar.gz
set -eu
cd "$(dirname "$0")/.."
[ $# -eq 1 ] && [ -f "$1" ] || { echo "Usage: $0 backups/fishtank-<timestamp>.tar.gz"; exit 1; }
printf 'This REPLACES all current tank data with %s. Type "restore" to continue: ' "$1"
read -r answer
[ "$answer" = "restore" ] || { echo "Cancelled."; exit 1; }
docker compose stop app
docker compose run --rm --no-deps -T app sh -c \
  'cd /app/data && tar xzf - && mv backups/latest.db fishtank.db && rm -f fishtank.db-wal fishtank.db-shm' < "$1"
docker compose start app
echo "Restored from $1"

#!/bin/sh
# Deploy a new version: back up, rebuild, restart. Database migrations run on start.
set -eu
cd "$(dirname "$0")/.."
./deploy/backup.sh
docker compose up -d --build
docker compose ps

#!/bin/sh
# One-time setup on a fresh server (Docker + Docker Compose required).
# Creates .env with strong random secrets, then builds and starts FishTank behind HTTPS.
set -eu
cd "$(dirname "$0")/.."

command -v docker >/dev/null || { echo "Docker is not installed: https://docs.docker.com/engine/install/"; exit 1; }
docker compose version >/dev/null 2>&1 || { echo "Docker Compose v2 is required (docker compose ...)"; exit 1; }

rand() { od -An -N"$1" -tx1 /dev/urandom | tr -d ' \n'; }

if [ ! -f .env ]; then
  printf 'Domain for FishTank (DNS must already point here), e.g. fishtank.example.com: '
  read -r DOMAIN
  [ -n "$DOMAIN" ] || { echo "A domain is required for HTTPS."; exit 1; }
  sed -e "s|^DOMAIN=.*|DOMAIN=$DOMAIN|" \
      -e "s|^COOKIE_SECRET=.*|COOKIE_SECRET=$(rand 32)|" \
      -e "s|^ADMIN_TOKEN=.*|ADMIN_TOKEN=$(rand 24)|" \
      .env.example > .env
  chmod 600 .env
  echo "Created .env (secrets generated). Your admin token is in .env as ADMIN_TOKEN."
else
  echo ".env already exists, keeping it."
fi

docker compose up -d --build
echo
echo "Waiting for the app to report healthy..."
for i in $(seq 1 30); do
  if docker compose exec -T app wget -qO- http://127.0.0.1:3000/api/health >/dev/null 2>&1; then
    echo "FishTank is up: https://$(grep '^DOMAIN=' .env | cut -d= -f2)"
    exit 0
  fi
  sleep 2
done
echo "The app did not become healthy. Check: docker compose logs app"
exit 1

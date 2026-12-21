#!/bin/sh
# Builds dist/fishtank-<version>.tar.gz: everything needed to deploy, nothing local
# (no node_modules, database, drawings or secrets). Prints its SHA-256.
set -eu
cd "$(dirname "$0")/.."
VERSION=$(node -p "require('./package.json').version")
NAME="fishtank-$VERSION"
rm -rf "dist/$NAME" && mkdir -p "dist/$NAME"
cp -R package.json package-lock.json README.md DEPLOY.md Dockerfile .dockerignore docker-compose.yml .env.example \
      server public scripts deploy test "dist/$NAME/"
chmod +x "dist/$NAME"/deploy/*.sh
tar czf "dist/$NAME.tar.gz" -C dist "$NAME"
rm -rf "dist/$NAME"
( cd dist && sha256sum "$NAME.tar.gz" > "$NAME.tar.gz.sha256" )
echo "Built dist/$NAME.tar.gz ($(du -h "dist/$NAME.tar.gz" | cut -f1))"
cat "dist/$NAME.tar.gz.sha256"

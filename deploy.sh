#!/usr/bin/env bash
# Builds the frontend, rsyncs both frontend and backend to the VPS, then
# rebuilds/restarts the backend container there. Run from the repo root.
#
#   VPS_HOST=jan@your-vps ./deploy.sh
set -euo pipefail

: "${VPS_HOST:?Set VPS_HOST, e.g. VPS_HOST=jan@your-vps ./deploy.sh}"

BACKEND_DIR="/home/jan/docker/services/gymtrackerv2"
WWW_DIR="/home/jan/docker/data/gymtrackerv2/www"

cd "$(dirname "$0")"

echo "==> Building frontend"
npm run build

echo "==> Syncing frontend to $VPS_HOST:$WWW_DIR"
ssh "$VPS_HOST" "mkdir -p '$WWW_DIR'"
rsync -av --delete dist/ "$VPS_HOST:$WWW_DIR/"

echo "==> Syncing backend to $VPS_HOST:$BACKEND_DIR"
ssh "$VPS_HOST" "mkdir -p '$BACKEND_DIR'"
rsync -av --delete \
  --exclude target \
  --exclude .env \
  backend/ "$VPS_HOST:$BACKEND_DIR/"

echo "==> Building and restarting backend on $VPS_HOST"
ssh "$VPS_HOST" "cd '$BACKEND_DIR' && docker compose -f docker-compose.prod.yml up -d --build"

echo "==> Done. If the nginx config changed, reload it manually (see deploy/DEPLOY.md)."

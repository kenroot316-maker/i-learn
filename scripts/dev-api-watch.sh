#!/usr/bin/env bash
# AASS API watch-mode restarter (OOM-safe: capped heap, fully detached).
# Usage: bash scripts/dev-api-watch.sh   — safe to re-run; kills stale instances first.
cd /home/z/my-project/apps/api || exit 1
pkill -f "nest start --watch" 2>/dev/null; sleep 1
pkill -f "dist/src/main.js" 2>/dev/null; sleep 1
DATABASE_URL='postgresql://aass_app:aass_app_pw@127.0.0.1:5432/aass?schema=public' \
JWT_SECRET='dev-secret-change-me' CORS_ORIGIN='http://localhost:3000' PAYMENTS_MOCK='true' \
NODE_OPTIONS='--max-old-space-size=1024' \
setsid nohup node node_modules/.bin/nest start --watch > /tmp/api-watch.log 2>&1 < /dev/null &
disown
echo "API watch launched (log: /tmp/api-watch.log)"

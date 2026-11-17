#!/usr/bin/env bash
# AASS web dev restarter (OOM-safe: capped heap, fully detached).
# Usage: bash scripts/dev-web.sh   — safe to re-run; kills stale instances first.
cd /home/z/my-project/apps/web || exit 1
pkill -f "next dev -p 3000" 2>/dev/null; sleep 1
NODE_OPTIONS='--max-old-space-size=768' \
setsid nohup node node_modules/.bin/next dev -p 3000 > /tmp/web-dev.log 2>&1 < /dev/null &
disown
echo "Web dev launched (log: /tmp/web-dev.log)"

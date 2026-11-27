#!/usr/bin/env bash
set -euo pipefail

if [ -z "\${PGDATA:-}" ] || [ -z "\${PG_BIN_DIR:-}" ]; then
  echo "No temporary PostgreSQL instance was registered for cleanup."
  exit 0
fi

case "$PGDATA" in
  "\${RUNNER_TEMP:?RUNNER_TEMP must be set}"/ilearn-postgres-*)
    ;;
  *)
    echo "Refusing to remove a PostgreSQL data directory outside this run's RUNNER_TEMP: $PGDATA" >&2
    exit 1
    ;;
esac

if [ -x "$PG_BIN_DIR/pg_ctl" ] && [ -d "$PGDATA" ]; then
  "$PG_BIN_DIR/pg_ctl" --pgdata="$PGDATA" --mode=fast --wait stop || true
  rm -rf -- "$PGDATA"
  echo "Stopped and removed disposable PostgreSQL data directory."
fi

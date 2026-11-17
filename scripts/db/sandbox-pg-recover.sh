#!/usr/bin/env bash
# Sandbox Postgres recovery — one command after a sandbox reboot.
#
# The sandbox VM wipes everything except the project directory. The API expects
# Postgres at postgresql://aass_app:aass_app_pw@127.0.0.1:5432/aass (see
# scripts/dev.mjs LOCAL_PG) with binaries at /home/z/pg. This script restores
# that install from scratch (or resumes a half-done install — every step is
# idempotent). AFTER it finishes, the database is EMPTY: re-run
#   npm run db:push -w apps/api && npm run db:seed -w apps/api && npm run db:rls
# then touch apps/api/src/main.ts so `nest start --watch` reboots onto the DB.
#
# Usage:  bash scripts/db/sandbox-pg-recover.sh
set -euo pipefail

PG_HOME=/home/z/pg
PG_VERSION=16.4.0
JAR_URL="https://repo1.maven.org/maven2/io/zonky/test/postgres/embedded-postgres-binaries-linux-amd64/${PG_VERSION}/embedded-postgres-binaries-linux-amd64-${PG_VERSION}.jar"

log() { echo "[pg-recover] $*"; }

# 1. Binaries (zonky txz ships initdb/pg_ctl/postgres — no psql).
if [ ! -x "$PG_HOME/bin/pg_ctl" ]; then
  log "downloading portable Postgres ${PG_VERSION}…"
  mkdir -p "$PG_HOME"
  curl -sL --max-time 180 -o /tmp/pg.jar "$JAR_URL"
  (cd /tmp && python3 -c "import zipfile; zipfile.ZipFile('pg.jar').extract('postgres-linux-x86_64.txz')")
  tar -xJf /tmp/postgres-linux-x86_64.txz -C "$PG_HOME"
  chmod +x "$PG_HOME/bin/"*
  log "binaries installed at $PG_HOME"
else
  log "binaries present, skipping download"
fi

# 2. psql shim (no client in the zonky bundle; db:rls needs one).
if [ ! -x "$PG_HOME/bin/psql" ] || ! cmp -s "$(dirname "$0")/psql-shim.mjs" "$PG_HOME/bin/psql" 2>/dev/null; then
  cp "$(dirname "$0")/psql-shim.mjs" "$PG_HOME/bin/psql"
  chmod +x "$PG_HOME/bin/psql"
  log "psql shim installed"
fi

# 3. Cluster + server.
if [ ! -f "$PG_HOME/data/PG_VERSION" ]; then
  log "initializing cluster (trust auth, sandbox-local)…"
  "$PG_HOME/bin/initdb" -D "$PG_HOME/data" -U aass_owner -A trust -E UTF8 >/dev/null
fi
if ! "$PG_HOME/bin/pg_ctl" -D "$PG_HOME/data" status >/dev/null 2>&1; then
  "$PG_HOME/bin/pg_ctl" -D "$PG_HOME/data" -o "-p 5432 -k /tmp" -l "$PG_HOME/pg.log" start
  log "server started on 127.0.0.1:5432"
else
  log "server already running"
fi

# 4. Role + database (skip if they exist).
"$PG_HOME/bin/psql" -h 127.0.0.1 -p 5432 -U aass_owner -d postgres -tAc \
  "SELECT 1 FROM pg_roles WHERE rolname='aass_app'" | grep -q 1 || \
  "$PG_HOME/bin/psql" -h 127.0.0.1 -p 5432 -U aass_owner -d postgres -c \
  "CREATE USER aass_app WITH PASSWORD 'aass_app_pw';" >/dev/null
"$PG_HOME/bin/psql" -h 127.0.0.1 -p 5432 -U aass_owner -d postgres -tAc \
  "SELECT 1 FROM pg_database WHERE datname='aass'" | grep -q 1 || \
  "$PG_HOME/bin/psql" -h 127.0.0.1 -p 5432 -U aass_owner -d postgres -c \
  "CREATE DATABASE aass OWNER aass_app;" >/dev/null
log "role aass_app + database aass ready"

cat <<'EOF'
[pg-recover] DONE — now rebuild schema + demo data (database is empty):
  cd /home/z/my-project
  export DATABASE_URL='postgresql://aass_app:aass_app_pw@127.0.0.1:5432/aass?schema=public'
  npm run db:push -w apps/api          # (or: bunx prisma db push from apps/api)
  npm run db:seed -w apps/api
  PSQL_BIN=/home/z/pg/bin/psql npm run db:rls
  touch apps/api/src/main.ts           # nudges nest --watch onto the DB
[pg-recover] Logins: student/faculty/parent @aass.local — password ChangeMe_123
EOF

#!/usr/bin/env bash
set -euo pipefail

DB_NAME="\${CI_POSTGRES_DB:-ilearn_test}"
PG_VERSION="17.10.0"
PYTHON_BIN="\${PYTHON_BIN:-python3}"
PY_TARGET="\${RUNNER_TEMP:?RUNNER_TEMP must be set}/celerp-postgres-python"
PGDATA="\${RUNNER_TEMP}/ilearn-postgres-\${GITHUB_RUN_ID:-local}-\${GITHUB_RUN_ATTEMPT:-1}"
PG_LOG="\${RUNNER_TEMP}/ilearn-postgres-\${GITHUB_RUN_ID:-local}.log"

if ! command -v "$PYTHON_BIN" >/dev/null 2>&1; then
  echo "python3 is required to bootstrap the pinned user-space PostgreSQL distribution." >&2
  exit 1
fi

if ! "$PYTHON_BIN" -m pip --version >/dev/null 2>&1; then
  echo "Bootstrapping pip in the runner user's home directory."
  curl --fail --location --silent --show-error https://bootstrap.pypa.io/get-pip.py \
    --output "\${RUNNER_TEMP}/get-pip.py"
  "$PYTHON_BIN" "\${RUNNER_TEMP}/get-pip.py" --user --break-system-packages
fi

"$PYTHON_BIN" -m pip install \
  --disable-pip-version-check \
  --no-warn-script-location \
  --break-system-packages \
  --target "$PY_TARGET" \
  "celerp-postgres==\${PG_VERSION}"

export PYTHONPATH="$PY_TARGET\${PYTHONPATH:+:$PYTHONPATH}"
PG_BIN_DIR="$("$PYTHON_BIN" -c 'from celerp_postgres import bin_dir; print(bin_dir())')"
PG_INSTALL_DIR="$(dirname "$PG_BIN_DIR")"
export LD_LIBRARY_PATH="$PG_INSTALL_DIR/lib\${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"

for binary in initdb pg_ctl createdb psql pg_isready; do
  if [ ! -x "$PG_BIN_DIR/$binary" ]; then
    echo "Pinned PostgreSQL distribution is missing executable: $PG_BIN_DIR/$binary" >&2
    exit 1
  fi
done

if [ -e "$PGDATA" ]; then
  echo "Refusing to overwrite an existing temporary PostgreSQL data directory: $PGDATA" >&2
  exit 1
fi
mkdir -p "$PGDATA"

"$PG_BIN_DIR/initdb" \
  --pgdata="$PGDATA" \
  --username=postgres \
  --auth-local=trust \
  --auth-host=trust \
  --encoding=UTF8 \
  --locale-provider=libc \
  --no-sync

"$PG_BIN_DIR/pg_ctl" \
  --pgdata="$PGDATA" \
  --log="$PG_LOG" \
  --options="-c listen_addresses=127.0.0.1 -c port=5432 -c max_connections=80 -c shared_buffers=128MB" \
  --wait \
  start

"$PG_BIN_DIR/createdb" --host=127.0.0.1 --port=5432 --username=postgres "$DB_NAME"
"$PG_BIN_DIR/pg_isready" --host=127.0.0.1 --port=5432 --username=postgres --dbname="$DB_NAME"

{
  echo "PG_BIN_DIR=$PG_BIN_DIR"
  echo "PG_INSTALL_DIR=$PG_INSTALL_DIR"
  echo "PSQL_BIN=$PG_BIN_DIR/psql"
  echo "PSQL=$PG_BIN_DIR/psql"
  echo "PGDATA=$PGDATA"
  echo "PGPASSWORD=postgres"
  echo "PGUSER=postgres"
  echo "PGHOST=127.0.0.1"
  echo "PGPORT=5432"
  echo "PGDATABASE=$DB_NAME"
  echo "LD_LIBRARY_PATH=$LD_LIBRARY_PATH"
} >> "$GITHUB_ENV"
echo "$PG_BIN_DIR" >> "$GITHUB_PATH"

{
  echo "## Disposable PostgreSQL started"
  echo
  echo "- PostgreSQL version: $("$PG_BIN_DIR/postgres" --version)"
  echo "- Database: \`$DB_NAME\`"
  echo "- Host binding: \`127.0.0.1:5432\`"
  echo "- Data directory: temporary runner storage"
  echo "- Authentication: local CI-only trust; no network exposure"
  echo
} >> "$GITHUB_STEP_SUMMARY"

echo "Started isolated PostgreSQL $("$PG_BIN_DIR/postgres" --version) for database $DB_NAME."

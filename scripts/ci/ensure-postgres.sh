#!/usr/bin/env bash
# Reuse a verified PostgreSQL 17 toolchain across self-hosted runner jobs.
# The runner's HOME cache is persistent; disposable database files stay in RUNNER_TEMP.
set -euo pipefail

VERSION="17.10.0"
CACHE_ROOT="${HOME}/.cache/i-learn/ci/postgres"
PG_CACHE_DIR="${CACHE_ROOT}/${VERSION}"
mkdir -p "$CACHE_ROOT"

cache_is_valid() {
  PYTHONPATH="$PG_CACHE_DIR${PYTHONPATH:+:$PYTHONPATH}" python3 - "$VERSION" <<'PY'
import os
import sys
from pathlib import Path
from celerp_postgres import POSTGRES_VERSION, bin_dir

expected = sys.argv[1]
root = Path(bin_dir())
required = ("initdb", "pg_ctl", "createdb", "pg_isready", "psql")
if POSTGRES_VERSION != expected:
    raise SystemExit(1)
if not all((root / name).is_file() and os.access(root / name, os.X_OK) for name in required):
    raise SystemExit(1)
PY
}

if cache_is_valid; then
  echo "PostgreSQL $VERSION cache hit: reusing $PG_CACHE_DIR"
else
  echo "PostgreSQL $VERSION cache miss: downloading the pinned binary wheel once."
  INSTALL_TMP="$(mktemp -d "$CACHE_ROOT/.install-${VERSION}.XXXXXX")"
  cleanup() { rm -rf -- "$INSTALL_TMP"; }
  trap cleanup EXIT

  python3 -m pip install \
    --disable-pip-version-check \
    --no-warn-script-location \
    --break-system-packages \
    --only-binary=:all: \
    --target "$INSTALL_TMP" \
    "celerp-postgres==$VERSION"

  PYTHONPATH="$INSTALL_TMP${PYTHONPATH:+:$PYTHONPATH}" python3 - "$VERSION" <<'PY'
import os
import sys
from pathlib import Path
from celerp_postgres import POSTGRES_VERSION, bin_dir

expected = sys.argv[1]
root = Path(bin_dir())
required = ("initdb", "pg_ctl", "createdb", "pg_isready", "psql")
if POSTGRES_VERSION != expected or not all(
    (root / name).is_file() and os.access(root / name, os.X_OK)
    for name in required
):
    raise SystemExit("The downloaded PostgreSQL toolchain failed verification.")
PY

  # Replace only this versioned toolchain cache; no database data lives here.
  rm -rf -- "$PG_CACHE_DIR"
  mv "$INSTALL_TMP" "$PG_CACHE_DIR"
  trap - EXIT
  echo "PostgreSQL $VERSION installed and verified in the persistent runner cache."
fi

PG_BIN_DIR="$(PYTHONPATH="$PG_CACHE_DIR${PYTHONPATH:+:$PYTHONPATH}" python3 -c 'from celerp_postgres import bin_dir; print(bin_dir())')"
PG_INSTALL_DIR="$(dirname "$PG_BIN_DIR")"

{
  echo "PYTHONPATH=$PG_CACHE_DIR${PYTHONPATH:+:$PYTHONPATH}"
  echo "PG_BIN_DIR=$PG_BIN_DIR"
  echo "PG_INSTALL_DIR=$PG_INSTALL_DIR"
  echo "LD_LIBRARY_PATH=$PG_INSTALL_DIR/lib${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}"
} >> "$GITHUB_ENV"

echo "$PG_BIN_DIR" >> "$GITHUB_PATH"
echo "Using PostgreSQL $VERSION from $PG_BIN_DIR"

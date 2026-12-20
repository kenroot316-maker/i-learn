#!/bin/bash
# ============================================================
# i-learn Self-Hosted Runner Setup Script
# Repository: kenroot316-maker/i-learn
# Purpose: Register an ephemeral cloud sandbox as a GitHub
#          Actions self-hosted runner. Re-runnable every session
#          because the sandbox resets (runner config is ephemeral).
#
# Usage:
#   bash scripts/runner-setup.sh <REGISTRATION_TOKEN>
#   RUNNER_TOKEN=<token> bash scripts/runner-setup.sh
#
# Token source (valid for 1 hour):
#   https://github.com/kenroot316-maker/i-learn/settings/actions/runners/new
#   -> Linux / x64 -> copy the token from the config.sh command
#
# Automation alternative (no manual token steps ever again):
#   With a fine-grained PAT with Administration write access, mint
#   tokens on demand:
#     curl -X POST \
#       -H "Authorization: Bearer <PAT>" \
#       -H "Accept: application/vnd.github+json" \
#       https://api.github.com/repos/kenroot316-maker/i-learn/actions/runners/registration-token
# ============================================================
set -euo pipefail

REPO_URL="https://github.com/kenroot316-maker/i-learn"
RUNNER_DIR="${RUNNER_DIR:-$HOME/actions-runner}"
RUNNER_NAME="${RUNNER_NAME:-zai-sandbox-runner}"
RUNNER_VERSION="2.339.1" # GitHub enforces a minimum runner version at dispatch time — a too-old binary registers but never receives jobs (observed 2026-12-20 with 2.329.0; 2.339.1 dispatches).

TOKEN="${RUNNER_TOKEN:-${1:-}}"
if [ -z "$TOKEN" ]; then
  echo "ERROR: No registration token provided."
  echo "Get one at: ${REPO_URL}/settings/actions/runners/new"
  exit 1
fi

# 1. Ensure runner binary is present (download if sandbox was reset)
if [ ! -f "$RUNNER_DIR/config.sh" ]; then
  echo "[setup] Runner binary missing - downloading v$RUNNER_VERSION..."
  mkdir -p "$RUNNER_DIR" && cd "$RUNNER_DIR"
  curl -fsSL -o actions-runner-linux-x64.tar.gz -L \
    "https://github.com/actions/runner/releases/download/v${RUNNER_VERSION}/actions-runner-linux-x64-${RUNNER_VERSION}.tar.gz"
  tar xzf ./actions-runner-linux-x64.tar.gz
  rm -f actions-runner-linux-x64.tar.gz
fi

cd "$RUNNER_DIR"

# 2. Deconfigure any stale config from a previous session
if [ -f ".runner" ]; then
  echo "[setup] Stale runner config found - removing..."
  ./config.sh remove --token "$TOKEN" || true
  rm -f .runner .credentials .credentials.rsaparams .settings
fi

# 3. Configure the runner. Default: PERSISTENT (stays registered across
#    jobs within a session). Set RUNNER_EPHEMERAL=1 to auto-remove after
#    one job. Stale entries from reset sandboxes are cleaned separately
#    by scripts/runner-cleanup.sh.
EPHEMERAL_FLAG=""
if [ -n "${RUNNER_EPHEMERAL:-}" ]; then
  EPHEMERAL_FLAG="--ephemeral"
  echo "[setup] Ephemeral mode requested."
else
  echo "[setup] Persistent mode (default)."
fi
./config.sh \
  --url "$REPO_URL" \
  --token "$TOKEN" \
  --name "$RUNNER_NAME" \
  --labels "self-hosted,zai-sandbox,Linux,X64" \
  --work "_work" \
  $EPHEMERAL_FLAG \
  --unattended \
  --replace

echo "[setup] Runner configured successfully."

# 4. Start the runner in background and report status
if [ -n "${RUNNER_FOREGROUND:-}" ]; then
  exec ./run.sh
else
  nohup ./run.sh > "$HOME/runner.log" 2>&1 &
  echo "[setup] Runner started (PID $!). Log: $HOME/runner.log"
  sleep 3
  if [ -f "$HOME/runner.log" ]; then
    tail -5 "$HOME/runner.log"
  fi
  echo "[setup] Verify at: ${REPO_URL}/settings/actions/runners"
  echo "[setup] Smoke test: run the 'Self-hosted runner verification'"
  echo "        workflow (.github/workflows/self-hosted-runner.yml)"
fi

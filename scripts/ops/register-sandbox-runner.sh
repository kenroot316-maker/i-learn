#!/usr/bin/env bash
# Register this sandbox as a GitHub self-hosted runner for kenroot316-maker/i-learn.
#
# The sandbox VM wipes everything outside the project directory on reset, so:
#   1. The runner binaries at /home/z/actions-runner must be re-downloaded —
#      this script does it automatically when missing.
#   2. The registration token is EPHEMERAL (valid ~1 hour). Get a fresh one at:
#      https://github.com/kenroot316-maker/i-learn/settings/actions/runners
#      -> "New self-hosted runner" -> copy the token from the configure command.
#
# Usage:  AASS_RUNNER_TOKEN=XXXXXXXX ./scripts/ops/register-sandbox-runner.sh
#
# The runner stays online only while the sandbox session is alive. When the
# session stops, GitHub shows the runner as "Offline" and queued self-hosted
# jobs wait for the next session (re-run this script) or fall back to hosted
# runners if the workflow allows it.
set -euo pipefail

REPO_URL="https://github.com/kenroot316-maker/i-learn"
RUNNER_HOME=/home/z/actions-runner
RUNNER_VERSION=2.326.0
TOKEN="${AASS_RUNNER_TOKEN:-}"
RUNNER_NAME="${AASS_RUNNER_NAME:-zai-sandbox-$(hostname)}"
LABELS="${AASS_RUNNER_LABELS:-self-hosted,linux,x64,sandbox}"

log() { echo "[runner] $*"; }

if [ -z "$TOKEN" ]; then
  echo "ERROR: set AASS_RUNNER_TOKEN (repo Settings -> Actions -> Runners -> New self-hosted runner)."
  exit 1
fi

# 1. Binaries (idempotent — re-download after a sandbox reset).
if [ ! -x "$RUNNER_HOME/config.sh" ]; then
  log "downloading actions-runner-linux-x64 v${RUNNER_VERSION}…"
  mkdir -p "$RUNNER_HOME"
  curl -sL --max-time 540 -o /tmp/actions-runner.tar.gz \
    "https://github.com/actions/runner/releases/download/v${RUNNER_VERSION}/actions-runner-linux-x64-${RUNNER_VERSION}.tar.gz"
  tar -xzf /tmp/actions-runner.tar.gz -C "$RUNNER_HOME"
  log "binaries extracted to $RUNNER_HOME"
fi

# 2. Configure (replace any stale registration of the same name).
cd "$RUNNER_HOME"
if [ -f ".runner" ]; then
  log "runner already configured — de-registering stale copy first"
  ./config.sh remove --token "$TOKEN" --url "$REPO_URL" || true
fi
log "configuring runner '$RUNNER_NAME' with labels: $LABELS"
./config.sh --url "$REPO_URL" --token "$TOKEN" --name "$RUNNER_NAME" \
  --labels "$LABELS" --unattended --replace --work /home/z/actions-runner/_work

# 3. Run (foreground; wrap with setsid for background sessions).
log "starting runner listener…"
exec ./run.sh

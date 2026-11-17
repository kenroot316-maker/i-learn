#!/bin/sh
# ============================================================================
# AASS WEB — Vercel deploy kit (POSIX sh; works in Git Bash / WSL on Windows).
#
# Usage:  scripts/deploy/vercel-web.sh <deploy|env|logs|ls> [args]
#
#   deploy        Link (once) and deploy apps/web to production.
#   env           Push env vars from .env.vercel.aass-web to Vercel
#                 (production + build-time NEXT_PUBLIC_*).
#   logs [url]    Stream logs for the production deployment (default: the
#                 project's production domain).
#   ls            List recent deployments of the project.
#
# Auth: VERCEL_TOKEN env var, or you are prompted once per run.
#       Create a token at https://vercel.com/account/tokens (scope: the team).
#
# Env source file: .env.vercel.aass-web at the REPO ROOT (override with
# ENV_FILE=…). Copy scripts/deploy/env.production.example, fill in real values,
# and NEVER commit it — .gitignore already excludes .env.vercel.*.
#
# IMPORTANT: NEXT_PUBLIC_API_URL is baked into the client bundle at BUILD time,
# so run `env` (then `deploy`) whenever it changes.
#
# The script never inlines secret values: values are read from the file and
# piped straight into `vercel env add`; nothing is echoed back.
#
# See DEPLOY.md at the repo root for the full walk-through.
# ============================================================================
set -eu

PROJECT="aass-web"
APP_DIR="apps/web"

usage() {
  sed -n '3,24p' "$0" | sed 's/^# \{0,1\}//'
  exit 1
}

# --- locate the repo root (script may be called from anywhere) --------------
dir=$PWD
while [ "$dir" != "/" ]; do
  if [ -f "$dir/package.json" ] && [ -d "$dir/scripts/deploy" ]; then
    ROOT=$dir
    break
  fi
  dir=$(dirname "$dir")
done
if [ "${ROOT:-}" = "" ]; then
  echo "error: run this from inside the AASS repository." >&2
  exit 1
fi

require_token() {
  if [ -z "${VERCEL_TOKEN:-}" ]; then
    printf 'VERCEL_TOKEN not set. Paste a Vercel token (https://vercel.com/account/tokens): '
    read -r VERCEL_TOKEN
  fi
  [ -n "$VERCEL_TOKEN" ] || { echo "error: no token given." >&2; exit 1; }
}

# All project-scoped commands run from the app dir so .vercel/project.json
# (written by `link`) selects the right Vercel project.
vc() {
  (cd "$ROOT/$APP_DIR" && npx --yes vercel@latest "$@" --token "$VERCEL_TOKEN")
}

ENV_FILE=${ENV_FILE:-"$ROOT/.env.vercel.$PROJECT"}

cmd=${1:-deploy}
case "$cmd" in
  deploy)
    require_token
    echo "==> linking $APP_DIR as project '$PROJECT' (idempotent)"
    vc link --yes --project "$PROJECT"
    if [ -f "$ENV_FILE" ]; then
      echo "note: $ENV_FILE exists — run '$0 env' first if its values changed."
    fi
    echo "==> deploying $APP_DIR → production"
    vc deploy --prod --yes
    echo "==> done. Verify: open https://$PROJECT.vercel.app and sign in."
    ;;

  env)
    require_token
    if [ ! -f "$ENV_FILE" ]; then
      echo "error: $ENV_FILE not found." >&2
      echo "       cp scripts/deploy/env.production.example $ENV_FILE  # then fill it in" >&2
      exit 1
    fi
    echo "==> linking $APP_DIR as project '$PROJECT' (idempotent)"
    vc link --yes --project "$PROJECT"
    echo "==> pushing env vars from $(basename "$ENV_FILE") (production)"
    tmp=$(mktemp)
    tr -d '\r' < "$ENV_FILE" > "$tmp"
    pushed=0
    while IFS= read -r line || [ -n "$line" ]; do
      case "$line" in ''|\#*) continue ;; esac
      case "$line" in 'export '*) line=${line#export } ;; esac
      key=${line%%=*}
      [ -n "$key" ] || continue
      # Only KEY=VALUE lines with safe key characters; comments handled above.
      case "$key" in *[!A-Za-z0-9_]*) continue ;; esac
      value=${line#*=}
      case "$value" in
        \"*\") value=${value#\"}; value=${value%\"} ;;
        \'*\') value=${value#\'}; value=${value%\'} ;;
      esac
      # Remove-then-add keeps the push idempotent without interactive prompts.
      (cd "$ROOT/$APP_DIR" && npx --yes vercel@latest env rm "$key" production --yes \
        --token "$VERCEL_TOKEN" >/dev/null 2>&1) || true
      printf '%s' "$value" | vc env add "$key" production >/dev/null
      echo "    ✓ $key"
      pushed=$((pushed + 1))
    done < "$tmp"
    rm -f "$tmp"
    echo "==> $pushed variable(s) pushed. Redeploy for them to take effect."
    ;;

  logs)
    require_token
    target=${2:-https://$PROJECT.vercel.app}
    echo "==> logs for $target"
    vc logs "$target"
    ;;

  ls|list)
    require_token
    vc ls "$PROJECT"
    ;;

  *)
    usage
    ;;
esac

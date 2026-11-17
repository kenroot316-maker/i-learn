#!/bin/sh
# ============================================================================
# AASS — pre-release gate: run everything cheap that can stop a bad deploy
# BEFORE the Vercel token comes out of the drawer.
#
# Usage:  scripts/deploy/prerelease-check.sh [--fast]
#
#   --fast    Skip the API jest suite (keeps syntax checks + typechecks +
#             secret guards — use when you only touched scripts/docs).
#
# What it runs, in order:
#   1. bash -n        every shell script under scripts/ (syntax only)
#   2. node --check   every scripts/**/*.mjs and scripts/*.js (syntax only)
#   3. build @aass/shared, then tsc --noEmit for apps/api and apps/web
#                     (skipped with a warning when node_modules is absent)
#   4. npm test for apps/api (jest) — skipped by --fast or missing node_modules
#   5. secret guards over the .env.vercel.* env files (the filled-in copies of
#      scripts/deploy/env.production.example):
#        FAIL  if `dev-secret-change-me` appears   (the dev JWT secret)
#        WARN  if `ChangeMe_123` appears           (the seeded demo password)
#        WARN  if a secret still carries a ROTATE/placeholder value
#        FAIL  if an env file is not gitignored (it would be committable)
#      Values are NEVER printed — only the file, line number and KEY name.
#
# Exit codes: 0 = GO, 1 = NO-GO (at least one FAIL). Warnings never flip the
# verdict, but they are loud because deploy day is a bad time for surprises.
#
# POSIX sh (dash/ash/busybox/Git Bash safe); no dependencies beyond node/npm.
# ============================================================================
set -eu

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

FAST=0
for a in "$@"; do
  case "$a" in
    --fast) FAST=1 ;;
    -h|--help) sed -n '3,32p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "error: unknown flag $a" >&2; exit 2 ;;
  esac
done

PASS=0
FAIL=0
WARN=0
if [ -t 1 ]; then
  C_PASS='\033[32m'; C_FAIL='\033[31m'; C_WARN='\033[33m'; C_SKIP='\033[36m'; C_RESET='\033[0m'
else
  C_PASS=''; C_FAIL=''; C_WARN=''; C_SKIP=''; C_RESET=''
fi

ok()   { printf "  ${C_PASS}PASS${C_RESET}  %s\n" "$1"; PASS=$((PASS + 1)); return 0; }
no()   { printf "  ${C_FAIL}FAIL${C_RESET}  %s\n" "$1"; if [ $# -gt 1 ]; then printf "        %s\n" "$2"; fi; FAIL=$((FAIL + 1)); return 0; }
warn() { printf "  ${C_WARN}WARN${C_RESET}  %s\n" "$1"; if [ $# -gt 1 ]; then printf "        %s\n" "$2"; fi; WARN=$((WARN + 1)); return 0; }
skip() { printf "  ${C_SKIP}SKIP${C_RESET}  %s\n" "$1"; return 0; }

TMP=$(mktemp)
trap 'rm -f "$TMP"' EXIT

echo "prerelease-check — $ROOT"

# --- 1. bash -n over every shell script --------------------------------------
echo "==> 1/5 shell syntax (bash -n)"
find "$ROOT/scripts" -name '*.sh' -type f > "$TMP"
sh_count=0
sh_failed=0
while IFS= read -r f; do
  sh_count=$((sh_count + 1))
  if bash -n "$f" 2> "$TMP.err"; then
    ok "$(basename "$f")"
  else
    sh_failed=1
    no "$(basename "$f")" "$(tr '\n' ' ' < "$TMP.err")"
  fi
done < "$TMP"
rm -f "$TMP.err"
if [ "$sh_count" -eq 0 ]; then
  warn "no .sh files found under scripts/ — nothing to check"
fi

# --- 2. node --check over every mjs/js script --------------------------------
echo "==> 2/5 node syntax (node --check)"
find "$ROOT/scripts" -type f \( -name '*.mjs' -o -name '*.js' \) | grep -v node_modules > "$TMP"
js_count=0
while IFS= read -r f; do
  js_count=$((js_count + 1))
  if node --check "$f" 2> "$TMP.err"; then
    ok "$(basename "$f")"
  else
    no "$(basename "$f")" "$(tr '\n' ' ' < "$TMP.err")"
  fi
done < "$TMP"
rm -f "$TMP.err"

# --- 3. typecheck both apps (needs node_modules) -----------------------------
echo "==> 3/5 typecheck (tsc --noEmit)"
if [ ! -d "$ROOT/node_modules/typescript" ]; then
  warn "node_modules missing — typecheck and tests SKIPPED" \
       "run: npm install   (a prerelease gate without a typecheck is weaker than GO implies)"
else
  # shared dist/ is gitignored; rebuild it so tsc resolves @aass/shared types.
  if node "$ROOT/scripts/build-shared.js"; then
    ok "built @aass/shared (dist/)"
  else
    no "build @aass/shared" "scripts/build-shared.js failed — apps cannot resolve the workspace package"
  fi
  if (cd "$ROOT" && npm run --silent typecheck -w apps/api > "$TMP.log" 2>&1); then
    ok "apps/api tsc --noEmit"
  else
    no "apps/api tsc --noEmit" "$(tail -n 8 "$TMP.log" | tr '\n' ' ')"
  fi
  if (cd "$ROOT" && npm run --silent typecheck -w apps/web > "$TMP.log" 2>&1); then
    ok "apps/web tsc --noEmit"
  else
    no "apps/web tsc --noEmit" "$(tail -n 8 "$TMP.log" | tr '\n' ' ')"
  fi
fi

# --- 4. API unit tests --------------------------------------------------------
echo "==> 4/5 API unit tests (jest)"
if [ "$FAST" -eq 1 ]; then
  skip "--fast: jest skipped by request"
elif [ ! -d "$ROOT/node_modules/typescript" ]; then
  skip "node_modules missing — jest skipped"
else
  if (cd "$ROOT" && npm run --silent test -w apps/api > "$TMP.log" 2>&1); then
    ok "apps/api jest suite"
  else
    no "apps/api jest suite" "$(tail -n 12 "$TMP.log" | tr '\n' ' ')"
  fi
fi

# --- 5. secret guards over .env.vercel.* -------------------------------------
echo "==> 5/5 secret guards (.env.vercel.*)"
env_found=0
for envfile in "$ROOT"/.env.vercel.*; do
  [ -f "$envfile" ] || continue
  env_found=1
  name=$(basename "$envfile")

  # A filled env file must never be committable — .gitignore covers it, but
  # verify rather than trust (a rename past the pattern would leak secrets).
  if command -v git > /dev/null 2>&1 && git -C "$ROOT" rev-parse --is-inside-work-tree > /dev/null 2>&1; then
    if git -C "$ROOT" check-ignore -q "$envfile"; then
      ok "$name is gitignored"
    else
      no "$name is NOT gitignored" "add it to .gitignore before it can be committed"
    fi
  fi

  # Hard failure: the dev JWT secret anywhere in a production env file.
  if grep -q 'dev-secret-change-me' "$envfile" 2>/dev/null; then
    no "$name contains the DEV JWT secret (dev-secret-change-me)" \
       "generate a fresh secret: node -e \"console.log(require('crypto').randomBytes(48).toString('base64url'))\""
    grep -n 'dev-secret-change-me' "$envfile" | cut -d= -f1 | while IFS= read -r line; do
      printf "        %s:%s (value not shown)\n" "$name" "$line"
    done
  fi

  # Warning only: the seeded demo password (it is public by design, but it
  # must not be what production logins use).
  if grep -q 'ChangeMe_123' "$envfile" 2>/dev/null; then
    warn "$name mentions ChangeMe_123 (seed/demo password)" \
         "fine for a demo deployment; before real student data lands, rotate every seeded password (DEPLOY.md §6)"
  fi

  # Warning only: placeholder markers left inside secret values.
  if grep -E '^(JWT_SECRET|MEDIA_SIGNING_SECRET|ADMISSIONS_IP_SECRET|DATABASE_URL)=.*(ROTATE|change-me|your-)' "$envfile" > /dev/null 2>&1; then
    warn "$name still contains a ROTATE/placeholder secret value" \
         "generate fresh values (see scripts/deploy/env.production.example header) and re-run the env push"
    grep -E '^(JWT_SECRET|MEDIA_SIGNING_SECRET|ADMISSIONS_IP_SECRET|DATABASE_URL)=.*(ROTATE|change-me|your-)' "$envfile" | cut -d= -f1 | while IFS= read -r key; do
      printf "        %s: key %s (value not shown)\n" "$name" "$key"
    done
  fi
done
if [ "$env_found" -eq 0 ]; then
  warn "no .env.vercel.* files found — nothing to guard" \
       "deploy day needs them: cp scripts/deploy/env.production.example .env.vercel.aass-api (and .aass-web), then fill in"
fi

# --- verdict ------------------------------------------------------------------
echo ""
echo "summary: $PASS pass · $WARN warn · $FAIL fail"
if [ "$FAIL" -gt 0 ]; then
  printf "${C_FAIL}PRERELEASE: NO-GO${C_RESET}\n"
  echo "fix the failures above before running the deploy runbook (NEXT-STEPS.md, 'Deploy day runbook')."
  exit 1
fi
printf "${C_PASS}PRERELEASE: GO${C_RESET}\n"
if [ "$WARN" -gt 0 ]; then
  echo "warnings above are not blockers — read them before deploy day."
fi
echo "next: NEXT-STEPS.md → 'Deploy day runbook' (schema on Neon → env push → deploy → verify-deployment)."
exit 0

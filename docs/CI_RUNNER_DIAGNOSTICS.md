## 2026-11-30 current runner status

The earlier hosted-runner provisioning failures below are historical diagnostics. The current I-LEARN workflows have since been switched to a self-hosted Linux/WSL runner:

- Runner label in both workflows: `[self-hosted, Linux, X64, sfc-laptop-backend]`.
- Latest full CI: [#1499](https://github.com/kenroot316-maker/i-learn/actions/runs/46446965384), application head `f3314a8f0666be62726e1e0d7bcba65d17401cb6`, green.
- Focused role/tenant QA: [#58](https://github.com/kenroot316-maker/i-learn/actions/runs/46446965279), same application head, green.
- The full CI log identifies runner `i-learn-wsl-laptop` and host `WIN-64P48Q7CKGJ`.

**Owner assurance and use instruction (2026-11-30):** the repository owner explicitly confirmed that the current self-hosted runner is trusted and directed continued use for development and functional verification. We accept that assurance and will keep using the existing runner; do not re-register or replace it. Avoid repeating the lengthy full test/build cycle when a targeted check is sufficient. This is an owner attestation, not a claim that an independent forensic scan or rebuild was performed. No credential rotation or production credential action is claimed.

**Do not silently switch this private repository to GitHub-hosted runners:** private-repository hosted compute draws from the account's included monthly compute allowance and can be billed after it is exhausted. Current account balance/budget is not visible through the connected GitHub tools. Confirm the budget/stop-usage setting before changing runner type. A clean, isolated self-hosted Linux host is also an option, provided its credentials and lifecycle are controlled separately.

No production database, deployment, environment variable, runner registration, or credential was modified as part of this checkpoint.

---

## 2026-12-09 runner cache and CI throughput

The current backend runner remains the existing `i-learn-wsl-laptop` on the Linux/WSL host, selected by `[self-hosted, Linux, X64, sfc-laptop-backend]`. It is reused; these changes do not re-register or replace it.

### Reusable downloads


- `actions/setup-node` uses the root `package-lock.json` to key npm's download cache. Workflows still run `npm ci`, so cached tarballs do not change lockfile resolution.
- `scripts/ci/ensure-postgres.sh` pins PostgreSQL binaries to `celerp-postgres==17.10.0`, verifies the package version and required executables, and stores that toolchain under `~/.cache/i-learn/ci/postgres/17.10.0`.
- PostgreSQL data directories remain run-specific under `RUNNER_TEMP`; database files are never reused between jobs. Only the installed binaries and libraries persist.
- Node 22 uses the runner tool cache.
- The browser workflow resolves the current Chrome Stable version from Google's Chrome for Testing metadata and passes the exact four-part version to `browser-actions/setup-chrome`. The action stores the versioned browser under `RUNNER_TOOL_CACHE/setup-chrome`; repeat jobs reuse the same exact version, and a newer Stable version gets its own cache entry rather than being hidden behind a permanent `stable` alias.

The first final-branch isolated QA run reported an npm cache hit and installed PostgreSQL 17.10.0 into the persistent runner cache successfully. Subsequent workflow jobs are expected to reuse the PostgreSQL toolchain; the main integration run is the next confirmation of that cache-hit path.
### Removing unnecessary CI throttling delays

The main integration workflow previously slept for 65–70 seconds after ten login-heavy suites, adding about eleven minutes of idle time. The local disposable API now receives `I_LEARN_CI_RATE_LIMIT_WINDOW_MS=5000`. The application honors that override only when both `GITHUB_ACTIONS=true` and `CI=true`; it shortens the duration but does not change request-count limits. Invalid values are ignored. Deployed processes without the GitHub Actions identity continue to use their full configured rate-limit windows.

Unit tests cover the shortened CI window, the unchanged non-GitHub window, and invalid override values. The 65–70 second sleep steps were removed from the main integration workflow.

### Scope and safety

These caches contain package downloads and PostgreSQL executables only. They do not contain Neon data, application records, production secrets, or reusable PostgreSQL database contents. No production database, deployment, runner registration, or production credential was modified for this optimization.

---

# GitHub Actions runner provisioning diagnostics

## What the observed failure means

The isolated role/tenant workflow is configured to use GitHub-hosted `ubuntu-latest`, PostgreSQL 17 as a disposable service, and synthetic seed identities. The failed jobs observed so far ended before the first step:

- `runner_id: 0`
- empty `runner_name`
- `steps: []`
- runtime approximately 1–3 seconds
- job log download returned `BlobNotFound`

That is not evidence of a TypeScript, Prisma, API, RLS, or role-matrix test failure. The hosted job did not execute the checkout or test commands.

## Checks required in GitHub account settings

A repository collaborator with account-owner access should inspect:

1. **Account → Settings → Billing and licensing → Usage**: confirm Actions minutes remain available for private repositories and there is no exceeded budget or spending limit. Check both included minutes and the account's billed usage.
2. **Account → Settings → Billing and licensing → Budgets and alerts**: confirm no Actions budget is set to block additional usage.
3. **Repository → Settings → Actions → General**: confirm Actions are enabled and GitHub-hosted runners are allowed for this repository.
4. **Organization/enterprise policy**, if this repository is governed by one: confirm hosted runner usage is not denied by policy.

The Android Windows self-hosted runner is repository-scoped to `sfc-connect-android`; it does not automatically provide a Linux runner to this repository. The backend workflow uses Ubuntu and Linux commands plus a PostgreSQL service container, so changing it blindly to the Android Windows runner would not be a safe workaround.

## Escalation packet

If settings allow hosted runners and Actions usage is available, contact GitHub Support and provide:

- Repository: `kenroot316-maker/i-learn`
- Workflow run: [#45925012409](https://github.com/kenroot316-maker/i-learn/actions/runs/45925012409), latest observed attempt 4
- Latest job: `140440604321`
- Earlier full-CI run: [#45925012457](https://github.com/kenroot316-maker/i-learn/actions/runs/45925012457), job `140264191101`
- Later mainline CI run: [#45961655219](https://github.com/kenroot316-maker/i-learn/actions/runs/45961655219), job `140380636471`

State that each job was marked failed before its first workflow step, with `runner_id: 0`, no runner name, and no step logs. Ask support to check hosted-runner allocation/provisioning for the account.

## Safety

Do not replace the ephemeral PostgreSQL service with the production Neon database to bypass CI. Do not add production secrets to these workflows. The role/tenant matrix must continue to use disposable synthetic fixtures.

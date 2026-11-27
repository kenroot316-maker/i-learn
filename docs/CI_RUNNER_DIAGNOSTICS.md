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

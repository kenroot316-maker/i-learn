# Self-Hosted Runner (zai-sandbox)

This repository uses an ephemeral cloud sandbox machine registered as a
GitHub Actions self-hosted runner named **`zai-sandbox-runner`** for CI,
work verification, and real-browser seeded testing.

## Why it is ephemeral

The sandbox resets after sessions stop, so the runner registration does not
survive. Everything needed to re-register is committed in this repo:

- `scripts/runner-setup.sh` - one-command (re)registration
- `.github/workflows/self-hosted-runner.yml` - manual smoke-test workflow

## Registering a fresh session

1. Open https://github.com/kenroot316-maker/i-learn/settings/actions/runners/new
2. Choose **Linux / x64** and copy the temporary registration token
   (starts with `A`, valid 1 hour).
3. Run:
   ```bash
   bash scripts/runner-setup.sh <REGISTRATION_TOKEN>
   ```
   The script downloads the runner binary if missing, removes stale config,
   registers with labels `self-hosted,zai-sandbox,Linux,X64`, sets
   `--ephemeral` (auto-removes after one job so reset sandboxes never leave
   zombie runner entries), and starts it in the background.
4. Verify at https://github.com/kenroot316-maker/i-learn/settings/actions/runners
   and run the **Self-hosted runner verification** workflow from the
   Actions tab.

## Fully automated registration (no manual token steps)

A fine-grained PAT with repository admin rights is stored in a private
`automation-secrets` repository (see that repo for retrieval). Then
registration tokens can be minted on demand:

```bash
curl -X POST \
  -H "Authorization: Bearer <PAT>" \
  -H "Accept: application/vnd.github+json" \
  https://api.github.com/repos/kenroot316-maker/i-learn/actions/runners/registration-token
```

## What runs on this runner

- CI work verification and typecheck/build probes
- Real-browser (Chrome/CDP) seeded end-to-end testing against seeded
  test-account data for the 11-role x 3-campus matrix
- Regression checks after each work plan implementation

The main CI pipeline remains on `ubuntu-latest` (see `.github/workflows/ci.yml`);
this runner supplements it.

#!/usr/bin/env node
'use strict';

/**
 * Builds @aass/shared (packages/shared → dist) from ANY working directory.
 *
 * WHY: packages/shared's `main` points at `dist/index.js`, and `dist/` is
 * GITIGNORED — so every git-based build (Vercel API project, Vercel web
 * project, CI on a fresh checkout) must run tsc in packages/shared BEFORE
 * anything resolves `@aass/shared`. The per-app build scripts therefore start
 * with `node ../../scripts/build-shared.js`:
 *
 *   apps/api/package.json  → "build": "node ../../scripts/build-shared.js && nest build"
 *   apps/web/package.json  → "build": "node ../../scripts/build-shared.js && next build"
 *
 * Running it twice is harmless (tsc is deterministic and the shared package is
 * tiny), so the root `npm run build` — which also builds shared first — needs
 * no coordination with these scripts.
 *
 * The script is CWD-AWARE: it locates the repo root from __dirname (never from
 * process.cwd()), so it behaves identically whether invoked from the repo root,
 * from apps/api (Vercel Root Directory), or from a nested shell.
 *
 * tsc is resolved as a JS FILE (node_modules/typescript/bin/tsc) and run with
 * the current `node` binary instead of shelling out to the platform-specific
 * `.bin` shim — identical behaviour on Linux CI, macOS and the team's Windows
 * machines (where .bin holds tsc.cmd).
 */

const { spawnSync } = require('node:child_process');
const path = require('node:path');

const repoRoot = path.resolve(__dirname, '..');
const sharedDir = path.join(repoRoot, 'packages', 'shared');

if (!require('node:fs').existsSync(path.join(sharedDir, 'tsconfig.json'))) {
  console.error('build-shared: cannot find packages/shared — run this from inside the AASS repo.');
  process.exit(1);
}

let tscJs;
try {
  // Walk node_modules from the repo root down to packages/shared.
  tscJs = require.resolve('typescript/bin/tsc', { paths: [repoRoot, sharedDir] });
} catch {
  console.error(
    'build-shared: TypeScript not found. Run `npm install` at the repo root first\n' +
      '  (typescript is a devDependency of the root and of both apps).'
  );
  process.exit(1);
}

const result = spawnSync(process.execPath, [tscJs, '-p', 'tsconfig.json'], {
  cwd: sharedDir,
  stdio: 'inherit',
});

if (result.error) {
  console.error(`build-shared: failed to spawn tsc: ${result.error.message}`);
  process.exit(1);
}

process.exit(result.status ?? 1);

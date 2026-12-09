---
name: kasakame-release
disable-model-invocation: true
description: Ordered multi-package release runbook (contracts, constants, SDK + consumer bump, CLI) and TestNet deployment ID fan-out.
---

# KasaKame release and TestNet deploy

Runbook for shipping `@kasakame/*` packages and updating TestNet deployment references. Workflow mechanics and OIDC setup details live in [`docs/ci.md`](../../../docs/ci.md); deployment setup order lives in [`docs/architecture.md#deployments`](../../../docs/architecture.md#deployments).

## Release order

Ship downstream packages only after upstream versions are live on npm:

1. `@kasakame/contracts` (`release-contracts.yml`)
2. `@kasakame/constants` (`release-constants.yml`)
3. `@kasakame/sdk` (`release-sdk.yml`)
4. **Consumer bump PR** (updates `projects/cli` and `projects/frontend` to the published SDK and contracts versions)
5. `@kasakame/cli` (`release-cli.yml`)

## Shared pre-release checks

- Every release workflow dispatches manually from `refs/heads/main`; `version` (no `v` prefix) must match the target `package.json`.
- Confirm the npm OIDC trusted publisher is configured on npmjs.com (owner `kasakame`, repo `kasakame`, matching workflow filename, no environment, **Allow npm publish** enabled). Unused configs expire after 2 days.
- Dispatch with `dry_run=true` first and verify green prep + tarball smoke before dispatching `dry_run=false`. Prereleases publish to `next`; finals publish to `latest`.

## 1. Contracts release and TestNet deploy

1. **Bump and verify:** update `projects/contracts/package.json` + lockfile, run `npm run build`, `npm run test:size`, `npm run test:measure`, `npm run test:integration`, and `npm run test:pack`. Record any size, MBR, fee, or opcode deltas in `docs/limits.md`.
2. **Release:** merge to `main`, dispatch `release-contracts.yml` (`dry_run=true`, then `dry_run=false`) to publish `@kasakame/contracts` and tag `contracts-v<version>`.
3. **TestNet deploy (when program hashes, sweep target, or refund window changed):**
   - Set `SWEEP_TARGET` explicitly in `projects/contracts/.env.testnet` (LocalNet defaults to deployer; TestNet requires an explicit address).
   - Deploy in order: `Registry` → `ClaimsVault` → `Registry.bindVault(vault)` → capture the manifest (Registry ID, Vault ID, Campaign hash, Vault hash, sweep target, refund window).
4. **TestNet ID fan-out:** update every pinned TestNet Registry/Vault ID across the repository in one follow-up PR:
   - `README.md`
   - `docs/cli.md`
   - `docs/sdk.md`
   - `projects/sdk/README.md`
   - `projects/cli/src/app/parse.ts`
   - `projects/cli/src/app/parse.spec.ts`
   - `projects/cli/src/app/usage.ts`
   - `projects/frontend/.env.testnet` (if tracked template/defaults changed)
   - *Done when:* `git grep` for the old TestNet app IDs returns zero matches.

## 2. Constants release

1. Edit `projects/constants/src/index.ts`, rebuild (`npm run build`), and commit `dist/` with `src/`.
2. Bump `projects/constants/package.json` + lockfile, run `format`, `lint`, `check-types`, `test:coverage`, and `test:pack`.
3. Merge to `main` and dispatch `release-constants.yml` (`dry_run=true`, then `dry_run=false`) before releasing the SDK or CLI.

## 3. SDK release and consumer bump PR

1. **Release PR:**
   - Bump `projects/sdk/package.json` + lockfile (and `@kasakame/contracts` / `@kasakame/constants` ranges if bumped).
   - Run `npm run spec:report && npm run spec:check`, `npm run test:coverage`, `npm run build`, and `npm run test:pack`.
   - Update `projects/sdk/README.md` and `docs/sdk.md` if public surface or peer ranges changed.
   - Merge to `main` and dispatch `release-sdk.yml` (`dry_run=true`, then `dry_run=false`).
2. **Consumer bump PR (after `@kasakame/sdk` is live on npm):**
   - Update `@kasakame/sdk` (and `@kasakame/contracts` devDependency in `projects/cli/package.json` when contracts bumped!) in `projects/cli/package.json` and `projects/frontend/package.json`, then regenerate both lockfiles.
   - Run full checks in both consumers (`format`, `lint`, `check-types`, `test:coverage`, `build`, plus `npm run test:pack` in `projects/cli`).
   - Update version references in `docs/ci.md` and `docs/sdk.md` if applicable.
   - *Done when:* `projects/cli` and `projects/frontend` pass against the published npm version with no `file:../sdk` link left in lockfiles.

## 4. CLI release

1. Confirm the consumer bump PR is merged to `main`.
2. Bump `projects/cli/package.json` + lockfile, run `format`, `lint`, `check-types`, `test:coverage`, `build`, and `npm run test:pack`.
3. Merge to `main` and dispatch `release-cli.yml` (`dry_run=true`, then `dry_run=false`).

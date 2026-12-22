---
name: kasakame-release
disable-model-invocation: true
description: Ordered multi-package release runbook (contracts, constants, SDK + consumer bump, CLI) and TestNet deployment ID fan-out.
---

# KasaKame release and TestNet deploy

Runbook for shipping `@kasakame/*` packages and updating TestNet deployment references. Workflow mechanics and OIDC setup details live in [`docs/ci.md`](../../../docs/ci.md); deployment setup order lives in [`docs/architecture.md#deployments`](../../../docs/architecture.md#deployments).

## Release order

Follow the canonical dependency chain in [`docs/architecture.md#package-dependency-graph`](../../../docs/architecture.md#package-dependency-graph). Ship downstream packages only after upstream versions are live on npm; resolve release debt by releasing upstream and landing the consumer bump PR rather than keeping local overrides:

1. `@kasakame/contracts` (`release-contracts.yml`)
2. `@kasakame/constants` (`release-constants.yml`)
3. **TestNet deploy and ID fan-out** (when program hashes, sweep target, or refund window changed)
4. `@kasakame/sdk` (`release-sdk.yml`) and **consumer bump PR** (`projects/cli`, `projects/frontend`, `projects/backend`, and `projects/utils` where applicable)
5. `@kasakame/cli` (`release-cli.yml`)
6. **Frontend deploy**

## Shared pre-release checks

- Every release workflow dispatches manually from `refs/heads/main`; `version` (no `v` prefix) must match the target `package.json`.
- Confirm the npm OIDC trusted publisher is configured on npmjs.com (owner `kasakame`, repo `kasakame`, matching workflow filename, no environment, **Allow npm publish** enabled). Unused configs expire after 2 days.
- Dispatch with `dry_run=true` first and verify green prep + tarball smoke before dispatching `dry_run=false`. Prereleases publish to `next`; finals publish to `latest`.

## 1. Contracts release

1. **Bump and verify:** update `projects/contracts/package.json` + lockfile, run `npm run build`, `npm run test:size`, `npm run test:measure`, `npm run test:integration`, and `npm run test:pack`. Record any size, MBR, fee, or opcode deltas in `docs/limits.md`.
2. **Release:** merge to `main`, dispatch `release-contracts.yml` (`dry_run=true`, then `dry_run=false`) to publish `@kasakame/contracts` and tag `contracts-v<version>`.

## 2. Constants release

1. Edit `projects/constants/src/index.ts`, rebuild (`npm run build`), and commit `dist/` with `src/`.
2. Bump `projects/constants/package.json` + lockfile, run `format`, `lint`, `check-types`, `test:coverage`, and `test:pack`.
3. Merge to `main` and dispatch `release-constants.yml` (`dry_run=true`, then `dry_run=false`) before releasing the SDK or CLI.

## 3. TestNet deploy and ID fan-out (when hashes or config change)

1. **TestNet deploy:**
   - Set `SWEEP_TARGET` explicitly in `projects/contracts/.env.testnet` (LocalNet defaults to deployer; TestNet requires an explicit address).
   - Deploy in order: `Registry` → `ClaimsVault` → `Registry.bindVault(vault)` → capture the manifest (Registry ID, Vault ID, Campaign hash, Vault hash, sweep target, refund window).
2. **TestNet ID fan-out:** update every pinned TestNet Registry/Vault ID across the repository in one follow-up PR:
   - `README.md`
   - `docs/cli.md`
   - `docs/sdk.md`
   - `projects/sdk/README.md`
   - `projects/cli/README.md`
   - `projects/cli/src/app/parse.ts`
   - `projects/cli/src/app/parse.spec.ts`
   - `projects/cli/src/app/usage.ts`
   - Keep `projects/frontend/.env.testnet.template` blank (`VITE_REGISTRY_APP_ID=` and `VITE_VAULT_APP_ID=` stay empty in git); update live IDs only in gitignored `projects/frontend/.env.testnet` and the hosting environment.
   - *Done when:* `git grep` for the old TestNet app IDs returns zero matches.

## 4. SDK release and consumer bump PR

1. **Release PR:**
   - Bump `projects/sdk/package.json` + lockfile (and the `@kasakame/constants` range if bumped).
   - Run `npm run spec:report && npm run spec:check`, `npm run test:coverage`, `npm run build`, and `npm run test:pack`.
   - Update `projects/sdk/README.md` and `docs/sdk.md` if the public surface or dependency ranges changed.
   - Merge to `main` and dispatch `release-sdk.yml` (`dry_run=true`, then `dry_run=false`).
2. **Consumer bump PR (after `@kasakame/sdk` is live on npm):**
   - Update `@kasakame/sdk` in `projects/cli/package.json`, `projects/frontend/package.json`, `projects/backend/package.json`, and `projects/utils/package.json` (devDependency); also update `@kasakame/constants` and devDependency `@kasakame/contracts` in `projects/cli/package.json` when bumped (`projects/frontend`, `projects/backend`, and `projects/utils` consume workspace `file:../constants`), then regenerate lockfiles.
   - Run full checks in affected consumers (`format`, `lint`, `check-types`, `test:coverage`; plus `build`, `db:migrate`, `db:check`, `spec:check`, and `test:integration` in `projects/backend`, `build` and `test:pack` in `projects/cli`, and `build:testnet` in `projects/frontend`).
   - Update version references in `docs/ci.md` and `docs/sdk.md` if applicable.
   - *Done when:* consumers pass against published npm versions with no `file:../sdk` link left in lockfiles.

## 5. CLI release

1. Confirm the consumer bump PR is merged to `main`.
2. Bump `projects/cli/package.json` + lockfile, run `format`, `lint`, `check-types`, `test:coverage`, `build`, and `npm run test:pack`.
3. Merge to `main` and dispatch `release-cli.yml` (`dry_run=true`, then `dry_run=false`).

## 6. Frontend deploy

1. Confirm the consumer bump PR is merged to `main` and the hosting environment holds the current TestNet Registry and ClaimsVault app IDs.
2. Build and deploy `projects/frontend` (`npm run build:testnet`).

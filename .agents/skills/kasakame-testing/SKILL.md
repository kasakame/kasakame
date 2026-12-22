---
name: kasakame-testing
description: Running, writing, or triaging KasaKame tests and verification lanes (offline coverage, Postgres-backed backend HTTP integration, LocalNet integration, contract size/opcode measure, SDK spec/pack checks).
---

# KasaKame testing

Full lane inventory lives in [`docs/testing.md`](../../../docs/testing.md); CI triggers live in [`docs/ci.md`](../../../docs/ci.md). Paths below are relative to the repository root.

## Choose the lane

| Package / lane | Commands | Requirements and gates |
| --- | --- | --- |
| Contracts offline | `cd projects/contracts && npm test` or `npm run test:coverage` | Node only. Runs `*.algo.spec.ts` + `test/formulas.spec.ts`; 100% lines/branches/functions. |
| Contracts LocalNet | `algokit localnet start`; `npm run build`; `npm run test:integration` | Docker + AlgoKit. Files `test/00`–`08` (sequential `--no-file-parallelism`); run whole file for `chain` tests. Also `npm run test:pack`. |
| Contracts size & opcodes | `npm run build`; `npm run test:size`; `npm run test:measure` | Requires compiled artifacts + LocalNet. Use `npm run test:measure:update` to refresh `test/utils/contract-opcodes.json`. |
| Contracts cap scale | `npm run test:cap:failed` / `test:cap:claimed` | CI `heavy-tests` workflow only (~5 h each); leave out of local runs. |
| SDK offline | `cd projects/sdk && npm run test:coverage && npm run spec:check && npm run test:pack` | Node only. 100% coverage on `src` (lines/branches/functions/statements) + committed `sdk-spec.yaml` + tarball smoke. |
| SDK LocalNet | `algokit localnet start`; `npm run test:integration` | Files `test/NN-*.test.ts`. For unreleased contracts: build `projects/contracts`, then `SDK_SPECS=local npm run codegen`. |
| Frontend | `cd projects/frontend && npm run test:coverage` | 100% coverage across `src/**/*.{ts,tsx}`. Verify bundle with `npm run build:localnet` or `npm run build:testnet`. |
| CLI | `cd projects/cli && npm run test:coverage && npm run build && npm run test:pack` | Offline 100% on `src`; LocalNet via `npm run test:integration` (set `CLI_SPECS=local` against unreleased contracts). |
| Backend | `cd projects/backend && npm run build && npm run db:migrate && npm run test:coverage && npm run spec:check`; `npm run db:check`; `npm run test:integration` | Postgres via `docker compose` and `projects/backend/.env` present; 100% coverage. `spec:check` verifies committed `openapi.yaml` (`npm run spec:report` regenerates it) and the frontend backend contract spec; `db:check` runs the full migration up/down/up round-trip against a throwaway database; `test:integration` rebuilds `dist/` and spawns it against migrated `kasakame_test` and a local fake Pinata. |
| Backend LocalNet | `cd projects/backend && npm run test:integration:localnet` | Docker + AlgoKit (`algokit localnet start`) + Postgres (`docker compose up -d`) + `projects/backend/.env`; deploys Registry/ClaimsVault from `@kasakame/contracts` (or `BACKEND_SPECS=local` after building contracts), drives real SDK lifecycles, and verifies catalog watcher indexing in Postgres (`BE-*` suite). |
| Utils & constants | `format`, `lint`, `check-types`, `test:coverage` (+ `build` & `test:pack` for constants) | 100% coverage for shared testing helpers, `program-hash`, `check-comments`, and `testing/claim-tree/reference.ts`. |

## Verification order

1. Run the narrowest failing or changed test first.
2. Run `npm run format`, `npm run lint`, `npm run check-types`, and the full package lane above.
3. Done when every relevant offline, LocalNet, spec, and pack check passes with zero debug logging left behind.

## Test naming and finding tests

- `*.spec.ts` / `*.spec.tsx` — offline unit specs colocated with source (`contract.algo.spec.ts` for contracts so Puya transforms them).
- `test/NN-*.test.ts` — sequential integration suites (LocalNet for contracts/SDK/CLI, built HTTP server for backend); backend LocalNet suites use `test/NN-*.localnet.test.ts`; `test/utils/` holds fixtures and helpers.
- Tags: `smoke`, `happy`, `bad`, `scale`. Contract integration titles start with a stable `CON-<NNN>` ID.

```bash
cd projects/contracts
npx vitest list test -t "CON-042"      # locate owning file
npx vitest run test -t "CON-042"       # run one isolated ("always") test
npx vitest run test/03-funding.test.ts # run whole file for "chain" tests
npx vitest run test --tags-filter="smoke"
```

## Contract change checklist

Apply this to **every** `*.algo.ts` edit, including style or lint refactors (even small refactors can change opcode headroom):

1. Run `npm run build` (enforces `--treat-warnings-as-errors`), `npm run test:size`, `npm run test:measure`, and `npm run test:integration`.
2. Cover every affected method × branch, including rejected paths with state-untouched assertions and ledger balance/MBR/fee checks.
3. Use `ClaimTreeOracle` (`@kasakame/utils/testing` reference) for root, `n`, `raised`, and vault totals instead of reimplementing tree math.
4. Update `test/utils/contract-budgets.ts`, `test/utils/contract-opcodes.json` (`test:measure:update`), and [`docs/limits.md`](../../../docs/limits.md) together whenever bytes, pages, schema, MBR, hash, or measured ops change.
5. Treat a program-hash change as a planned Registry + Vault deployment step, evaluated on measured user cost and opcode headroom.

## SDK surface and consumer checklist

Run these whenever modifying `projects/sdk/src/**` or public exports:

1. Regenerate and verify the pinned API spec: `npm run spec:report && npm run spec:check`.
2. Run `npm run test:coverage` (includes `spec/consumer-literals.spec.ts` and `spec/operation-contracts.spec.ts`) and `npm run test:pack`.
3. When testing unreleased SDK changes in `projects/frontend`, `projects/cli`, or `projects/backend`, run `npm install --no-save --install-links "file:../sdk"` in the consumer (and `LOCAL_SDK=true npm run test:pack` for CLI pack smoke), then restore via `npm ci` before finishing.

## LocalNet and failure triage

- Start LocalNet (`algokit localnet start`) and build contracts once before LocalNet suites; files run with `--no-file-parallelism` because time travel mutates chain time globally.
- Use `pledgeExtraFee` / `spendExtraFee` for inner-transaction headroom.
- Debug with `KASAKAME_TEST_LOG=info|debug` or `npm run test:integration:logs`; remove any temporary logging before finishing.
- If a `chain` test fails when run alone, run its whole file; if SDK integration fails, verify `SDK_SPECS=local npm run codegen` matches the built contracts.

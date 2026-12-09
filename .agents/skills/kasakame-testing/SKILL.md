---
name: kasakame-testing
description: Use when writing, changing, or running tests in the KasaKame repo (contracts, SDK, frontend, CLI, backend), or when verifying a KasaKame change. Knows the offline versus LocalNet lanes, coverage gates, test naming, and the commands to run.
---

# KasaKame Testing

Read `docs/testing.md` and the repository `AGENTS.md` before changing tests. Read `docs/ci.md` when the question is about CI lanes. Paths below are relative to the repository root.

## Choose the lane

| Change | Command | Needs |
| --- | --- | --- |
| Contract behavior, offline | `cd projects/contracts && npm test` or `npm run test:coverage` | Node only; no Docker or AlgoKit. Runs colocated `*.spec.ts` plus `test/formulas.spec.ts`; 100% coverage gate. |
| Contract behavior, LocalNet | `algokit localnet start`; `npm run build`; `npm run test:integration` | Docker + AlgoKit. Files `test/00`–`07`; run the whole file for `chain` tests. |
| Contract size and cost | `npm run build`; `npm run test:size`; `npm run test:measure` (report) | Compiled ARC-56 artifacts and a LocalNet report. Update `test/utils/contract-budgets.ts`, `test/utils/contract-opcodes.json`, and `docs/limits.md` when bytes, pages, schema, MBR, hash, or measured ops change. |
| Contract cap scale | `npm run test:cap:failed` / `test:cap:claimed` | CI `heavy-tests` only; about 5 hours each. Do not run locally. |
| SDK, offline | `cd projects/sdk && npm test` or `npm run test:coverage` | Node; 100% coverage on `src`. |
| SDK, LocalNet | `algokit localnet start`; `npm run test:integration` | Generated clients. Files are `test/NN-*.test.ts`; the `.integration` suffix is no longer used. For unreleased contracts: build `projects/contracts`, then `SDK_SPECS=local npm run codegen`. |
| Frontend | `cd projects/frontend && npm test` or `npm run test:coverage` | 100% coverage on components and utils. `npm run build:localnet` or `build:testnet` for the bundle. Browser E2E is planned, not implemented. |
| CLI | `cd projects/cli && npm run test:coverage` | Offline mocks for SDK and WalletConnect; 100% on `src`; `npm run build`. |
| Backend | `cd projects/backend && npm run db:migrate && npm run test:coverage` | Postgres via `docker compose`, `.env` present. |
| Utils and constants | `check-types`, `lint`, `format`, `test:coverage`; `build` for constants | 100% coverage for the shared testing helpers, program hash, and claim-tree reference. |

## Verification order

1. `format` → `lint` → `check-types` → the relevant test lane.
2. Run the narrowest relevant test first, then the full lane.
3. For contract changes also run `npm run build`, then `test:size`, `test:measure`, and the full LocalNet lane; record size/page/MBR/fee and opcode deltas. The cap-scale heavy lane runs in CI after the change.
4. Add or update tests in the same change set as the code.
5. Report the exact commands and results. Do not claim completion while a known check fails.

## Test naming

- `*.spec.ts` / `*.spec.tsx` — offline or unit tests, colocated with the source.
- `test/NN-*.test.ts` — LocalNet integration tests, numbered for path order. SDK files follow the same pattern; the `.integration` suffix is no longer used.
- `test/utils/` — fixtures and helpers; no test suffix.
- `contract.algo.spec.ts` must use the `.algo.spec.ts` suffix so the Puya transformer processes it. A plain `.spec.ts` fails at contract creation.

## LocalNet

- Start with `algokit localnet start`; build the contracts once before integration so the ARC-56 specs and clients exist.
- Integration files run sequentially with `--no-file-parallelism`; time travel applies to the whole chain.
- `chain` tests depend on earlier tests in the same file. Use `npx vitest list test -t "<ID>"` to find the file, then run the file.
- `always` tests can run alone with `npx vitest run test -t "<ID>"`.
- Logging: `KASAKAME_TEST_LOG=info|debug` or `npm run test:integration:logs`. Tests stay silent by default; remove `console.log` calls you add.
- Shared helpers: `@kasakame/utils/testing` (`deployPlatform`, `advanceTime`, balances) and `projects/contracts/test/utils/` (`deployStack`, `pledge`, `claimCampaign`, `ClaimTreeOracle`).
- Fees: use `pledgeExtraFee`/`spendExtraFee` for inner-transaction headroom, not fixed fees.
- The cap suites use `fast-pledge` and run only in the `heavy-tests` workflow.

## Find and run a test

```bash
cd projects/contracts
npx vitest list test -t "CON-042"      # which file owns the ID
npx vitest run test -t "CON-042"       # one always test
npx vitest run test/02-funding.test.ts # chain test: run the file
npx vitest run test --tags-filter="smoke"
```

Tags: `smoke`, `happy`, `bad`, `scale`. Every integration title starts with a stable `CON-<NNN>` ID.

## Contract changes

- Treat a contract change as a measured tradeoff, not a prohibited edit. Compare user cost (app MBR, box MBR, group fees) and opcode headroom; decide explicitly whether the gain justifies any increase.
- Cover every affected method × branch, including bad paths and state-untouched assertions.
- Assert the ledger: balances, MBR, fees, vault pool, and parked box MBR.
- Use the reference oracle for tree root, `n`, `raised`, and vault box totals; do not reimplement the math in the test.
- A contract size, schema, or hash change requires updating `test/utils/contract-budgets.ts` and `docs/limits.md` together. Measured opcode changes update `test/utils/contract-opcodes.json`.
- Before MainNet, a new Registry + Vault bundle, new constants, and a new SDK build are the normal path. A program-hash change is an expected deployment step; plan it, do not reject the change because of it.
- The offline suite runs the contract source directly; `npm run build` is only needed for the generated artifacts and `test:size`.

## Failure triage

- Confirm LocalNet is running and contracts were built.
- For SDK integration, confirm the generated clients match the target contracts.
- If a `chain` test fails alone, run its whole file.
- Use `KASAKAME_TEST_LOG=debug` for transaction-level output; remove it before finishing.
- Do not run the cap suites locally; they are a CI-only lane.

## Do not

- Run `test:cap:*` on your machine.
- Skip format, lint, or check-types because the change looks small.
- Update size pins without the matching `docs/limits.md` change.
- Treat a program-hash change as a reason to reject a contract change; measure it and plan the bundle.
- Leave debug logging or `console.log` in a test.
- Claim done without the relevant lane green.

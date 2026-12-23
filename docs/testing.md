# Testing

Verification strategy, coverage gates, LocalNet integration suites, and test helpers across all KasaKame packages. CI triggers and job graphs live in [`ci.md`](ci.md).

## Suite map

| Package / lane | Pattern | Command | Requirements |
| --- | --- | --- | --- |
| Contracts offline | `**/*.algo.spec.ts`, `deploy/**/*.spec.ts`, `scripts/**/*.spec.ts`, `test/formulas.spec.ts` | `npm test` / `npm run test:coverage` | Node only (`algorand-typescript-testing` + Vitest) |
| Contracts size budget | `test/size-budget.spec.ts` (`CON-300`..`CON-302`) | `npm run build && npm run test:size` | Compiled ARC-56 bytecode; pins `test/utils/contract-budgets.ts` |
| Contracts cost report | `test/99-measure.test.ts` | `npm run test:measure` / `test:measure:update` | LocalNet + build; opt-in profiler against `test/utils/contract-opcodes.json` |
| Contracts LocalNet | `test/00`–`08` (104 tests) | `npm run test:integration` | Docker + AlgoKit (`algokit localnet start`) + `npm run build` |
| Contracts cap scale | `test/99-cap-{failed,claimed}.test.ts` | `npm run test:cap:failed` / `test:cap:claimed` | CI `heavy-tests` workflow only (~5 h each); skip locally |
| SDK offline | `src/**/*.spec.ts`, `spec/*.spec.ts` | `npm run test:coverage && npm run spec:check && npm run test:pack` | Node only; checks `sdk-spec.yaml`, vectors, consumer literals, tarball |
| SDK LocalNet | `test/00`–`12` (`SDK-*`) | `npm run test:integration` | LocalNet + generated clients |
| CLI offline | `src/**/*.spec.ts` | `npm run test:coverage && npm run build && npm run test:pack` | Node only (mocked SDK & WalletConnect) |
| CLI LocalNet | `test/00`–`04` (`CLI-*`) | `npm run test:integration` | LocalNet + built `dist/index.js` |
| Frontend | `src/**/*.spec.ts(x)` | `npm run test:coverage` | Node + Testing Library; bundle check via `npm run build:testnet` |
| Backend | `src/**/*.spec.ts`, `scripts/**/*.spec.ts` | `npm run build && npm run db:migrate && npm run test:coverage && npm run spec:check` | Postgres (`docker compose up -d`) + `projects/backend/.env` |
| Backend catalog sync/watcher | `src/catalog/sync.spec.ts`, `src/catalog/watcher/*.spec.ts` | `npm run test:coverage` | Postgres (`docker compose up -d`) + `projects/backend/.env`; fake chain/indexer/metadata collaborators cover on-demand sync visibility, coalescing, and outcome events plus watcher bootstrap, restart, replay, lifecycle events, metadata retry, and CID indexing |
| Backend migration round-trip | `migrations/*.cjs` | `npm run db:check` | Postgres (`docker compose up -d`) + `projects/backend/.env` (`DATABASE_URL`); creates and drops throwaway `kasakame_migration_check_<suffix>` |
| Backend HTTP integration | `test/00`–`02` (11 tests) | `npm run test:integration` | Postgres (`docker compose up -d`) + `projects/backend/.env` (`DATABASE_URL`) + local fake Pinata; `test:integration` builds `dist/index.js` |
| Backend LocalNet integration | `test/03-*.localnet.test.ts` (`BE-*`, 3 tests) | `npm run test:integration:localnet` | Docker + AlgoKit (`algokit localnet start`) + Postgres (`docker compose up -d`) + `projects/backend/.env`; deploys Registry/ClaimsVault from `@kasakame/contracts`, runs real SDK lifecycles, and verifies catalog watcher indexing |
| Constants | `src/*.spec.ts` | `npm run build && npm run test:coverage && npm run test:pack` | Node only; verifies committed `dist/` |
| Utils | `**/*.spec.ts` | `npm run test:coverage` | Node only (includes claim-tree reference property suite) |

## Coverage

Every package runs Vitest V8 coverage (`@vitest/coverage-v8`) gated at **100% lines, branches, functions, and statements** — except `contracts`, which gates lines, branches, and functions (V8 does not mark `@abimethod` wrapper statements). Every source file under an included tree enters the gate automatically unless explicitly excluded with a one-line reason.

| Package | Measured | Exclusions |
| --- | --- | --- |
| `constants` | `src/index.ts` | Specs |
| `utils` | `program-hash.ts`, `testing/**`, `scripts/check-comments.ts`, `scripts/demo/**`, `scripts/localnet/**`, `scripts/run-script.ts`, `work-tracking/**/*.ts` | `release/**` (tarball/publish workflows), network tools (`scripts/demo/{seed,unseed,reclaim}.ts`, `scripts/localnet/{advance-time,fund-account}.ts`), live-project CLIs (`create-issue`, `check-issue`, `show-work-tracking`, `epic-automation`) |
| `contracts` | `smart_contracts/**/*.algo.ts`, `deploy/**/*.ts`, `scripts/**/*.ts` | Specs/tests, `artifacts/`, `deploy/index.ts` |
| `sdk` | `src/**/*.ts` | `src/generated/`, fixtures, `src/test/**`, specs, `test/**` |
| `cli` | `src/**/*.ts` | Bin entry, command fixtures, specs |
| `frontend` | `src/**/*.{ts,tsx}` | `App.tsx`, `main.tsx`, `vite-env.d.ts`, `interfaces/network.ts`, `features/account/index.ts`, `features/campaigns/index.ts`, `src/test/**`, `scripts/**`, specs |
| `backend` | `src/**/*.ts` | `src/index.ts`, `scripts/**`, fixtures, specs |

## Compiled-contract analysis

`npm run build` passes `--treat-warnings-as-errors` to `algokit compile ts`, so `compile-contracts` fails on any Puya compiler warning (ignored `debugger`/class declarations, duplicate completion actions, missing `super.approvalProgram()`).

`algokit task analyze` (Tealer 0.1.2) remains a local review aid only: its 56 findings across the six artifacts come from four stateless-only detectors and `ensureBudget`/ARC-4 router false positives; `audit-teal` excludes those detectors and reports 0 findings.

## Test file naming

- `*.spec.ts` / `*.spec.tsx` — offline unit tests colocated with source (`test/formulas.spec.ts` and `test/size-budget.spec.ts` stay in `projects/contracts/test/`).
- `contract.algo.spec.ts` — required suffix so `puyaTsTransformer` transforms the spec alongside `contract.algo.ts` (plain `.spec.ts` fails contract creation).
- `test/NN-*.test.ts` — integration tests (LocalNet for contracts/SDK/CLI, built HTTP server for backend; plain `.test.ts` so Puya skips them), executed one file at a time; LocalNet files disable file parallelism (`--no-file-parallelism` in contracts/SDK/CLI, `fileParallelism: false` in backend configs) because dev-mode `advanceTime` shifts chain time globally. Backend LocalNet files use the `test/NN-*.localnet.test.ts` suffix so `test:integration` runs only the HTTP suite.
- `test/utils/` — fixtures and helpers (no test suffix).

## Test logging

Each project's `vitest.setup.ts` calls `configureTestLogging()` from `@kasakame/utils/testing`. Output is silent by default; set `KASAKAME_TEST_LOG` to `silent`, `error`, `warn`, `info`, or `debug` (invalid values fail fast before tests run):

```bash
cd projects/contracts
npm run test:integration:logs                                        # full lane at debug
KASAKAME_TEST_LOG=debug npx vitest run test/02-single-campaign.test.ts
```

The switch controls both AlgoKit's logger and the SDK structured logger ([`sdk.md#logging`](sdk.md#logging)). SDK unit specs use `loggerMock` from `src/test/logger.ts`; remove temporary `console.log` calls before finishing (only `fast-pledge.ts` heartbeats stay).

## Test doubles

Use the narrowest double that exercises the behavior (fixture → stub → spy/mock → fake). Mock boundaries you cannot inject, not SDK internals: configure the fake `AlgorandClient` via `configureTestSdk` (or internal `setSdkSession` and `setSdkLogger`) instead of mocking internal modules (`campaigns/read`, `chain/indexer`, `chain/clock`). Generated clients stay mocked once in `projects/sdk/src/test/setup/generated.ts` for unit specs; LocalNet runs real clients. Vitest enables `clearMocks`, `restoreMocks`, and `unstubEnvs`; call `resetTestSdk()` when clearing session state explicitly.

## Shared testing helpers

- **`@kasakame/utils` & `@kasakame/utils/testing`:** `programHash`/`specProgramHash`, `deployPlatform`, account/balance/MBR assertions, `assertRejectedUnchanged`, `appSnapshot`, `advanceTime`, `selectorOf`, byte/box helpers (`decodeCampaignBox`), `configureTestLogging`, and the independent claim-tree reference (`testing/claim-tree/reference.ts`). Imports no test runner.
- **`@kasakame/constants`:** tests reference shared bounds (including `MAX + 1` / `MIN - 1` boundary cases) instead of raw literals.
- **`projects/contracts/test/utils/`:** `assertions.ts` (`expectRejected`), `ledger.ts` (`actorSnapshot`, `expectActorDeltas`), `bad-paths.ts` (group builders), `campaign.ts` (`deployStack`, lifecycle helpers asserting µA-exact ledger deltas), `oracle.ts` (`ClaimTreeOracle` wrapping `@kasakame/utils/testing`), `scale.ts`/`sequence.ts` (parameterized presets & seeded sequences), and `fast-pledge.ts` (in-memory tree for the 5-hour cap suites).

## Contract LocalNet suite

Each file deploys its own stack and asserts µA-exact balances/MBRs/fees, atomic zero-movement on rejections, and oracle-differential `root`/`n`/`raised`/`paidIn`/`paidOut`. `always` tests run alone via `-t <ID>`; `chain` tests share state within their file and must run the full file.

| File | IDs | Tags | Covers |
| --- | --- | --- | --- |
| `test/00-contract-deploy.test.ts` | `CON-001`..`CON-006` | `smoke`, `always` | Registry + Vault deploy, immutable hashes/config, ownerless layout, `bindVault`, embedded selectors, register/unregister |
| `test/01-deploy-command.test.ts` | `CON-007` | `smoke`, `always` | `deploy:localnet` operator command end-to-end (`npm run test:deploy:localnet` runs this file alone) |
| `test/02-single-campaign.test.ts` | `CON-010`..`CON-019` | `smoke`, `happy` | Create, pledge, cancel, delete, pristine registered/unregistered delete, minimum pledge, scheduled start rejection/acceptance, creator early abort + vault refund + delete before/after refund (preserving Failed box), capped campaign hardCap enforcement + claim |
| `test/03-funding.test.ts` | `CON-020`..`CON-047` | `happy` | Failed refund before/after delete, residual sweep, claim, `[unregister, delete]`, `settleOpen` (including zero-liability immediate box delete), `releaseClaimed`, exact `settledAt + refundWindow` boundary, multi-pledge all-cancelled delete |
| `test/04-multi-actor.test.ts` | `CON-050`..`CON-062` | `happy`, `scale` | 10 campaigns/creators, 5 backers, cross-backing, pool isolation, normal-lane random sequence |
| `test/05-bad-paths.test.ts` | `CON-100`..`CON-140`, `CON-250`..`CON-253` | `bad`, `always` | Pledge/credit/register/unregister/delete/vault/abort guards, unregister/delete coupling, cross-campaign credit mismatch, state-machine guards, register & pledge close/rekey/ClearState, vault `totalLiability` MBR guard, replay/stale/forged proofs, final-day goal protection, oversized-path budget clamp, fixed-width txid ABI boundary, inner-call pollution, on-completion guards |
| `test/06-scale.test.ts` | `CON-202` | `scale`, `always` | 25 campaigns × 4 backers isolation under load |
| `test/07-tree-boundaries.test.ts` | `CON-200`..`CON-222` | `scale` | N=16/100 boundaries + cumulative N=15..1,024 ladder (`LADDER_TAKES` & N=1,023 prelude guard) |
| `test/08-sequences.test.ts` | `CON-230` | `scale`, `happy` | Three heavy random pledge/cancel/refund/finalize seeds with oracle verification |
| `test/99-cap-failed.test.ts` | `CON-240` | `scale` (`heavy-tests`) | Full `2¹⁹ − 1` failed tree, cap rejection, early `settleOpen` + delete, 36-element worst-case vault refund, sweep |
| `test/99-cap-claimed.test.ts` | `CON-241` | `scale` (`heavy-tests`) | Full `2¹⁹ − 1` successful tree, rejected early settle, 52,428.7 ALGO claim, delete & box release |

```bash
cd projects/contracts
npx vitest list test -t "CON-042"      # locate owning file
npx vitest run test -t "CON-042"       # run one isolated (always) test
npx vitest run test/03-funding.test.ts # run full file for chain tests
npx vitest run test --tags-filter="smoke"
```

- **Scale overrides (`test/utils/scale.ts`):** `04`/`06` use normal/heavy presets and `08` runs heavy seeds via `sequence.ts`. Override with `KASAKAME_CREATORS`, `KASAKAME_CAMPAIGNS`, `KASAKAME_BACKERS`, `KASAKAME_PLEDGES_PER_BACKER`, `KASAKAME_MAX_N`, `KASAKAME_SEED`, and `KASAKAME_SEED_COUNT`.
- **Boundary & offline-only cases:** second-exact deadline equality is tested offline, while exact `settledAt + refundWindow` equality runs on LocalNet in `CON-045`. Three unreachable-on-LocalNet TEAL guards stay offline-only: vault refund `insufficient` (patched box), `Registry.register` `closeRemainderTo` (`CON-127` verifies the ledger's created-app close rejection; `registry/contract.algo.spec.ts` tests the TEAL guard; pledge close runs on LocalNet in `CON-122`), and `settleOpen` on a Claimed box with Claimed status.
- **Size & cost checks:** `npm run test:size` pins bytecode sizes, pages, schema, MBR, and program hashes (`test/utils/contract-budgets.ts`). `npm run test:measure` profiles fees, OpUp takes, and `appBudgetConsumed` against `test/utils/contract-opcodes.json` (`test:measure:update` refreshes it); see [`limits.md#check-a-contract-change`](limits.md#check-a-contract-change).
- **LocalNet helpers & hand scripts:** `vitest.config.mts` sets `hookTimeout: 120_000` for cold LocalNet deploys; specs load `.arc56.json` via `fs.readFileSync` to avoid importing gitignored clients. Manual helpers live in `projects/utils`: `npm run localnet:fund` (`ADDRESS=... [ALGO=...]`) and `npm run localnet:advance` (`SECONDS=...`).

## SDK LocalNet integration

`projects/sdk/test/` deploys Registry + ClaimsVault from generated clients and exercises the full SDK read/write surface (using fixtures in `test/utils/{fixture,campaign,fees,group,logging,scale}.ts`):

| File | IDs | Covers |
| --- | --- | --- |
| `00-open-campaign.test.ts` | `SDK-001` | Create → pledge → cancel → delete |
| `01-successful-campaign.test.ts` | `SDK-010` | Successful campaign → claim → `[unregister, delete]` |
| `02-failed-campaign.test.ts` | `SDK-020` | Failed campaign → campaign refund → delete → vault refund |
| `03-mid-size-tree.test.ts` / `04-large-tree.test.ts` | `SDK-030`, `SDK-040` | N=47 and N=255 multi-take proof paths and SDK fee sizing |
| `05-permissionless-cleanup.test.ts` | `SDK-050` | Stranger `settleOpen`, vault refund, residual `finalize`, `releaseClaimed` |
| `06-create-recovery.test.ts` | `SDK-060`/`SDK-061` | Unbound Registry recovery, idempotent `registerCampaign`, hash-mismatch guard |
| `07-read-path.test.ts` | `SDK-070` | `listCampaigns`, `fetchCampaign`, `fetchCampaignIds`, `fetchMyPledgeTotal`, `fetchVaultConfig`, cache |
| `08-group-builders.test.ts` | `SDK-080` | `pledgeGroup` and both `refundGroup` routes via fresh composer |
| `09-multi-backer.test.ts` | `SDK-090` | Three-backer interleaved leaves, cancels, campaign + vault refunds |
| `10-bad-path-smoke.test.ts` | `SDK-100`..`SDK-106` | Creator pledge, post-deadline cancel, pre-deadline refund, spent-leaf refund, pre-start pledge, cap overflow, and bad aborts leave state unchanged |
| `11-delete-without-registry.test.ts` | `SDK-110`/`SDK-111` | Delete without configured Registry resolves Registry from vault |
| `12-scheduled-capped-abort.test.ts` | `SDK-120`..`SDK-122` | Scheduled launch (`startsAtSeconds`), hard cap (`hardCapMicroAlgos` + `remainingCapacityMicroAlgos` + claim), and creator early `abortCampaign` → vault refund → delete |

Run against published contracts (`npm run test:integration` in `projects/sdk`), or use `SDK_SPECS=local` only when verifying unreleased upstream contract changes:

```bash
cd projects/contracts && npm run build
cd ../sdk && SDK_SPECS=local npm run codegen && npm run test:integration
```

## CLI tests

Offline specs in `projects/cli/src/*.spec.ts` mock the SDK and WalletConnect transport at 100% coverage (argument parsing, tables, withdraw/refund selection, partial failures, dry runs, 25-word Algo25 / 24-word ARC-52 mnemonics, session fallbacks).

### CLI LocalNet integration

`projects/cli/test/` spawns the built binary (`node dist/index.js`) with `KASAKAME_MNEMONIC` to test exit codes, stdout/stderr, and real signer decoding:

| File | IDs | Covers |
| --- | --- | --- |
| `00-surface.test.ts` | `CLI-001`..`CLI-005` | Usage, `whoami`, parse errors, missing vault/mnemonic |
| `01-reads.test.ts` | `CLI-010`..`CLI-018` | Pledge/campaign tables, empty states, deleted/scheduled/capped campaigns, discovery without `--registry` |
| `02-backer-flows.test.ts` | `CLI-020`..`CLI-027` | Withdraw selection & dry runs, final-day guard, refund before/after delete |
| `03-creator-flows.test.ts` | `CLI-030`..`CLI-037` | Claim, early abort + vault refund + guards, pristine/claimed/failed delete, withdraw-to-zero then delete |
| `04-vault-cleanup.test.ts` | `CLI-040`..`CLI-047` | `settle-open`, residual/zero-residual `finalize`, `release-claimed`, window guard |

Run against published contracts and SDK (`npm run test:integration` in `projects/cli`), or use `file:../sdk` and `CLI_SPECS=local` only when verifying unreleased upstream contract or SDK changes:

```bash
cd projects/contracts && npm run build
cd ../sdk && SDK_SPECS=local npm run build
cd ../cli && npm install --no-save --install-links "file:../sdk" && CLI_SPECS=local npm run test:integration
```

Restore published deps afterward with `npm ci`. Manual TestNet smoke checklist lives in [#126](https://github.com/kasakame/kasakame/issues/126). Browser E2E acceptance tests are planned in [#121](https://github.com/kasakame/kasakame/issues/121) and [#370](https://github.com/kasakame/kasakame/issues/370).

## Backend OpenAPI contract

`projects/backend/openapi.yaml` is generated from the Fastify TypeBox route schemas through `@fastify/swagger`; run `npm run spec:report` in `projects/backend` after route schema changes, and `npm run spec:check` fails in CI when the committed spec drifts. The offline contract spec (`src/frontend-contract.spec.ts`, run by `npm run test:coverage`) parses `projects/frontend/src/lib/backend/*` and checks the consumed routes, methods, query and body fields, and response fields against the pinned `openapi.yaml`.

## Backend migration round-trip

`npm run db:check` creates a throwaway `kasakame_migration_check_<suffix>` database from `DATABASE_URL`, applies every migration file up from an empty database, rolls every migration down to no application schema objects, applies them up again, and verifies a repeated up run is a no-op. It drops the throwaway database afterward; `check-backend` runs it after `db:migrate`.

## Backend HTTP integration

`projects/backend/test/` spawns the compiled `node dist/index.js` on an ephemeral port against the migrated `kasakame_test` database (created by `vitest.global-setup.ts`) and a local HTTP fake Pinata server selected through `PINATA_API_URL`; `npm run test:integration` builds `dist/` first and runs the files sequentially with `vitest.integration.config.ts`. Helpers in `test/utils/` spawn the built server and operator scripts, run real `fetch` authentication and upload requests, manage the test Postgres pool, and run the fake Pinata server. The timeout case waits for the real 30 s Pinata cutoff.

| File | Covers |
| --- | --- |
| `test/00-startup.test.ts` | Fail-fast missing/invalid env exit codes, structured startup summary, `/health` readiness with Postgres up/down, graceful `SIGTERM` draining an in-flight upload |
| `test/01-sessions-profiles.test.ts` | Real `Set-Cookie`/`Cookie` sessions and logout, CORS preflights and security headers, profile/settings CRUD and deletion |
| `test/02-uploads-takedown.test.ts` | Real image/metadata uploads (multipart image to fake Pinata), Pinata `502`/timeout handling, `abuse:takedown` subprocess revoking sessions, blocking uploads, unpinning CIDs, and moderation reads |

## Backend LocalNet integration

`projects/backend/test/**/*.localnet.test.ts` runs sequentially with `vitest.localnet.config.ts` against the same migrated `kasakame_test` database and a running LocalNet (`docker compose up -d` for Postgres plus `algokit localnet start`). Helpers in `test/utils/localnet.ts` deploy Registry and ClaimsVault through the published `@kasakame/contracts` ARC-56 specs, configure the SDK against LocalNet, create funded sessions, advance chain time, and run the catalog watcher's real `createSdkChain` reader and `runCatalogWatcherStep` against the live indexer and Postgres. Set `BACKEND_SPECS=local` after building `projects/contracts` to deploy local artifacts; unset it to return to published specs.

| File | IDs | Covers |
| --- | --- | --- |
| `test/03-catalog-watcher.localnet.test.ts` | `BE-001`..`BE-003` | Successful, failed, and aborted campaigns through real SDK writes (create, pledge, cancel, abort, claim, refund, delete), deadline outcomes, derived and lifecycle events, deleted-header recovery, and checkpoint replay without duplicate events or raised totals |

## AVM emulator cheat sheet

- Create `new TestExecutionContext()` once per file and call `ctx.reset()` in `beforeEach`.
- `ctx.contract.create(Campaign)` returns an ARC-4 proxy whose `@abimethod` calls auto-assemble groups (`payment` via `ctx.any.txn.payment(...)`). Override `Txn.sender` with `ctx.txn.createScope([ctx.any.txn.applicationCall({ appId: contract, sender: other })]).execute(...)`.
- Patch `Global.latestTimestamp` explicitly (`ctx.ledger.patchGlobalData({ latestTimestamp: 1000 })`); it defaults to `Date.now()` in ms.
- App escrow address: `ctx.ledger.getApplicationForContract(contract).address`.
- Stub inner app calls do not emulate `lastLog`; gate `lastLog` checks for LocalNet and `v8 ignore` offline. Inner targets must be `Application`-typed state.
- Assert inner payments via `ctx.txn.lastGroup.lastItxnGroup().getPaymentInnerTxn()` and inner app calls via `getApplicationCallInnerTxn()`.
- `vitest.config.mts` overrides `compilerOptions.module: 'esnext'` so Puya's ESM `runtime-helpers` import resolves.
- PuyaTs overloads `+ - *` on `uint64`, but `/ % >> << ^ & |` fall back to JS `number` — use `op.shr`/`op.shl` and annotate numeric locals.

# SDK

`@kasakame/sdk` is the framework-free Algorand chain layer shared by the frontend, CLI, and backend: claim-tree math and indexer replay, campaign reads, and atomic transaction assembly. Callers pass a `WalletSession` (`{ address, signer }`); the SDK builds unsigned groups and holds no keys or funds.

Full export signatures, parameters, return types, event definitions, and error mappings are pinned in [`projects/sdk/sdk-spec.yaml`](../projects/sdk/sdk-spec.yaml) (`npm run spec:report` / `npm run spec:check`) and [`projects/sdk/src/index.ts`](../projects/sdk/src/index.ts).

## Package and setup

- **Package:** `@kasakame/sdk` (public npm, ESM, Node.js ≥ 24, `dist/` + embedded source maps, no `.d.ts.map`). Zero peer dependencies (`npm install @kasakame/sdk`).
- **Direct deps:** `@algorandfoundation/algokit-utils`, `@kasakame/constants`, `@noble/hashes` (SHA-512/256 and SHA-256), and `algosdk`.
- **Generated clients:** `scripts/codegen.ts` generates `src/generated/*` (gitignored, tagged `// @ts-nocheck`) from installed `@kasakame/contracts/dist/arc56` (or `projects/contracts/smart_contracts/artifacts` with `SDK_SPECS=local`), exporting `SPECS_VERSION` and `src/generated/contract-errors.ts`.

Configure once at startup with a named network preset (`'testnet' | 'localnet' | 'mainnet'`) or custom `algod` and `indexer` endpoints:

```ts
import { configureSdk } from '@kasakame/sdk'

configureSdk({
  network: 'testnet',
  registryAppId: 781649237n,
  vaultAppId: 781649248n,
})
```

Custom endpoints can list indexer fallbacks; when a read fails with a `network` error, the SDK rotates to the next endpoint, clears session caches so a lagging fallback does not replay rounds cached from the previous host, retries the read once, and emits `indexer.rotated`. The indexer round waiter also polls the next endpoint after a network health-check failure; the algod status read in `waitForIndexerCatchUp` is not retried. Writes that read through the indexer before building bind the signer, app clients, and composer to the current rotated endpoint. Presets use their single built-in endpoint.

```ts
configureSdk({
  algod: { server: 'https://testnet-api.algonode.cloud' },
  indexer: { server: 'https://testnet-idx.algonode.cloud' },
  indexerFallbacks: [{ server: 'https://testnet-idx.4160.nodely.dev' }],
  registryAppId: 781649237n,
  vaultAppId: 781649248n,
})
```

An unconfigured session throws `SdkError` (`validation` / `sdk-not-configured`) before any chain call. Reconfiguring the session clears memoized campaign calls, parsed pledges, block reads, and the cached campaign list, so a network or deployment change never serves the previous configuration's data. Use `fetchChainTimestamp()` (block header time, never `Date.now()`) for deadline/status decisions.

## Operations

Module layout and import boundaries live in [`conventions.md#sdk`](conventions.md#sdk). Every public function has one role in `spec/public-api.ts` (`operation`, `span`, `helper`, `config`, or `build`); operations emit lifecycle events and carry an operation error contract, while `build` helpers log their `prepared` event on success and the operation failure event when preparation fails, throwing classified errors.

### Reads

| Operation | Returns | Lookup / skip behavior |
| --- | --- | --- |
| `fetchChainTimestamp` | `bigint` | — |
| `waitForIndexerRound`, `waitForIndexerCatchUp` | `void` | Polls indexer to target round or algod tip (`waitForIndexerCatchUpBestEffort` swallows timeout after confirmed writes) |
| `fetchCampaign` | `CampaignViewModel` | Throws `lookup` (`campaign-not-found`, `campaign-not-indexed`, `not-a-campaign`); reads live applications from `algod` first and falls back to `indexer.lookupApplications(..., includeAll: true)` only when algod reports the app absent; attaches the viewer's live `myPledgeMicroAlgos`, live or deleted |
| `fetchCampaignHeader` | `CampaignHeader` | Throws `lookup` (`campaign-not-found`, `campaign-not-indexed`); reads live applications from `algod` first with indexer fallback when absent; recovers deleted campaigns from round-scoped create/delete searches, the vault box, and claim history |
| `listCampaigns` | `CampaignListResult` | Takes `{ offset, limit (1-50), status, hiddenCreators }`; reads registered campaigns through the algod-first path; skips missing registered IDs and returns `nextOffset` for the next page; records per-campaign read failures in `failures` while returning healthy campaigns |
| `fetchMyPledgeTotal` / `fetchMyLeaves` | `bigint` (`0n`) / `BackerLeaf[]` (`[]`) | Replays top-level pledges and spends for the viewer |
| `fetchMyPledges` | `Map<bigint, BackerLeaf[]>` | Discovers the viewer's deployment campaigns from their paginated sender calls to the configured vault (`credit` and `refund` calls declaring a campaign id) and replays live leaves only for those campaigns; each entry equals `fetchMyLeaves(campaignId, address)` and its sum equals `fetchMyPledgeTotal`, with fully spent or cancelled campaigns kept as `[]` |
| `fetchPledges`, `fetchSpends`, `loadTree` | `PledgeEvent[]`, `SpendEvent[]`, `TreeState` | Top-level NoOp calls to the queried app, replayed with parsed-pledge and 32-entry LRU memos (`clearTreeCache()` clears externally); `vaultFallback` scans vault for older refunds |
| `fetchRegisteredCampaignIds`, `fetchCampaignIds` | `Set<bigint>` | `fetchCampaignIds` unions Registry and vault-box IDs so deleted unfinalized campaigns remain discoverable; `fetchCampaignIds({ includeRegistry: false })` scans only vault boxes |
| `isRegistered` | `boolean` | Returns `false` when unregistered or no Registry configured |
| `fetchVaultBox` | `VaultBoxView` | Throws `lookup` (`vault-box-missing`); wrong byte length throws `state` (`invalid-box`) |
| `fetchVaultConfig` | `{ registryAppId; window; sweepTarget }` | Reads all three vault globals in one `getAll`; throws `state` when any is missing |
| `verifyDeployment` | `void` | Skips when no Registry configured; throws `registry` (`hash-mismatch` or `vault-mismatch`) when the Registry expects another bundle or is bound to another vault |

- `campaignStatus(header, nowSeconds)` derives display status (`open`, `successful`, `failed`) including pre-deadline cap saturation (`n == MAX_TREE_SIZE && raised < goal`). `CampaignViewModel.claimed` distinguishes claimed vs awaiting-claim campaigns (`status` is `successful` for both).
- `CampaignHeader` and `CampaignViewModel` expose optional `startsAtSeconds` (omitted for immediate launches) and `hardCapMicroAlgos` (omitted when uncapped); `CampaignViewModel` also derives `remainingCapacityMicroAlgos` when capped.
- **Read path:** live `fetchCampaign` and `fetchCampaignHeader` reads call `algod.getApplicationByID`; only an absent application (deleted or unknown) falls back to `indexer.lookupApplications` with `includeAll: true`, preserving deleted history and lookup error codes.
- Deleted campaigns recover fields from the creation transaction's ARC-56 tuple, the vault box (`paidIn - paidOut`), or — once the box is freed — inner `notifyDelete` and `payClaim` records (defaulting to `failed` whenever no vault box or claim history exists). Creation and deletion transactions come from `searchForTransactions` queries bounded to the campaign's round (`minRound`/`maxRound`), using the creator as sender for creation and the application id for deletion; claim-history searches stop at `deletedAtRound` and page until the claim call is found or history ends.
- `fetchVaultBoxOrUndefined(appId)` is the helper form of `fetchVaultBox`: it returns `undefined` for a missing box and rethrows any other failure.
- The cached base list is viewer-free and refreshed only by the default unfiltered first page (offset 0, no status or hidden-creator filter, no limit or the 24-campaign browse page size); `setCachedCampaigns` strips `myPledgeMicroAlgos`, so another wallet's first paint never shows the previous viewer's pledge.
- **Replay scaling:** `loadTree` hashes each leaf once, applies spends in place, and computes the frontier once; `treeRoot` and `frontierForPledge` reuse a supplied frontier and rebuild one that no longer matches the leaf count. Parsed pledges are memoized per campaign and vault address, separately from blocks, so campaigns spanning more than 32 rounds reuse their events instead of re-reading blocks.
- **List bounds and retries:** registered campaigns are read 16 at a time, and application lookups, paginated indexer scans, and pledge-replay block lookups use jittered 100/200 ms retries on `rate-limited`, `timeout`, and `server-error`. A paged call fetches only the registry ids it can reach (`offset + limit × 4`) and reads at most that many, so a filter or a flooded registry cannot turn one view into a registry-wide scan; omitting `limit` lists every match from the offset. A page can return fewer than `limit` campaigns with `nextOffset` set when the scan cap is reached. Every page walk stops on an absent, empty, or repeated `nextToken`; without a Registry the application scan stops after 10 pages and returns `truncated: true`.

### Verification helpers and selectors

- `campaignProgramHash(approval, clear)` computes `sha256(itob(approval.length) ‖ approval ‖ clear)`, the 32-byte hash `Registry.register` verifies; `verifyDeployment` uses the same helper for the packaged Campaign bytecode.
- Exported ARC-4 selector constants identify lifecycle calls: Campaign `SELECTOR_CREATE`, `SELECTOR_PLEDGE`, `SELECTOR_CANCEL`, `SELECTOR_REFUND`, `SELECTOR_CAMPAIGN_CLAIM`, `SELECTOR_ABORT`, and `SELECTOR_DELETE`; ClaimsVault `SELECTOR_VAULT_REFUND`; and Registry `SELECTOR_REGISTER`. `selectors.spec.ts` pins each value to the generated ARC-56 specs.

### Writes

| Operation | Returns | Behavior and partial / skip outcomes |
| --- | --- | --- |
| `createCampaign` | `CreateCampaignResult` | Runs `verifyDeployment` first, submits `create`, then registers in a second group. Accepts optional `{ startsAtSeconds, hardCapMicroAlgos }` (`0n` or omitted opens immediately / leaves uncapped). Registration failure returns `{ ok: false, error }` inside `registration` without throwing; skipped registration returns `{ ok: true, skipped: true, reason }`. |
| `registerCampaign` | `RegisterCampaignResult` | Retries registration for an existing app; returns `SkippedResult` (`no-registry` or `already-registered`) when no work is needed. |
| `pledge` / `cancelPledge` | `WriteConfirmation` | Builds fresh frontier/proof, retries once on stale proof (`retryOnStaleProof`), clears tree cache. `pledge` resolves an unconfigured Registry from the vault and rejects with `state` (`missing-registry`) when neither configures one. |
| `refund` | `WriteConfirmation` | Routes by fresh algod vault box (`Open` → campaign, `Failed` → `Vault.refund` declaring campaign as foreign app); retries once on stale proof, `isReroutable`, or a pre-deadline `abort()` race (`deadline-has-not-passed` when the vault box is now `Failed`); torn block replay gaps surface as codeless `state`. |
| `claim` | `WriteConfirmation` | Pays creator `paidIn - paidOut`. |
| `abortCampaign` | `WriteConfirmation` | Creator-only early abort while `Open` before `deadline`; marks the campaign `Failed` and settles the vault box so backers can refund immediately. |
| `deleteCampaign` | `WriteConfirmation` | Sends atomic `[Registry.unregister, Campaign.delete]` (resolves Registry from vault if unconfigured; `unregister` no-ops if unregistered). |
| `settleOpen` | `WriteConfirmation` | Permissionless settlement for a failed/cap-saturated live campaign whose creator is gone. |
| `releaseClaimed` | `WriteConfirmation` | Permissionless release of a claimed vault box (missing box is a contract no-op). |
| `finalize` | `WriteConfirmation` | Permissionless residual sweep and box delete after the refund window (or immediately when `paidIn == paidOut`). |

- `pledgeGroup` and `refundGroup` are public `build` helpers that return the unsigned group for external composition; `pledge` and `refund` are their build-and-send wrappers.
- Write preparation errors in `deleteCampaign`, `finalize`, `pledgeGroup`, and `refundGroup`, including parameter builds and unsigned group builds, surface as classified `SdkError` failures logged on the write operation.
- Every write resolves with `WriteConfirmation` (`txIds`, `confirmedRound?`, and operation-specific `appId`, `position`, or `amount`). Post-write indexer waits are best-effort so confirmed writes never report as failed; pre-write waits fail loudly.
- The SDK forwards caller input values unchanged; consumers validate bounds before calling, while contracts remain the source of truth.

## Errors and vocabulary

Runtime vocabulary lives in committed TypeScript modules (`src/events.ts`, `src/codes.ts`, `src/operations.ts`, `src/chain/vault.ts`, `src/transactions/confirmation.ts`) plus generated `src/generated/contract-errors.ts` (`CONTRACT_ERRORS`, `CONTRACT_CODES`, `CONTRACT_ERROR_CODES_BY_METHOD`). Consumers compare exported symbols (`CONTRACT_CODES`, `LOOKUP_CODES`, `VALIDATION_CODES`, `STATE_CODES`, `REGISTRY_CODES`, `WALLET_CODES`, `SESSION_CODES`, `NETWORK_CODES`, `VAULT_BOX_STATUS`, `REGISTRATION_SKIP_REASONS`, `isCreatorOnlyErrorCode`) rather than string literals (`spec/consumer-literals.spec.ts` enforces zero raw error literals in frontend and CLI; the backend also imports `LOOKUP_CODES`).

`SdkError` is the sole public error class (`type`, `code?`, `operation?`, `appId?`, `txId?`, `pc?`, `trace?` capped at 20 TEAL lines, `cause?`, `details?`). `classifyError` normalizes chain, indexer, network, wallet, session, and `LogicError` failures from `Error` instances, plain objects carrying a non-empty string `message` or `name`, structured HTTP statuses, and stable message patterns; plain HTTP `Request aborted` errors classify as network failures so reads can rotate endpoints.

| `SdkErrorType` | Meaning | Log level |
| --- | --- | --- |
| `contract` | Contract assert rejected the write (`CONTRACT_CODES`, slug of assert message) | `warn` |
| `lookup` | Read could not resolve resource (`LOOKUP_CODES`: `campaign-not-found`, `campaign-not-indexed`, `not-a-campaign`, `vault-box-missing`); logged as skip at `debug` | `warn` |
| `validation` | SDK config or package integrity check failed (`VALIDATION_CODES`) | `warn` |
| `wallet` | Wallet rejected or dismissed signing (`WALLET_CODES`) | `warn` |
| `session` | Wallet session missing, expired, or disconnected (`SESSION_CODES`) | `warn` |
| `network` | Node/indexer unreachable, timeout, rate-limited, or server error (`NETWORK_CODES`) | `error` |
| `registry` | Registry expects another Campaign program hash or is bound to another vault (`REGISTRY_CODES`) | `error` |
| `state` | Missing or malformed on-chain state, including torn indexer block replays (`STATE_CODES` or codeless) | `error` |
| `unknown` | Unclassified failure (codeless) | `error` |

Internal wrapper boundaries: `read` and `submit` log final failures and throw; `send` and `retryOnStaleProof` return `{ value } | { error }` so callers can handle skips or reroutes.

### Operation error contract

Every operation can also fail with `sdk-not-configured` (`validation`), any `network` code, or codeless `unknown`; every write can also fail with any `wallet` or `session` code. `spec/operation-contracts.spec.ts` verifies every row below against `spec/declarations.ts`:

| Operation | Kind | Operation-specific families | Contract methods |
| --- | --- | --- | --- |
| `createCampaign` | write | validation: missing-bytecode; contract; registry: hash-mismatch, vault-mismatch | `Campaign.create`, `Registry.register` |
| `registerCampaign` | write | contract | `Registry.register` |
| `verifyDeployment` | deployment | validation: missing-bytecode; registry: hash-mismatch, vault-mismatch | - |
| `pledge` | write | contract; state: missing-registry, missing-refund-window, missing-sweep-target | `Campaign.pledge`, `ClaimsVault.credit` |
| `cancelPledge` | write | contract | `Campaign.cancelPledge`, `ClaimsVault.payBack` |
| `refund` | write | contract; state: invalid-box | `Campaign.refund`, `ClaimsVault.payBack`, `ClaimsVault.refund` |
| `claim` | write | contract | `Campaign.claim`, `ClaimsVault.payClaim` |
| `abortCampaign` | write | contract | `Campaign.abort`, `ClaimsVault.settle` |
| `deleteCampaign` | write | contract; state: missing-registry, missing-refund-window, missing-sweep-target | `Registry.unregister`, `Campaign.delete`, `ClaimsVault.settle`, `ClaimsVault.notifyDelete` |
| `settleOpen` | write | contract | `ClaimsVault.settleOpen` |
| `releaseClaimed` | write | contract | `ClaimsVault.releaseClaimed` |
| `finalize` | write | contract; state: invalid-box | `ClaimsVault.finalize` |
| `fetchChainTimestamp` | read | none | - |
| `fetchCampaignHeader` | read | lookup: campaign-not-found, campaign-not-indexed; state: invalid-box | - |
| `fetchCampaign` | read | lookup: campaign-not-found, campaign-not-indexed, not-a-campaign; state: invalid-box | - |
| `listCampaigns` | read | state: invalid-box | - |
| `fetchMyLeaves` | read | none | - |
| `fetchMyPledgeTotal` | read | none | - |
| `fetchMyPledges` | read | none | - |
| `loadTree` | read | none | - |
| `fetchPledges` | read | none | - |
| `fetchSpends` | read | none | - |
| `fetchVaultBox` | read | lookup: vault-box-missing; state: invalid-box | - |
| `fetchVaultConfig` | read | state: missing-registry, missing-refund-window, missing-sweep-target | - |
| `fetchRegisteredCampaignIds` | read | none | - |
| `fetchCampaignIds` | read | none | - |
| `isRegistered` | read | none | - |

Consumer error-copy maps use `Partial<Record<SdkErrorCode, string>>` and gate every code in their tests (either dedicated copy or explicit fallback list).

## Logging

Pass an optional `SdkLogger` to `configureSdk` (defaults to a no-op; wrap with `createLevelLogger(minLevel, sink)` to filter). The SDK never calls `console.*`, never mutates AlgoKit's global logger, and guards logger calls so a throwing sink never alters read/write outcomes.

- **Event catalog:** [`projects/sdk/src/events.ts`](../projects/sdk/src/events.ts) and [`projects/sdk/sdk-spec.yaml`](../projects/sdk/sdk-spec.yaml) define every frozen event name (`<domain>.<action>.<phase>`), level, and context shape.
- **Levels:** `debug` for reads, attempts, skips, retries, and span boundaries (`indexer.wait.start` / `caught-up`); `info` for config and confirmed writes; `warn` for expected/recoverable failures and indexer rotation (`indexer.rotated`); `error` for unexpected failures. Terminal failure events carry `durationMs?` and nested `error` (`type`, `code?`, `txId?`, `message`, `name`, `pc?`, `trace?` ≤ 20 lines).
- **Values & privacy:** IDs, amounts, and rounds are decimal strings; byte arrays are lowercase hex; absent keys are omitted. Never log mnemonics, secret keys, signing material, raw transaction bytes, session tokens, API tokens, or raw HTTP headers.
- **Host switches:** [frontend logging](frontend.md#logging) (`VITE_LOG_LEVEL`), [CLI verbose diagnostics](cli.md#verbose-diagnostics) (`--log-level` / `--verbose`), and [test logging](testing.md#test-logging) (`KASAKAME_TEST_LOG`).

## Naming and testing

- **Naming:** `fetch` (chain/indexer read), `get` (cache/sync lookup), `list` (collection read), `load` (composite read), `send` (one group), `submit` (send + log/throw), `retryOn` (recoverable retry), `build` (unsigned assembly), `decode`/`encode` (byte transforms). Avoid domain `is*` predicates (`isRegistered` mirrors the contract method).
- **Testing & vectors:** offline Vitest specs are colocated across `src/` (100% lines/branches/functions/statements) plus `spec/*.spec.ts` and `npm run spec:check`. Regenerate committed vectors with `npm run generate:vectors` (`projects/sdk/scripts/generate-claimtree-vectors.ts`). LocalNet suites (`test/00`–`11`) and local consumer testing (`npm install --no-save --install-links "file:../sdk"`) are documented in [`testing.md#sdk-localnet-integration`](testing.md#sdk-localnet-integration); releases live in [`ci.md#release-workflows`](ci.md#release-workflows).

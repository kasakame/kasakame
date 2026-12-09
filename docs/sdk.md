# SDK

The SDK is the chain layer of kasakame, published as `@kasakame/sdk`. It holds the claim-tree math, campaign reads, and transaction assembly that the frontend and the escape-hatch CLI share. You build transaction groups in the SDK and the wallet signs them; the SDK never holds keys or funds.

Status: version `0.3.0`, published as a public npm package. The frontend and CLI consume `"@kasakame/sdk": "^0.3.0"` from the registry; a packed local copy is installed only to test unreleased SDK changes. See [`cli.md`](cli.md) for the escape-hatch CLI.

## Why the SDK exists

Before the SDK, the frontend's `lib/` folder held the chain logic: claim-tree math, indexer replay, campaign reads, and transaction assembly. That code could not leave the frontend, so the CLI and any third-party client had to reimplement proofs. The SDK moves that layer into one versioned, framework-free package. The frontend stays thin: it builds views and handles wallet approvals, while the SDK owns the protocol logic.

## Package identity and placement

- Location `projects/sdk/`. The AlgoKit workspace discovers `projects/*` entries through their `.algokit.toml`, so the SDK ships a minimal one to take part in `algokit project run` and `bootstrap`.
- One package. Split only when a consumer needs a subset; today nobody does.
- Version `0.3.0`, public package (`publishConfig.access: "public"`). Reserve the `@kasakame` npm org early (free, prevents squatting).
- Node.js >= 24, ESM. Entry point is `./dist/index.js` with types in `./dist/index.d.ts`; `files` publishes only `dist/` plus the package metadata and README.

Peer dependencies: `@algorandfoundation/algokit-utils` (`AlgorandClient` and the generated clients' runtime) and `@kasakame/constants`. Direct dependencies: `@noble/hashes` (SHA-512/256, the same function as the AVM opcode) and `algosdk` (indexer and algod access). The SDK receives the consumer's `AlgorandClient`, so `algokit-utils` is a peer; one copy keeps the class and type instances consistent.

## How to consume it

### Configure once at startup

Call `configureSdk` once with an `AlgorandClient` and the Registry and ClaimsVault app ids:

```ts
import { configureSdk } from '@kasakame/sdk'
import { AlgorandClient } from '@algorandfoundation/algokit-utils'

const algorand = AlgorandClient.fromConfig({
  algodConfig: { server, port, token },
  indexerConfig: { server, port, token },
})

configureSdk({
  algorand,
  registryAppId: 778736539n,
  vaultAppId: 778736545n,
})
```

The frontend calls this in `lib/algorand.ts` after building its client. The CLI builds its own client from flags or env (see [`cli.md`](cli.md)). Every SDK read and write uses the configured session.

### Read campaigns

```ts
import { fetchCampaignIds, fetchCampaign, fetchChainTimestamp } from '@kasakame/sdk'

const ids = await fetchCampaignIds()
const now = await fetchChainTimestamp()
const campaign = await fetchCampaign(ids.values().next().value, now)
```

### Write through the wallet

Each write takes a `WalletSession` (`{ address, signer }`) so the wallet holds the keys:

```ts
import { pledge } from '@kasakame/sdk'

await pledge(appId, { address, signer }, amountMicroAlgos)
```

### Re-exports

The frontend exposes the SDK through `src/lib/claimtree.ts`, `src/lib/campaign.ts`, and `src/lib/transaction.ts`. These modules are the permanent frontend facade for the SDK, and the SDK owns the logic.

## Public API surface

The barrel file `src/index.ts` exports everything below. Generated clients live in `src/generated/` (gitignored) and are regenerated from the installed `@kasakame/contracts` ARC-56 specs; production code imports the clients only through `src/chain/clients.ts`, the generated contract error data through `src/codes.ts` and `src/errors.ts`, and the vocabulary through `src/events.ts`, `src/codes.ts`, and `src/operations.ts`. The lint zone enforces it.

### Operation contract

The barrel `src/index.ts` and its TypeScript declarations list every export, parameter, and return type. The generated `sdk-spec.yaml` is the machine-readable behavior contract; the tables below summarize the operations for readers. Pure helpers and mappers are exported alongside the operations and do not log or access the chain.

The operation registry lives in `projects/sdk/src/operations.ts`: it defines every operation with its kind and event slots. `src/events.ts` owns the event catalog, and `src/codes.ts` owns the code maps and types. They are normal committed TypeScript modules: `as const` keeps the literals, `satisfies` checks the shapes, and `typeof` derives the operation types. One named constant per operation (`PLEDGE`, `FETCH_CAMPAIGN`) and the `OPERATIONS` table are exported from `src/operations.ts`. `SdkOperation` and its read, write, and deployment subsets derive from the table keys and kinds. The table stays internal; the spec declarations live in `projects/sdk/spec/declarations.ts`.

Every public function has one role in `spec/public-api.ts`: `operation`, `span`, `helper`, `config`, or `build`; the non-operation roles are hand-written. Only operations have lifecycle events and an operation error contract.

Operations throw `SdkError` on a classified failure, except where the table names a nested partial outcome. The table names the expected lookup, skip, and partial outcomes; every other failure throws. Contract asserts classify as `contract` with a code from `CONTRACT_CODES`; input bounds classify as `validation`, a program hash mismatch classifies as `registry`, missing on-chain state classifies as `state`, and wallet failures use `wallet` or `session`.

#### Metadata schema

The runtime vocabulary is split by owner:

- `src/events.ts` — event names, levels, kinds, `SdkEventName`.
- `src/codes.ts` — `VALIDATION_CODES`, `LOOKUP_CODES`, `STATE_CODES`, `REGISTRY_CODES`, `WALLET_CODES`, `SESSION_CODES`, `NETWORK_CODES`, `CONTRACT_CODES`, `isCreatorOnlyErrorCode`, and their types. The flat code lists stay internal for exhaustiveness checks.
- `src/operations.ts` — one named constant per operation, the `OPERATIONS` table, operation kinds, events, and entry types.

They are normal TypeScript, committed and imported directly; there is no generated metadata. `as const` keeps the values literal, `satisfies` checks the shapes, and `typeof` derives the unions and entry types. Contract codes still come from the ARC-56-generated `src/generated/contract-errors.ts`. The package root exports every map and list, so consumers reference symbols instead of literals. Production code imports the named operation constant (`PLEDGE`, `FETCH_CAMPAIGN`) and the specific code family (`STATE_CODES.missingRegistry`, not a flat `CODES`), never a raw operation, event, or code string.

The spec-only data lives in `projects/sdk/spec/declarations.ts`: per-operation declared errors, contract method references, public roles, and `operationErrorCodes`. It is not built or shipped, and `scripts/spec.ts` plus its tests consume it. An offline test checks cross-references, unused metadata, and the docs tables.

#### Generated spec

`projects/sdk/scripts/spec.ts` emits `projects/sdk/sdk-spec.yaml`. It reads the public exports and TSDoc from `src/index.ts` with the TypeScript compiler API, the operation table from `src/operations.ts`, the event catalog from `src/events.ts`, and the declared errors, contract methods, and roles from `spec/`. The file has four sections: `exports`, `operations`, `events`, and `errors`.

`src/index.ts` carries a `@packageDocumentation` block, and every exported declaration carries a TSDoc summary. `npm run lint` enforces both. `npm run spec:report` copies the summaries into the spec; `npm run spec:check` keeps it current.

Run `npm run spec:report` to rewrite the spec. `npm run spec:check` regenerates it in memory and fails when the committed file differs; the `Check SDK` job runs that check. The spec is generated and committed, is never edited by hand, and is excluded from the npm package.

`*` means the operation's events in the logging catalog below: requested, success, failure, and skip where the operation has one.

#### Reads

| Operation | Returns | Lookup or skip | Events |
| --- | --- | --- | --- |
| `fetchChainTimestamp` | `bigint` | none | `chain.timestamp*` |
| `waitForIndexerRound`, `waitForIndexerCatchUp` | `void` | none | `indexer.wait*`, `indexer.timeout`, `indexer.wait-failed` |
| `fetchCampaign` | `CampaignViewModel` | throws `lookup` with `campaign-not-found`, `campaign-not-indexed`, or `not-a-campaign` | `campaign.read*` |
| `fetchCampaignHeader` | `CampaignHeader` | throws `lookup` with `campaign-not-found` or `campaign-not-indexed` | `campaign.header*` |
| `listCampaigns` | `CampaignListResult` | a missing registered id is skipped; other failures throw | `campaigns.list*` |
| `fetchMyPledgeTotal` | `bigint`; `0n` when no live leaves | none | `pledge.read*` |
| `fetchMyLeaves` | `BackerLeaf[]`; `[]` when none | none | `leaves.read*` |
| `fetchPledges`, `fetchSpends` | `PledgeEvent[]`, `SpendEvent[]` | none | `pledges.read*`, `spends.read*` |
| `fetchRegisteredCampaignIds` | `Set<bigint>` | none | `registry.scan*` |
| `isRegistered` | `boolean`; `false` when not registered or no Registry | none | `registry.is-registered*` |
| `fetchCampaignIds` | `Set<bigint>` | none | `campaigns.enumerate*` |
| `fetchVaultBox` | `VaultBoxView` | throws `lookup` with `vault-box-missing`; a wrong-length box throws `state` | `vault.box*` |
| `fetchVaultConfig` | `{ registryAppId; window; sweepTarget }` | none | `vault.config*` |
| `loadTree` | `TreeState` | none | `tree.load*` |
| `verifyDeployment` | `void` | no Registry is a skipped success; a mismatch throws `registry` | `deployment.*` |

#### Writes

| Operation | Returns | Skip or partial outcome | Events |
| --- | --- | --- | --- |
| `createCampaign` | `CreateCampaignResult` | registration failure is nested and does not throw; a skipped registration carries a `RegistrationSkipReason` | `campaign.create*`, `campaign.register*` |
| `registerCampaign` | `RegisterCampaignResult` | a `SkippedResult` when already registered or no Registry | `campaign.register*` |
| `pledge`, `cancelPledge` | `WriteConfirmation` | none | `pledge*`, `pledge.cancel*` |
| `refund` | `WriteConfirmation` | none | `refund*` |
| `claim` | `WriteConfirmation` | none | `claim*` |
| `deleteCampaign` | `WriteConfirmation` | the unregister step can be a skipped no-op | `campaign.delete*`, `campaign.unregister*` |
| `settleOpen` | `WriteConfirmation` | none | `vault.settle-open*` |
| `releaseClaimed` | `WriteConfirmation` | a missing box is a contract no-op | `vault.release-claimed*` |
| `finalize` | `WriteConfirmation` | none | `vault.finalize*` |

#### Lookups and skips

A lookup means the requested resource cannot be resolved. A public read throws `SdkError('lookup')` with a code from `LOOKUP_CODES` and logs the read's skip event once at `debug`. A skip means the operation intentionally performs no work. It returns a success result composed with `SkippedResult` (`skipped: true` and a `RegistrationSkipReason`), and logs the operation's skip event at `debug`. Chain operations never return `undefined` to signal either.

#### Codes and messages

`SdkError.type` and `SdkError.code` are stable public identifiers. `SdkError.code` is the `SdkErrorCode` union: the generated `ContractErrorCode` plus `LookupErrorCode`, `ValidationErrorCode`, `WalletErrorCode`, `SessionErrorCode`, `NetworkErrorCode`, `RegistryErrorCode`, and `StateErrorCode`. Each contract code is the slug of its assert message (`campaign is not open` becomes `campaign-is-not-open`), so the contract text is the source of truth and a new assert adds a code. Rewording an assert renames its code; the generated union and the consumer copy maps fail to compile, which makes the rename explicit. The message is developer-facing. `type` is derived from `code`; branch on `code` for behavior and use `type` for grouping and copy. `CONTRACT_ERRORS` pairs each assert message with its code; each family is a public literal type backed by a runtime map, and the `SdkErrorCode` union is the complete public set. `isCreatorOnlyErrorCode` is the shared check for the creator-only contract family. Consumers compare these maps, types, and predicates. When a consumer needs a decision the SDK does not express, add the symbol or predicate to the SDK. Do not match message text.

#### Result shapes

`WriteConfirmation` is the default write result. An operation gets a named result only when it adds fields or a non-throwing partial outcome. `SkippedResult` is the one skip shape: `skipped: true` plus a `RegistrationSkipReason`; `WriteConfirmation` carries neither field. `CreateCampaignResult` adds `appId`, `appAddress`, and the nested `registration` outcome. `RegisterCampaignResult` composes `WriteConfirmation` with `SkippedResult`, so a confirmation and a skipped result are its two arms. The nested `CampaignRegistrationResult` has three arms: success with transaction ids, skipped through `SkippedResult`, or failure with the classified `SdkError`. Its success arm carries only `txIds`; the top-level result already carries the campaign id and confirmation round, and no caller needs the nested round. `CreateCampaignResult` names the top-level create outcome; `CampaignRegistrationResult` names the registration step nested inside it. A failed registration does not throw because the campaign already exists.

### Naming

A function name describes its result and the source that produces it. Use `fetch` for chain, indexer, or contract reads; `get` for a cache or a synchronous lookup; `list` for a collection read; `load` for a composite read assembled from several reads; `send` for one submitted group; `submit` for a send that logs its final failure; `retryOn` for a submission repeated on a named recoverable failure; `fail` for a typed failure that is logged and thrown; `build` for transaction assembly without sending; and `decode`/`encode` for pure byte transforms. Pure mappers may name the result directly, such as `campaignFromHeader`.

Do not put cross-cutting behavior in a name. Classification, logging, and caching happen inside the operation; they are not the reason a function exists. Prefer returning the data the caller needs over a boolean predicate: classify once with `classifyError` and inspect `SdkError.type` or `SdkError.code`. The no-`is` rule applies to domain predicates: `isRegistered` is the one such predicate kept as-is because it mirrors the Registry contract's boolean question, while the local structural guards `isRecord` and `isUnknownArray` keep the TypeScript `is` convention. Event names are frozen by the logging catalog; operation keys follow the exported function name.

Deliberate exceptions: `isRegistered` mirrors the Registry contract and returns a boolean; `isRecord` and `isUnknownArray` are TypeScript type guards confined to `src/errors.ts`; `waitForIndexerCatchUpBestEffort` names its no-throw contract; `fetchPledges`/`loadPledges` and `fetchSpends`/`loadSpends` pair a classified public read with the raw composite it wraps.

### Module map

The domain modules are folders, one concern per file. `src/index.ts` re-exports the same public names, so imports from `@kasakame/sdk` are unchanged.

- `src/events.ts` - the typed event catalog: every event name, level, kind, and the derived `SdkEventName` union the logger accepts.
- `src/codes.ts` - the code module: the SDK-owned family maps, their types, `CONTRACT_CODES`, `isCreatorOnlyErrorCode`, `SdkErrorCode`, and the contract-code adapters. Flat code lists are derived from the maps inside the SDK. It imports the generated ARC-56 data directly.
- `src/operations.ts` - one named constant per operation (`PLEDGE`, `FETCH_CAMPAIGN`), the `OPERATIONS` table, operation kinds, nested events, and the derived entry types. It imports `EVENTS` from `src/events.ts`.
- `src/errors.ts` - the error behavior module: `SdkError`, `SdkErrorType`, the lookup table, the code-to-type map, the matcher, the classifier, and the stale/reroute predicates. It imports the code maps from `src/codes.ts`.
- `src/runtime/` - `config.ts` (the SDK session), `log.ts` (the structured logger, `logEvent`, `logAt`, and `createLevelLogger`), `specs-version.ts` (the generated contract version).
- `src/chain/` - `clients.ts` (session-bound generated clients), `bytes.ts` (uint64 encoding), `selectors.ts` (replayed ARC-4 selectors), `clock.ts` (chain timestamp), `indexer.ts` (indexer waiters), `reads.ts` (classified public reads and their skip and failure events), `failure-log.ts` (failure logging and validation), `fees.ts` (minimum fee), `vault.ts` (vault box and config reads, window math, address), `verify.ts` (deployment hash check).
- `src/claim-tree/` - `tree.ts` (leaves, append, root, frontier, node rows), `proof.ts` (path shape, auth paths, path and frontier blobs, base32), `fees.ts` (tree cap, OpUp iterations, and spend headroom), `indexer/` (`events.ts` pledge and spend replay, `load.ts` tree and leaf reads, `cache.ts` memoization), `claim-tree.vectors.ts` (committed differential vectors), `index.ts` (barrel).
- `src/campaigns/` - `decode.ts` (global state, box names, create args), `view.ts` (status and view model), `header.ts` (live and deleted headers), `discovery.ts` (registry and vault campaign enumeration), `read.ts` (viewer reads, list and detail lookup), `cache.ts` (list cache), `index.ts` (barrel).
- `src/transactions/` - `submit.ts` (submission wrappers and proof retry), `write-log.ts` (write event logging), `create.ts` (campaign creation), `register.ts` (registration box and retry), `pledge.ts` (pledge and cancel), `refund.ts` (backer refund), `claim.ts` (creator claim), `delete.ts` (creator delete; reads the vault's Registry when the session has none), `cleanup.ts` (settleOpen, releaseClaimed, finalize), `confirmation.ts` (write confirmations and skipped results), `index.ts` (barrel).
- `spec/declarations.ts` - spec-only declarations: per-operation error families and contract methods, `operationErrorCodes`, and `OPERATION_ROLES`. Not built or shipped; consumed by `scripts/spec.ts` and its tests.
- `spec/public-api.ts` - spec-only public role registry: every public function is an `operation`, `span`, `helper`, `config`, or `build`.
- `scripts/spec.ts` - the spec generator: reads the public exports and vocabulary tables with the TypeScript compiler API and writes `sdk-spec.yaml`.
- `scripts/generate-claimtree-vectors.ts` - regenerates the committed claim-tree vectors from the shared reference with `npm run generate:vectors`.
- `sdk-spec.yaml` - the generated, committed public spec. It records every export, operation, event, and error family; `spec:check` keeps it current.

### Specs version

`SPECS_VERSION` is generated by codegen from the `@kasakame/contracts`
package version (or the local contracts package version with `SDK_SPECS=local`)
and exported from the barrel:

```ts
import { SPECS_VERSION } from '@kasakame/sdk'
```

It records the contracts package version the generated clients were built
against. The same run emits `src/generated/contract-errors.ts` with each assert
message paired with its code, the codes grouped by contract and ABI method, and
one `CONTRACT_CODES` symbol per code; `src/errors.ts` consumes that data.

### Chain plumbing (`runtime/` and `chain/`)

```ts
interface SdkConfig {
  algorand: AlgorandClient
  registryAppId: bigint
  vaultAppId: bigint
}

interface SdkLogger {
  debug(event: string, context?: Record<string, unknown>): void
  info(event: string, context?: Record<string, unknown>): void
  warn(event: string, context?: Record<string, unknown>): void
  error(event: string, context?: Record<string, unknown>): void
}

type SdkLogLevel = 'debug' | 'info' | 'warn' | 'error'

function configureSdk(config: SdkConfig, logger?: SdkLogger): void
function createLevelLogger(minLevel: SdkLogLevel, sink: SdkLogger): SdkLogger
function fetchChainTimestamp(): Promise<bigint>
function waitForIndexerRound(round: bigint, timeoutMs?: number, pollMs?: number): Promise<void>
function waitForIndexerCatchUp(timeoutMs?: number, pollMs?: number): Promise<void>
```

`configureSdk` stores the session and installs an optional structured logger, defaulting to a no-op. The SDK never calls `console.*` and never configures AlgoKit's global logger. `createLevelLogger` wraps a sink and drops events below the chosen level, so each host exposes its own switch while the SDK always emits every event. An unconfigured session throws a validation `SdkError` before any chain call. `fetchChainTimestamp` reads the latest block header; use this, not `Date.now()`, for deadline and status decisions. The two waiters poll the indexer until it catches up to a round or to algod's tip.

### Logging

The catalog below is the frozen contract for the SDK logger (#691). `src/events.ts` is the single source for these names and levels; an offline test compares the catalog to this page. Event names are `<domain>.<action>.<phase>`: the name carries the operation and phase, so lifecycle events do not send an `operation` field. `SdkError.operation` stays on the thrown error for callers. Context keys are camelCase; a `?` marks an optional key. Values are JSON-safe: ids, amounts, and rounds are decimal strings, durations are milliseconds, and byte arrays are lowercase hex strings. Omit absent keys instead of sending `undefined`.

`debug` covers per-read and per-attempt detail, `info` covers configuration and confirmed operations, `warn` covers expected or recoverable failures, and `error` covers unexpected final failures. Every failure event chooses `warn` or `error` from the classified `SdkErrorType` and carries a nested `error` object. `indexer.wait.start` is a span boundary, not a completed operation; `indexer.wait.caught-up` closes the same span.

Logging is best-effort: `setSdkLogger` guards every sink call, so a throwing logger never changes a read or write result.

Timestamps and exit codes belong to the host (CLI, frontend, tests), not to the SDK event.

#### Common context

```jsonc
// requested
{ "appId?": "123", "sender": "KAS...", "position?": 4, "amount?": "1000000",
  "route?": "vault", "minFee": "1000", "extraFee": "2000" }

// created / registered / confirmed
{ "appId": "123", "sender": "KAS...", "txIds": ["..."], "confirmedRound?": "123457",
  "position?": 4, "amount?": "1000000", "durationMs": 1200 }

// skipped
{ "appId": "123", "reason": "no-registry" }

// failed
{ "appId?": "123", "sender?": "KAS...", "durationMs?": 120,
  "error": { "type": "contract", "code?": "...", "txId?": "...",
             "message": "...", "name": "SdkError" } }
```

Create sends `creator` instead of `sender` on `campaign.create.requested`, `.completed`, and `.failed`. The unregister step is not a send: `campaign.unregister.requested` carries `registryAppId` and omits the fee fields; the group fee is on `campaign.delete.requested`.

#### Runtime and deployment

| Event | Level | Context |
| --- | --- | --- |
| `sdk.configured` | `info` | `registryAppId`, `vaultAppId`, `specsVersion` |
| `chain.timestamp` | `debug` | `round`, `timestamp`, `durationMs` |
| `indexer.wait.start` | `debug` | `round`, `timeoutMs` |
| `indexer.wait.caught-up` | `debug` | `round`, `indexedRound`, `waitedMs` |
| `indexer.health-failed` | `debug` | `attempt`, `message` |
| `indexer.timeout` | `warn` | `round`, `lastIndexedRound?`, `timeoutMs`, `attempts`, `message?` |
| `indexer.wait-failed` | `warn` | `message` |
| `fees.minimum` | `debug` | `minFee` |
| `deployment.verified` | `debug` | `registryAppId`, `specsVersion`, `programHash`, `durationMs` |
| `deployment.skipped` | `debug` | `reason` |
| `deployment.failed` | `warn` or `error` | `appId`, `durationMs`, `error` |

#### Campaign and registry reads

| Event | Level | Context |
| --- | --- | --- |
| `campaigns.list` | `debug` | `registryAppId`, `registeredCount`, `returnedCount`, `failedCount`, `durationMs` |
| `campaigns.enumerate` | `debug` | `count`, `durationMs` |
| `campaign.header` | `debug` | `appId`, `deleted`, `status`, `durationMs` |
| `campaign.read` | `debug` | `appId`, `deleted`, `status`, `durationMs` |
| `campaign.read.skipped` | `debug` | `appId?`, `reason` |
| `campaign.recovered` | `debug` | `appId`, `source`, `status`, `raisedMicroAlgos` |
| `pledge.read` | `debug` | `appId`, `hasPledge`, `amount?`, `durationMs` |
| `campaign.decode.invalid-status` | `warn` | `appId`, `rawStatus` |
| `campaign.decode.invalid-box` | `debug` | `nameHex`, `prefix` |
| `registry.scan` | `debug` | `registryAppId`, `pages`, `boxes`, `decoded`, `durationMs` |
| `registry.is-registered` | `debug` | `appId`, `registered`, `durationMs` |
| `vault.scan` | `debug` | `vaultAppId`, `pages`, `boxes`, `decoded`, `durationMs` |

#### Vault reads

| Event | Level | Context |
| --- | --- | --- |
| `vault.box` | `debug` | `appId`, `boxStatus`, `paidIn`, `paidOut`, `settledAt`, `durationMs` |
| `vault.box.missing` | `debug` | `appId` |
| `vault.config` | `debug` | `registryAppId`, `window`, `sweepTarget`, `durationMs` |

#### Claim-tree reads

| Event | Level | Context |
| --- | --- | --- |
| `tree.load` | `debug` | `campaignId`, `pledges`, `spends`, `n`, `raised`, `cacheHits`, `durationMs` |
| `tree.cache.hit` | `debug` | `kind`, `key` |
| `tree.cache.evict` | `debug` | `kind`, `key`, `reason` |
| `leaves.read` | `debug` | `campaignId`, `address`, `count`, `durationMs` |
| `pledges.read` | `debug` | `campaignId`, `count`, `durationMs` |
| `spends.read` | `debug` | `campaignId`, `count`, `durationMs` |
| `indexer.replay` | `debug` | `campaignId`, `pages`, `blocks` |
| `replay.invalid` | `warn` | `campaignId`, `selector`, `reason` |

#### Read failures and skips

| Event | Level | Context |
| --- | --- | --- |
| `chain.timestamp.failed` | `warn` or `error` | `durationMs`, `error` |
| `campaign.header.failed` | `warn` or `error` | `appId`, `durationMs`, `error` |
| `campaign.read.failed` | `warn` or `error` | `appId`, `durationMs`, `error` |
| `campaigns.list.failed` | `warn` or `error` | `durationMs`, `error` |
| `campaigns.enumerate.failed` | `warn` or `error` | `durationMs`, `error` |
| `registry.scan.failed` | `warn` or `error` | `appId`, `durationMs`, `error` |
| `registry.is-registered.failed` | `warn` or `error` | `appId`, `durationMs`, `error` |
| `vault.box.failed` | `warn` or `error` | `appId`, `durationMs`, `error` |
| `vault.config.failed` | `warn` or `error` | `appId`, `durationMs`, `error` |
| `tree.load.failed` | `warn` or `error` | `appId`, `durationMs`, `error` |
| `leaves.read.failed` | `warn` or `error` | `appId`, `durationMs`, `error` |
| `pledge.read.failed` | `warn` or `error` | `appId`, `durationMs`, `error` |
| `pledges.read.failed` | `warn` or `error` | `appId`, `durationMs`, `error` |
| `spends.read.failed` | `warn` or `error` | `appId`, `durationMs`, `error` |
| `campaign.header.skipped` | `debug` | `appId`, `reason` |
| `registry.is-registered.skipped` | `debug` | `appId`, `reason` |

A `429` or a malformed box is a failure; a lookup is a skip. The per-domain tables list `campaign.read.skipped`, `vault.box.missing`, and `deployment.skipped`; `campaign.read.skipped` also covers an indexer `not found` response.

#### Writes and deployment

| SDK call | requested (debug) | success (info) | failed (warn or error) | skipped (debug) |
| --- | --- | --- | --- | --- |
| `createCampaign` | `campaign.create.requested` | `campaign.create.created`, `campaign.create.completed` | `campaign.create.failed` | — |
| `registerCampaign` | `campaign.register.requested` | `campaign.register.registered` | `campaign.register.failed` | `campaign.register.skipped` |
| `pledge` | `pledge.requested` | `pledge.confirmed` | `pledge.failed` | — |
| `pledgeGroup` | `pledge.prepared` | — | — | — |
| `cancelPledge` | `pledge.cancel.requested` | `pledge.cancel.confirmed` | `pledge.cancel.failed` | — |
| `refund` | `refund.requested` | `refund.confirmed` | `refund.failed` | — |
| `refundGroup` | `refund.prepared` | — | — | — |
| `claim` | `claim.requested` | `claim.confirmed` | `claim.failed` | — |
| `deleteCampaign` | `campaign.delete.requested` | `campaign.delete.confirmed` | `campaign.delete.failed` | — |
| unregister step | `campaign.unregister.requested` | `campaign.unregister.confirmed` | — | `campaign.unregister.skipped` |
| `settleOpen` | `vault.settle-open.requested` | `vault.settle-open.confirmed` | `vault.settle-open.failed` | — |
| `releaseClaimed` | `vault.release-claimed.requested` | `vault.release-claimed.confirmed` | `vault.release-claimed.failed` | — |
| `finalize` | `vault.finalize.requested` | `vault.finalize.confirmed` | `vault.finalize.failed` | — |
| `verifyDeployment` | — | `deployment.verified` | `deployment.failed` | `deployment.skipped` |

Operation fields:

- **create**: `creator`, `title`, `goalMicroAlgos`, `deadlineSeconds`, and `metadataUri` on `.requested`, `.failed`, and `.completed`; `appAddress` on `.created` and `.completed`; `registered`, `createTxIds`, and `registerTxIds?` on `.completed`.
- **register**: `message` and `txId?` on `.skipped` when the reason is `already-registered`.
- **pledge, cancel, refund, claim**: `position` and `amount`.
- **refund**: `route` on `.requested` and `.prepared`; `refund.reroute` stays as the decision event.
- **delete**: `unregister` on `.requested`, `.confirmed`, and `.failed`; `minFee` and the group total `extraFee` on `.requested`; the full group `txIds` on `.confirmed`.
- **unregister**: `registryAppId` on `.requested` and `.confirmed`; its own `txIds` on `.confirmed`.
- **group builders**: `txCount` on `.prepared`.

`campaign.create.created` fires immediately after the create send, before registration. `campaign.create.completed` fires after registration with `registered` and the tx ids, and stays at `info` when `registered` is false because the campaign exists. A create send failure emits `campaign.create.failed` and no `.created` or `.completed`.

Delete keeps one atomic group `[unregister, delete]` and one send. It logs `campaign.unregister.requested` or `.skipped` first, then `campaign.delete.requested`; after the send it logs `campaign.unregister.confirmed` (when the step is included) and `campaign.delete.confirmed`. A group failure emits one `campaign.delete.failed`; the nested `error.txId` names the transaction that rejected.

Every failure event carries `appId?`, `durationMs?`, and `error`. The `error` object has `type`, `code?`, `txId?`, `message`, `name`, `pc?`, and `trace?`; `trace` is capped at 20 lines. A terminal failure produces one event, including its diagnostics.

#### Detail events

| Event | Level | Context |
| --- | --- | --- |
| `refund.reroute` | `debug` | `appId`, `type`, `code?`, `message`, `txId?`, `position`, `amount` |
| `pledge.proof-retry` | `debug` | `appId`, `position?`, `amount?`, `message`, `txId?` |
| `pledge.cancel.proof-retry` | `debug` | `appId`, `position?`, `amount?`, `message`, `txId?` |
| `refund.proof-retry` | `debug` | `appId`, `position?`, `amount?`, `message`, `txId?` |

`contract`, `lookup`, `validation`, `wallet`, and `session` log at `warn`; `registry`, `state`, `network`, and `unknown` log at `error`. The failure event's nested `error` carries the TEAL `pc` and at most 20 trace lines when they exist; there is no separate diagnostic event.

Enumerated context values:

- `route`: `campaign` or `vault`.
- `status`: `open`, `successful`, or `failed`; `campaign.recovered` reports the raw header status, so it can also be `claimed`.
- `boxStatus`: `1` (open), `2` (failed), or `3` (claimed).
- `source`: `vault-box`, `claim-history`, or `fallback`.
- `kind`: `calls` or `block`.
- `reason`: `lookup`, `not-indexed`, `not-campaign`, `missing-box`, `no-registry`, `already-registered`, `load-failed`, `cleared`, `evicted`, or `short-args`.
- `rawStatus`: a decimal string, or `missing` when the status key is absent.

Never log mnemonics, secret keys, signing material, signed or unsigned transaction bytes, wallet session tokens, API tokens, or raw HTTP request configuration and headers. Addresses, app ids, tx ids, amounts, rounds, operation names, error messages, types, codes, and truncated TEAL `pc` and trace lines are safe.

The CLI uses `--log-level` (or `--verbose` for `debug`), the frontend reads `VITE_LOG_LEVEL` in development, and the SDK LocalNet fixture reads `KASAKAME_TEST_LOG`. See [frontend logging](frontend.md#logging), [CLI verbose diagnostics](cli.md#verbose-diagnostics), and [test logging](testing.md#test-logging).

### Claim-tree reads and replay (`claim-tree/`)

The public claim-tree types and reads:

```ts
interface PledgeRecord {
  backer: string
  amount: bigint
  txidHex: string
}

interface TreeState {
  leaves: Uint8Array[]
  raised: bigint
}

interface BackerLeaf {
  position: number
  amount: bigint
  txidHex: string
}

const MAX_TREE_SIZE: bigint
function refundOpUpIterations(n: bigint, k: bigint): number
```

`MAX_TREE_SIZE` is the shared tree cap; `refundOpUpIterations` returns the 700-op top-ups a spend funds at the current tree size. The leaf, node, frontier, and path builders are internal to the SDK.

Replay over the configured indexer:

```ts
interface PledgeEvent extends PledgeRecord {
  round: bigint
}

interface SpendEvent {
  position: number
}

interface SpendOptions {
  vaultFallback?: boolean
}

function fetchPledges(campaignId: bigint, vaultAddress: string): Promise<PledgeEvent[]>
function fetchSpends(campaignId: bigint, vaultId: bigint, options?: SpendOptions): Promise<SpendEvent[]>
function loadTree(campaignId: bigint, vaultId: bigint, vaultAddress: string, options?: SpendOptions): Promise<TreeState>
function fetchMyLeaves(campaignId: bigint, address: string, options?: SpendOptions): Promise<BackerLeaf[]>
function clearTreeCache(): void
```

`loadTree` replays pledges in chain order, then nulls spent positions. `fetchMyLeaves` returns the viewer's unspent leaves, which drive refund and cancel buttons and the pledge total. The replay assumes every pledge and spend is a **top-level** block transaction; the contracts enforce that with `Global.callerApplicationId == 0`, so an app-created inner group is rejected rather than silently producing a tree the SDK cannot rebuild.

New vault refunds declare the campaign as a foreign app, so the campaign-scoped query returns them without a vault scan. `vaultFallback` defaults to true and, for refunds created before that reference existed, scans the vault from the campaign's first confirmed round. Open and claimed campaigns pass false because only a failed vault box can refund. The campaign history is cached; the bounded vault fallback is not. The SDK's write helpers clear the replay cache internally; `clearTreeCache` is an escape hatch for an external mutation. The memo is capped at 32 entries per map, evicting the least recently used entry and promoting hits so recently read campaigns stay cached.

`loadTree` logs `tree.load` with the pledge and spend counts, tree length, raised total, cache hits, and duration. Every top-level replay logs `indexer.replay` with the indexer pages fetched and block reads performed; memoized campaign calls and blocks add no pages or reads on a repeat replay, while the bounded vault fallback still fetches its page. `fetchMyLeaves` logs `leaves.read` with the live leaf count and duration. Cache reuse and eviction log `tree.cache.hit` and `tree.cache.evict`; the eviction reason is `evicted`, `load-failed`, or `cleared`. A matched spend selector whose position argument is missing or not eight bytes logs `replay.invalid` at `warn` and throws, so a malformed spend cannot leave a spent leaf live.

### Campaign reads (`campaigns/`)

```ts
type CampaignStatus = 'open' | 'successful' | 'failed'

interface CampaignViewModel {
  id: bigint
  creator: string
  title: string
  metadataUri: string
  goalMicroAlgos: bigint
  raisedMicroAlgos: bigint
  deadlineSeconds: bigint
  status: CampaignStatus
  claimed: boolean
  myPledgeMicroAlgos?: bigint
  deleted?: boolean
}

interface CampaignHeader {
  id: bigint
  creator: string
  title: string
  metadataUri: string
  goalMicroAlgos: bigint
  deadlineSeconds: bigint
  raisedMicroAlgos: bigint
  status: 'open' | 'failed' | 'claimed'
  deleted: boolean
}

interface CampaignReadFailure {
  appId: bigint
  type: SdkErrorType
  code?: SdkErrorCode
}

interface CampaignListResult {
  campaigns: CampaignViewModel[]
  nowSeconds: bigint
  failures: CampaignReadFailure[]
}

function campaignStatus(header: CampaignHeader, nowSeconds: bigint): 'open' | 'successful' | 'failed'
function campaignFromHeader(header: CampaignHeader, nowSeconds: bigint): CampaignViewModel
function fetchMyPledgeTotal(appId: bigint, address: string): Promise<bigint>
function fetchRegisteredCampaignIds(registryId: bigint): Promise<Set<bigint>>
function isRegistered(appId: bigint): Promise<boolean>
function fetchCampaignIds(): Promise<Set<bigint>>
function getCachedCampaigns(): { campaigns: CampaignViewModel[]; nowSeconds: bigint } | undefined
function setCachedCampaigns(result: { campaigns: CampaignViewModel[]; nowSeconds: bigint }): void
function clearCachedCampaigns(): void
function listCampaigns(viewerAddress?: string): Promise<CampaignListResult>
function fetchCampaign(appId: bigint, nowSeconds: bigint, viewerAddress?: string): Promise<CampaignViewModel>
function fetchCampaignHeader(appId: bigint): Promise<CampaignHeader>
```

`fetchCampaignIds` unions Registry-registered ids with vault-box ids, so deleted-but-unfinalized campaigns still surface. `campaignStatus` derives the display word: `successful` when claimed or goal-reached, `failed` when the campaign settled failed, filled its tree at the cap with the goal missed, or passed its deadline unfunded, `open` otherwise. The header carries `n`, so the cap check applies before the deadline. `claimed` keeps the raw Claimed fact, so actions can tell a funded campaign awaiting claim from one already claimed (the display word is `successful` for both). `isRegistered` checks the Registry box and returns a boolean, false when the app is not registered or no Registry is configured. `fetchMyPledgeTotal` returns `0n` when the viewer has no live leaves. `fetchCampaign` and `fetchCampaignHeader` throw `SdkError('lookup')` with a `LOOKUP_CODES` code when the requested app is absent or is not a campaign. For deleted campaigns, `fetchCampaignHeader` decodes the creation transaction's ARC-56 tuple, recovers the live total from the vault box, and, once the box is released, recovers a claimed campaign's status and total from the delete and claim transactions, falling back to `failed` when the creation args are missing and no claim exists; `fetchCampaign` recovers the same fields through it and logs `campaign.recovered` with the source, status, and raised total. `campaignFromHeader` maps either header to the view model (deriving the display status), so the detail view and the deleted section of the browse list agree on a deleted campaign. `listCampaigns` keeps the campaigns whose lookup succeeded when one registered id fails, logs `campaign.read.failed` at `warn` with the app id, and returns the failed ids with their type and code in `failures`; a missing registered id is skipped, and a failed Registry or timestamp read still rejects the call. `fetchCampaign` logs `campaign.read` with the app id, deleted flag, display status, and duration, or `campaign.read.skipped` when the indexer knows no app (`not-indexed`), the app is not a campaign (`not-campaign`), or the lookup is not found (`lookup`).

### Writes (`transactions/`)

```ts
interface WalletSession {
  address: string
  signer: TransactionSigner
}

interface VaultBoxView {
  paidIn: bigint
  paidOut: bigint
  status: number
  settledAt: bigint
}

interface WriteConfirmation {
  txIds: string[]
  confirmedRound?: bigint
  appId?: bigint
  position?: number
  amount?: bigint
}

type RegistrationSkipReason = 'no-registry' | 'already-registered'

interface SkippedResult {
  skipped: true
  reason: RegistrationSkipReason
}

function classifyError(error: unknown): SdkError
function fetchVaultBox(appId: bigint): Promise<VaultBoxView>
function fetchVaultConfig(): Promise<{ registryAppId: bigint; window: bigint; sweepTarget: string }>
function refundWindowEndsAt(settledAt: bigint, window: bigint): bigint
type CampaignRegistrationResult =
  | { ok: true; txIds: string[] }
  | ({ ok: true } & SkippedResult)
  | { ok: false; error: SdkError }
interface CreateCampaignResult extends WriteConfirmation {
  appId: bigint
  appAddress: string
  registration: CampaignRegistrationResult
}
type RegisterCampaignResult =
  | (WriteConfirmation & { skipped?: false })
  | (WriteConfirmation & SkippedResult)

function createCampaign(
  session: WalletSession,
  title: string,
  metadataUri: string,
  goalMicroAlgos: bigint,
  deadlineSeconds: bigint,
): Promise<CreateCampaignResult>
function registerCampaign(appId: bigint, session: WalletSession): Promise<RegisterCampaignResult>
function verifyDeployment(): Promise<void>
function pledge(appId: bigint, session: WalletSession, amountMicroAlgos: bigint): Promise<WriteConfirmation>
function cancelPledge(appId: bigint, session: WalletSession, leaf: BackerLeaf): Promise<WriteConfirmation>
function refund(appId: bigint, session: WalletSession, leaf: BackerLeaf): Promise<WriteConfirmation>
function claim(appId: bigint, session: WalletSession): Promise<WriteConfirmation>
function deleteCampaign(appId: bigint, session: WalletSession): Promise<WriteConfirmation>
function settleOpen(appId: bigint, session: WalletSession): Promise<WriteConfirmation>
function releaseClaimed(appId: bigint, session: WalletSession): Promise<WriteConfirmation>
function finalize(appId: bigint, session: WalletSession): Promise<WriteConfirmation>
```

The Registry fixes the Campaign program hash at `create`, so an SDK built from another contracts bundle would create a campaign that `register` rejects. `verifyDeployment` compares the hash embedded in the generated Campaign spec (`sha256(itob(approval.length) ‖ approval ‖ clear)`) with the Registry's `campaignProgramHash`; `createCampaign` runs it before building `create`, and callers can also run it at startup. A mismatch throws before any transaction, naming the Registry hash and the contracts version (`SPECS_VERSION`); a Registry read failure throws too, and no Registry configured is a no-op.

Creation sends `create`, then registers with the Registry in a second group because registration references the app id from the creation round. If registration fails, `createCampaign` returns the app id with `registration: { ok: false, error }` and the classified `SdkError` (type, code, tx id, and message); the SDK logs one `campaign.register.failed` for that step. A landed registration returns `{ ok: true, txIds }`; a skipped one returns `{ ok: true, skipped: true, reason }` with a `RegistrationSkipReason`. `registerCampaign` retries without recreating the campaign, and treats an already-registered or no-Registry result as a skipped success. A stale Campaign program hash cannot be repaired by retrying: register against a Registry with the matching hash, or delete the pristine campaign with the same `[unregister, delete]` group and recreate it with the matching SDK. Pledges are one atomic group `[pay, campaign.pledge, vault.credit]` with a freshly rebuilt frontier and one stale-proof retry. The order is load-bearing: the payment must immediately precede `pledge`, the matching `credit` must immediately follow it and be last, and the vault requires that pledge immediately before the credit (both NoOp; no standalone credits/donations). Refunds route by vault box state: an open box goes through the campaign, a failed box goes straight to `vault.refund` and declares the campaign as a foreign app so campaign-scoped indexer reads see it. If the box settles or the campaign app disappears between the read and the send, the SDK re-reads the box and retries the route once; `campaign is not refundable` is a real state failure, not a routing retry. Delete groups `[unregister, delete]` atomically: the Registry requires the delete immediately after unregister, and the campaign requires the unregister immediately before it (both NoOp). An unregistered campaign's unregister no-ops, so the same group cleans up a registration that never landed. Delete settles in O(1) on every path.

`fetchVaultBox` throws `SdkError('lookup')` with code `vault-box-missing` when the box is missing, logging `vault.box.missing` at `debug`; a present box logs `vault.box` with the decoded state and read duration. A box with the wrong byte length throws `SdkError('state')` naming the app id and actual length, so `finalize` cannot underfund the sweep or route a refund on corrupted data. Network, auth, and server errors propagate.

`pledge` and `refund` are the build-and-send wrappers, including the indexer waits and stale-proof retry. The internal `pledgeGroup` and `refundGroup` builders return the same groups without sending.

The wait after a confirmed write is best-effort: if the indexer or algod read is briefly unavailable, the SDK returns the confirmed result instead of reporting the write as failed, and the next read retries. Waits before a write still fail loudly, because a fresh tree cannot be built without the indexer.

Every write helper resolves with a `WriteConfirmation`: the base32 `txIds`, the `confirmedRound` when the node returned it, and the operation-specific fields (`appId`, `position`, `amount`). `registerCampaign` composes a `SkippedResult` instead when it sends nothing, and `createCampaign` also returns the nested `registration` result. The frontend uses the round and first tx id for the success message and Lora link; the CLI prints both.

Each send logs its operation request event (`<operation>.requested`) with the app id, sender, position or amount, route, minimum fee, and extra fee. The internal build-only `pledgeGroup` and `refundGroup` log `pledge.prepared` and `refund.prepared` with the transaction count and route. The success event (`<operation>.confirmed`, `campaign.create.created`/`.completed`, or `campaign.register.registered`) carries the sender, every tx id, and the elapsed milliseconds; a confirmation with no tx ids logs the same event at `warn`. `registerCampaign` returns `{ skipped: true, reason }` and logs `campaign.register.skipped` when there is no Registry or the campaign is already registered; create-time registration logs its own `campaign.register.requested`/`.registered` pair, and `deleteCampaign` logs `campaign.unregister.skipped` for a skipped unregister step while still sending the delete.

### Error and log model

`SdkError` is the only public failure type. `classifyError` turns an unknown chain, indexer, network, wallet, session, or simulation failure into that type; it never logs and returns the same object when the supplied context adds nothing. It recognizes wallet rejections and dead sessions before the generic fallback, so consumers branch on `wallet` or `session` instead of matching vendor message text. The SDK constructs errors directly when it already knows the cause: `SdkError.fromCode` at construction sites and `validationFailure` for a missing bytecode spec.

The wrappers split by ownership:

| Boundary | Returns | Logs |
| --- | --- | --- |
| `read` | value, or `undefined` for a configured skip (internal) | failure through `logFailure`, or skip at `debug` |
| `send` | `{ value } \| { error }` | nothing for the final outcome |
| `submit` | value, or throws | final failure, then throw |
| `retryOnStaleProof` | `{ value } \| { error }` | retry event only |

`send` and `retryOnStaleProof` return the classified error because their callers decide: `createCampaign` treats `campaign-already-registered` as a skipped success, and `refund` re-routes when `isReroutable` matches. `read` and `submit` are public boundaries, so they decide the final outcome and throw.

Success is logged by the operation that owns the result (`campaign.read`, `pledge.read`, `campaign.create.created`, and so on), because only that function has the domain details. Failure and skip are logged by the wrapper that decides them. `logFailure` centralizes the failure policy: the operation's frozen failure event, the `warn`/`error` level from `SdkError.type`, and the nested error shape, including `pc` and `trace` when present.

Fixed-level events go through `logEvent(event, context)`, which selects the catalog level from the event object. `logAt(level, event, context)` is reserved for the two computed levels: a failure's warn/error level and the empty-`txIds` warning on a confirmed write. Public reads open a `startRead(operation, { appId? })` scope; its `success` fills the app id and duration, and its `skip` logs the operation's skip event.

The operation key selects the failure event; the event names the operation and phase. `code` is the stable identity of a contract assert. `ContractErrorCode` is the generated literal union, `CONTRACT_ERRORS` pairs each assert message with its code, and `CONTRACT_CODES` is the runtime symbol map; iterate `Object.values(CONTRACT_CODES)` for the code list. A new assert adds a code and a failure event, not a new event name per code.

`LOOKUP_CODES` maps the four expected read lookups: `campaign-not-found`, `campaign-not-indexed`, `not-a-campaign`, and `vault-box-missing`. `LOOKUP_ERRORS` maps each code to its internal skip reason and developer message. They use `type: 'lookup'` and do not appear in `CONTRACT_CODES`.

### Errors

Operations reject with `SdkError`, which preserves the original message and adds stable facts:

```ts
class SdkError extends Error {
  type: SdkErrorType
  code?: SdkErrorCode
  operation?: SdkOperation
  appId?: bigint
  txId?: string
  pc?: number
  trace?: readonly string[]
  cause?: unknown
  details?: unknown
}
```

`SdkWriteOperation` lists the transaction senders, `SdkReadOperation` the public reads, and `SdkDeploymentOperation` is `verifyDeployment`; the deployment check reads the Registry program hash and sends nothing. `SdkOperation` is the union of the generated operation table keys and is what `SdkError.operation` carries. The operation key is the exported function name, and a test keeps every public function classified as an operation or a non-operation helper.

`pc` and `trace` come from a `LogicError`: the program counter and up to 20 TEAL lines around it. The logger includes them in the failure event's nested `error` object. Read failures use the frozen `SdkReadOperation` keys such as `fetchCampaign`, `fetchVaultBox`, and `loadTree`; write helpers use `SdkWriteOperation`.

`classifyError` returns the same `SdkError` when the supplied context adds nothing. When the context fills a missing `operation`, `appId`, or `txId`, it returns a merged error that keeps the type, code, message, details, `pc`, and `trace`, and stores the original error as `cause`.

Submission wrappers return `{ value } | { error: SdkError }` internally. `send` and `retryOnStaleProof` return the classified error without throwing; `submit` logs it and throws, so public writes still throw one `SdkError`. Callers inspect `outcome.error` instead of classifying the same failure again.

`fetchVaultConfig` logs `vault.config` with the registry id, refund window, sweep target, and duration once all three read, and throws a state `SdkError` with the vault app id and the missing key when the vault does not expose its registry, refund window, or sweep target.

Public reads run through `read`. A thrown read failure becomes an `SdkError` with the read operation and app id, and logs the read's failure event (`campaign.read.failed`, `tree.load.failed`, and so on) through `logFailure` at `warn` for an expected failure or `error` for a network or unknown failure. The event carries `durationMs` and a nested `error`; when a `pc` or `trace` exists, the nested error carries it. A lookup logs the read's skip event at `debug`; the public wrapper then throws `SdkError('lookup')` with a code from `LOOKUP_CODES` and does not log a second failure. Internal callers that need an optional value catch that code. Pure mappers and cache getters keep `undefined` for a domain miss; operation reads do not.

`classifyError` is the boundary normalizer: the SDK calls it on send and read failures, and consumers call it on any caught error. It reads `LogicError.led.msg` from generated-client sends, or finds the contract assert inside a generic simulate error, so helpers never match prose. The types are:

| Type | Meaning | Log level |
| --- | --- | --- |
| `contract` | A contract assert rejected the write. | `warn` |
| `lookup` | A read could not resolve the resource: not found, not indexed, not a campaign, or vault box missing. | `warn` |
| `validation` | The SDK configuration or package integrity was rejected before submission (spec missing, SDK not configured). | `warn` |
| `wallet` | The wallet rejected or dismissed the signing request. | `warn` |
| `session` | The wallet session is missing, expired, or disconnected. | `warn` |
| `network` | The node or indexer was unreachable, timed out, was rate-limited, or returned a server error. | `error` |
| `registry` | The Registry expects another Campaign program hash. | `error` |
| `state` | On-chain state is missing or malformed, such as a vault field or box length. | `error` |
| `unknown` | Anything the classifier does not recognize. | `error` |

#### Operation error contract

Every operation declares its operation-specific codes in `spec/declarations.ts`; the universal families are declared in the same file:

- Every operation can fail with `sdk-not-configured` (`validation`), any `network` code, or a codeless `unknown`.
- Every write can also fail with any `wallet` or `session` code.

The `contract` family comes from the generated `contractErrorsForMethods` helper over the generated per-method map and the methods each operation lists; `operationErrorCodes` combines it with the universal families. `createCampaign` lists `Campaign.create` and `Registry.register` plus the deployment error families because it verifies the Registry first. `validationFailure` accepts only the validation codes declared for its operation, so a new SDK validation throw cannot bypass the declaration.

| Operation | Kind | Operation-specific families | Contract methods |
| --- | --- | --- | --- |
| `createCampaign` | write | validation: missing-bytecode; contract; registry: hash-mismatch | `Campaign.create`, `Registry.register` |
| `registerCampaign` | write | contract | `Registry.register` |
| `verifyDeployment` | deployment | validation: missing-bytecode; registry: hash-mismatch | - |
| `pledge` | write | contract | `Campaign.pledge`, `ClaimsVault.credit` |
| `cancelPledge` | write | contract | `Campaign.cancelPledge` |
| `refund` | write | contract; state: invalid-box | `Campaign.refund`, `ClaimsVault.refund` |
| `claim` | write | contract | `Campaign.claim` |
| `deleteCampaign` | write | contract; state: missing-registry, missing-refund-window, missing-sweep-target | `Registry.unregister`, `Campaign.delete` |
| `settleOpen` | write | contract | `ClaimsVault.settleOpen` |
| `releaseClaimed` | write | contract | `ClaimsVault.releaseClaimed` |
| `finalize` | write | contract; state: invalid-box | `ClaimsVault.finalize` |
| `fetchChainTimestamp` | read | none | - |
| `fetchCampaignHeader` | read | lookup: campaign-not-found, campaign-not-indexed; state: invalid-box | - |
| `fetchCampaign` | read | lookup: campaign-not-found, campaign-not-indexed, not-a-campaign; state: invalid-box | - |
| `listCampaigns` | read | state: invalid-box | - |
| `fetchMyLeaves` | read | none | - |
| `fetchMyPledgeTotal` | read | none | - |
| `loadTree` | read | none | - |
| `fetchPledges` | read | none | - |
| `fetchSpends` | read | none | - |
| `fetchVaultBox` | read | lookup: vault-box-missing; state: invalid-box | - |
| `fetchVaultConfig` | read | state: missing-registry, missing-refund-window, missing-sweep-target | - |
| `fetchRegisteredCampaignIds` | read | none | - |
| `fetchCampaignIds` | read | none | - |
| `isRegistered` | read | none | - |

`src/errors.ts` defines the taxonomy, matcher, and classifier; `chain/failure-log.ts` logs the classified failure and handles validation. Codegen reads every ARC-56 `sourceInfo` map and emits one `[message, code]` pair per unique assert message, longest text first. Every contract code maps to `contract`. The lookup family covers the four read outcomes; the other families cover the failures the SDK can act on. Each family is a public literal type backed by a runtime map, and the `SdkErrorCode` union is the complete public set.

`SdkError.fromCode(code, message, options)` derives the type from the code family; `SdkError.fromType(type, message, options)` covers a failure with no specific code. Stale-proof retry and refund routing are behavior, not types: the SDK's internal `isStaleProof` checks the two stale contract codes, and `isReroutable` checks a lookup or `campaign-is-not-open`.

`CONTRACT_ERRORS` is the generated message-to-code table; `CONTRACT_CODES` is the symbol map, and `ContractErrorCode` is the literal union of its values. `CONTRACT_ERROR_CODES_BY_METHOD` groups those codes by contract and ABI method, including asserts in helper subroutines reachable from each method; codegen fails when an assert has no owning method. The generated `contractErrorsForMethods` helper feeds the operation entries and stays internal. `SdkErrorCode` is the union of `ContractErrorCode` and the client-side family types. Consumer copy maps are `Partial<Record<SdkErrorCode, string>>`: a code either has dedicated copy or appears in the consumer spec's deliberate fallback list, and a new code fails the test with the missing code named.

The contracts enforce the title, metadata URI, goal, deadline, and pledge bounds. The SDK forwards caller values unchanged; consumers such as the frontend validate input before calling it. The contract remains the source of truth.

`settleOpen`, `releaseClaimed`, and `finalize` are the permissionless cleanup helpers. `settleOpen` settles a failed campaign whose creator is gone while the campaign app still exists, after which refunds go through the vault. `releaseClaimed` releases a claimed campaign's vault box, recovering its minimum balance; a missing box is a no-op. `finalize` sweeps a settled-failed campaign's residual to the sweep target and releases its box once the refund window closes or the box is fully paid out; it funds the residual payment's inner fee from the vault box.

## Design decisions

- **One explicit setup call instead of singletons.** An SDK cannot depend on Vite or React, so you call `configureSdk` once at startup. The frontend passes its `AlgorandClient`; the CLI builds one from flags or env.
- **Structural, framework-free types.** `WalletSession` uses algosdk's `TransactionSigner` with no wallet dependency. Indexer and algod access go through the configured `AlgorandClient`.
- **Host-provided classes are peers.** `@algorandfoundation/algokit-utils` and
  `@kasakame/constants` are peer dependencies. The consumer creates the
  `AlgorandClient`; a second copy could mismatch types or runtime classes. The
  generated clients resolve the same peer.
- **Released interfaces are the default inputs.** The SDK builds against the installed `@kasakame/contracts` package: `scripts/codegen.ts` reads `node_modules/@kasakame/contracts/dist/arc56` and regenerates clients with its own pinned generator. `SDK_SPECS=local` reads `projects/contracts/smart_contracts/artifacts` and is the explicit override inside a change set that modifies the contracts. The published SDK ships the generated clients; building locally needs the released package installed (or `SDK_SPECS=local` after a contracts build).
- **Generated clients are build output; the ARC-56 spec is the interface.** `*Client.ts` stays gitignored; specs are read from the package (or locally) and never committed. The SDK regenerates clients from specs and tags them `// @ts-nocheck` (they do not pass the strict compiler). Clients never travel between packages.
- **The SDK returns protocol-shaped data; views stay in the frontend.** `CampaignViewModel`, messages, navigation, and disconnect handling stay in the frontend. The stale-proof retry policy moves to the SDK because the CLI needs it; the error-to-message mapping stays in the frontend.
- **Upload auth stays out.** Backend sign-in flows are backend-coupled, not chain logic.
- **A deleted campaign recovers its claimed status and total from history.** Once `notifyDelete`, `releaseClaimed`, or `finalize` releases the vault box, `headerFromApplication` reads the delete transaction's inner `notifyDelete` call to mark the campaign claimed, then reads the claim transaction's `payClaim` payment into `raisedMicroAlgos`. Failed and pristine campaigns keep the `open` / `0n` fallback, as does a missing deletion or claim record; without creation args the fallback is `failed`, because a zero goal would otherwise compare as reached.

## Conventions

Mirror the frontend: ESLint and Prettier config copies, strictest tsconfig trio, Vitest with the 100 percent line, branch, and function gate, specs colocated (`*.spec.ts`) in each module folder; `chain` and the public barrel keep their specs at the `src/` root. Commit scope `sdk`.

LocalNet integration lives in `test/00-open-campaign.test.ts` through
`test/10-bad-path-smoke.test.ts`, with shared fixtures under `test/utils/`.
`npm run test:integration` runs the numbered files in path order against a live
LocalNet; the suite is excluded from `npm test` and coverage. Each file deploys
its own Registry + ClaimsVault from the generated clients' ARC-56 bytecode and
runs one lifecycle or scale scenario. The file and tag map is in
[`testing.md`](testing.md#sdk-localnet-integration). The clients decide which
contracts are under test: the installed contracts package by default, or the
local artifacts after `SDK_SPECS=local npm run codegen`.

## Release info

- Version `0.3.0`, following the contracts' breaking changes while they churn.
- Public npm package, published as `0.3.0`. The frontend and CLI consume
  `"@kasakame/sdk": "^0.3.0"` from the registry.
- Release `@kasakame/contracts` and `@kasakame/constants` first: the SDK builds
  from the released contracts package and declares constants as a peer
  dependency.
- License: MIT (`package.json` SPDX id and a `projects/sdk/LICENSE` copy); the published tarball includes it.
- Packaging: `files: ["dist"]`, `publishConfig.access: "public"`, `projects/sdk/README.md`, and the MIT `LICENSE`. The manual `release-sdk` workflow takes the package version (checked against `package.json`), defaults to `dry_run=true`, runs codegen, build, lint, format, type-check, coverage, `npm pack --dry-run`, a dry-run publish, and a tarball install/import smoke test as separate steps, and only publishes with `dry_run=false`; releases authenticate with npm OIDC trusted publishing and pass `--provenance`.
- Source maps: `tsconfig.build.json` sets `inlineSources: true` and `declarationMap: false`. The `dist/*.js.map` files carry the TypeScript source text and no `.d.ts.map` files ship, so the `dist`-only tarball can still be stepped through in a debugger. The packed-tarball smoke test checks both.
- Release gate: the `release-sdk` workflow runs the SDK LocalNet suite in an `integration` job before publishing, against the prep-generated clients and the tested `dist`. A failure stops the publish.
- The registry version is the committed default. To test unreleased contracts/SDK changes, build the SDK (`npm run build` in `projects/sdk`) and install it as a packed local copy (`npm install --no-save --install-links "file:../sdk"` in `projects/frontend`); a plain `npm ci` restores the published package.
- Codegen: `npm run codegen` (also the `prebuild` hook) reads the installed `@kasakame/contracts` package (`node_modules/@kasakame/contracts/dist/arc56`) and regenerates each `*Client.ts` from its ARC-56 spec with the pinned `@algorandfoundation/algokit-client-generator`, tagged `// @ts-nocheck`. Install the released package with `npm install --no-save --no-package-lock @kasakame/contracts@<version>` (use the version in `projects/contracts/package.json`), or set `SDK_SPECS=local` to use `projects/contracts/smart_contracts/artifacts`; the version comes from the contracts package and is exported as `SPECS_VERSION`.
- Build: `npm run build` (`tsc` to `dist/`). The default codegen needs `@kasakame/contracts` installed; `SDK_SPECS=local` needs a contracts build instead.

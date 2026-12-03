# Frontend design

This page describes the structure of the kasakame dApp. The contract is the source of
truth; the frontend is a read model plus signer: it reads campaign state from
the indexer, and it assembles transaction groups for the user's wallet to sign.
It never holds keys, never holds funds, and never decides a campaign outcome.
Contract behavior is defined in [`campaign.md`](campaign.md) and
[`claim-tree-protocol.md`](claim-tree-protocol.md).

## Principles

1. **The contract is the source of truth.** Every decision (deadline passed?
   goal met? claimable? refundable?) is made on-chain. The frontend computes a
   *display* status from the same public state, but the contract's assertions
   are the final authority.
2. **Non-custodial.** The app only ever receives signed transactions. The
   wallet (Pera / Defly / LocalNet KMD) holds the keys.
3. **Reads go through the indexer, writes go through the generated clients.**
   One code path for data, one code path for transactions.
4. **Receipts are reconstructed, never trusted.** A backer's pledge is their
   leaf in the campaign's frontier-Merkle tree - the UI replays pledge/null
   events from the indexer into frontiers and paths (`@kasakame/sdk`: tree math
   plus replay, re-exported through `lib/claimtree.ts`) and the contract
   authenticates every proof.

## Structure

```text
projects/frontend/src/
├── features/
│   ├── campaigns/
│   │   ├── index.ts                # public surface: CampaignList, CampaignDetail, CreateCampaignForm, MyPledges
│   │   ├── browse/
│   │   │   └── CampaignList.tsx    # browse live campaigns + deleted ones with unrefunded pledges
│   │   ├── create/
│   │   │   ├── CreateCampaignForm.tsx  # create → register action
│   │   │   └── useCreateCampaign.ts    # create, pin, and register state
│   │   ├── detail/
│   │   │   ├── CampaignDetail.tsx      # page shell and action gating
│   │   │   ├── CampaignActions.tsx     # pledge, claim, cancel, refund, delete, and status actions
│   │   │   ├── CampaignSummary.tsx     # title, image, progress, deadline, refund window
│   │   │   ├── ConfirmationLine.tsx    # confirmed round and explorer link
│   │   │   ├── DeleteSection.tsx       # creator delete action
│   │   │   ├── DeletedCampaign.tsx     # deleted state with vault-direct refunds
│   │   │   ├── PledgeForm.tsx          # pledge() amount input (+ fee note, 0.1 ALGO minimum)
│   │   │   ├── PledgeSpendList.tsx     # one cancel/refund button per live leaf
│   │   │   └── useCampaignDetail.ts    # campaign, leaves, window, and spend actions
│   │   ├── pledges/
│   │   │   └── MyPledges.tsx       # viewer's live leaves across campaigns
│   │   └── shared/
│   │       ├── CampaignCard.tsx    # one card in the list
│   │       ├── CampaignImage.tsx   # metadata image with failure fallback
│   │       ├── metadata.ts         # campaign metadata blob type and fetch
│   │       └── useCampaignMetadata.ts  # metadata blob fetch hook
│   ├── account/              # owner pages
│   │   ├── index.ts
│   │   ├── Profile.tsx
│   │   ├── Settings.tsx
│   │   ├── useProfile.ts
│   │   └── useSettings.ts
│   └── layout/               # persistent app chrome
│       ├── index.ts
│       ├── Nav.tsx                 # brand, wallet button, address badge
│       └── Footer.tsx              # brand, disclaimer
├── lib/                      # shared services
│   ├── backend/              # optional backend client
│   │   ├── index.ts          # public surface
│   │   ├── client.ts         # backend URL and HTTP helpers
│   │   ├── auth.ts           # SIWA/ARC-60 sign-in and session cache
│   │   ├── uploads.ts        # cover and metadata pinning
│   │   └── profiles.ts       # profile and settings reads and writes
│   ├── algorand.ts           # AlgorandClient + IndexerClient singletons; configures the SDK session
│   ├── campaign.ts           # re-exports the SDK read model (deleted-campaign recovery included)
│   ├── claimtree.ts          # re-exports the SDK proof builder (tree math + indexer replay)
│   ├── log.ts                # development-only structured logger + logError
│   ├── transaction.ts        # re-exports the SDK write path
│   ├── wallets.ts            # wallet manager and disconnectQuietly
│   └── format.ts             # microAlgo / deadline formatting
├── components/               # generic UI (ConnectWallet, Account, ErrorBoundary)
├── Home.tsx                  # state-based navigation between list/detail/create
└── utils/                    # ellipseAddress, network config
```

The feature folders are the composition boundary: `Home.tsx` imports only
`features/<domain>/index.ts`, and `lib`, `components`, and `utils` stay below
`features` and never import them. The lint zones enforce both directions, and
each feature page keeps its own components and hooks.

`projects/frontend/scripts/` holds `reclaim.ts` (refunds/cancels known leaves, deletes, unregisters; reports unknown leaves); it reads the seed state from `projects/contracts/scripts/demo/.seed-state.testnet.json` or `SEED_STATE_PATH`. The claim-tree vectors and their generator live in `projects/sdk` (see [sdk.md](sdk.md)).

## Pages & routing

No router dependency is required for the current scope; a lightweight state-based
navigation (selected campaign id) is enough.

| View | Content | Reads | Writes |
| --- | --- | --- | --- |
| **Browse** | Grid of campaign cards (Registry-registered) plus a Deleted campaigns section for vault-box campaigns still holding refunds | indexer list + Registry box search + vault boxes | - |
| **Detail** | Full campaign state, progress bar, per-pledge actions | indexer detail + live leaves + vault box | pledge / claim / refund / cancelPledge / delete |
| **Create** | Title + metadata URI + goal (ALGO) + end date/time picker | - | `create()` + `registry.register()` |
| **Pledge** | Amount input on the detail page | tree replay (frontier) | payment + `pledge()` + `credit()` (one atomic group) |
| **My pledges** | Grid of the connected wallet's campaigns with live pledge leaves, deleted ones included (their vault refunds stay open) | campaign enumerate + headers + `fetchMyLeaves` replay per campaign | - |

## Data model

The indexer exposes each campaign as an `Application` (`id` + `params`). The
contract's global state arrives as `params.global-state`: a list of
`{ key, value }` pairs where each key is the base64 of the UTF-8 key name
(`creator`, `title`, `metadataUri`, `goal`, `deadline`, `raised`, `status`,
`root`, `n`). A backer's pledge is **their live leaves** - `fetchMyLeaves`
replays their pledge positions and drops the spent ones; the pledge total is
the live sum.

```ts
// @kasakame/sdk - the shape the UI renders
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
  claimed: boolean                     // true once the creator claimed (display status stays 'successful')
  myPledgeMicroAlgos?: bigint          // live-leaf sum for the viewer
  deleted?: boolean                     // true for a deleted campaign (fields recovered from history)
}
```

The `successful`/`failed` display states come from `campaignStatus` in
`@kasakame/sdk`, derived from `goal`/`raised`/`deadline` - exactly the rule the
contract evaluates. The display state is never stored on-chain; the contract's
own status byte (`open`/`failed`/`claimed`) stays on the SDK header, and the
view model carries `claimed` so actions can tell a claimable funded campaign
from one already claimed.

## Campaign metadata

The contract stores a short `title` on-chain plus a `metadataUri` pointer to
off-chain JSON (see [`campaign.md`](campaign.md)). The AVM caps a state entry at
128 bytes including the key, so the effective limits are 123 bytes for `title`
and 117 bytes for `metadataUri`; the create form checks those exact limits.

The JSON follows an ARC-3-style shape (`{name, description, image, category}`,
all optional; `features/campaigns/shared/metadata.ts`). The pinning backend caps
`name` at 123 characters, `description` at 2,000, `image` at 512, and `category`
at 64, and accepts a blob with no image when a description or category is
present. Both upload routes share a per-address budget of 50 MiB per day and a
limit of 10 requests per minute; over-limit requests return `429`. Covers must
be PNG, JPEG, WebP, or GIF and at most 4096 pixels per side. The backend
re-encodes each cover to WebP at 2048 pixels on the long edge, applies EXIF
rotation, strips metadata, and keeps the first frame of animated images. SVG is
rejected. `ipfs://`
URIs resolve through the public
`https://green-cooperative-koi-991.mypinata.cloud/ipfs/` gateway (demo Pinata gateway:
the public gateway does not serve all pins since the Shipyard-maintained
`ipfs.io` gateway wound down; a dedicated gateway belongs
here once the catalog backend exists).
`https://` URLs pass through. `CampaignImage` (`features/campaigns/shared/`) renders the blob's `image` (or the URI itself when it
points straight at an image file) in the card and detail views, falling back
to a placeholder on any failure so cards keep a consistent height; the detail
view also shows `description` and `category`. A blob
with none of the four fields is treated as absent, so seed URIs render
the placeholder instead of erroring. Creating a campaign pins the cover and the
metadata blob inside the Create button: one shared backend session (wallet
sign-in over canonified SIWA, pre-warmed at connect, cached per week per
address), then the atomic create group. Creating a campaign requires a title,
cover image, description, goal, and end date; the category is optional.
Sign-in tries ARC-60 `signData` first
and falls back silently to a zero self-payment proof on `Method not supported`,
so every wallet uploads the same way.
Creating a campaign needs `VITE_BACKEND_URL`; the form requires a pinned cover
and metadata blob. The cover picker accepts PNG, JPEG, WebP, or GIF up to 5 MiB
and rejects a larger file before the wallet prompt. Descriptions
evolve through the [creator updates feed](https://github.com/kasakame/kasakame/issues/58), not by editing the blob -
the pledge-time content stays frozen and always viewable.

## Reads (indexer)

All reads use `algosdk.Indexer` configured from the same env as algod:

- **List campaigns** - with a Registry configured, read its registration boxes
  (`indexer.searchForApplicationBoxes(registryId)`; one box search, decoded
  `'r' + appId` names) and look each id up directly. The unfiltered
  `searchForApplications` scan (key-presence discriminator) only runs when
  `VITE_REGISTRY_APP_ID` is unset (dev mode): it never finishes on
  TestNet-scale chains, where every response carries thousands of unrelated
  apps with full approval programs.
- **One campaign** - `indexer.lookupApplications(appId).do()` for the global
  state.
- **Deleted campaigns** - `fetchCampaignIds` (registry + vault boxes) minus the
  live list yields deleted-but-unfinalized ids: the vault box outlives the app,
  so backers are still owed. `fetchCampaignHeader` recovers title, metadata URI,
  goal, and deadline from the creation transaction and the unrefunded total from
  the vault box (`paidIn − paidOut`). Browse renders those still holding refunds
  in a **Deleted campaigns** section; selecting one opens the deleted detail
  state (recovered heading + vault-direct refunds per live leaf). Deleted
  campaigns with nothing left to refund never surface: with no vault box they
  are not enumerable at all.
- **My pledges** - `fetchMyLeaves`: replay the campaign's pledge calls (with
  group payments paired by block position) and vault/campaign spends, keep the
  viewer's unspent positions with amounts and payment TxIDs for proofs. The
  browse list renders from global state first and streams these totals in
  afterwards, so a replay never blocks the cards.
- **Vault box / window** - fresh reads (algod, not the indexer) drive refund
  routing (campaign vs vault path) and the refund-window banner.
- **Read caching** - replay downloads (`searchAppCalls`, block lookups) are
  memoized per session (`clearTreeCache` in `@kasakame/sdk`, re-exported
  through `lib/claimtree.ts`); independent
  reads fan out over `Promise.all` instead of sequential awaits. Mutating calls
  (`pledge`, `cancelPledge`, `refund`) drop the cache before each proof build
  and after success, so submissions and post-write reloads always refetch.
  Passive staleness (other users' pledges while you browse) resolves on the
  next write-triggered reload. Rejections are never cached.
- **Instant paint** - the last good base list is cached (`getCachedCampaigns`
  in `@kasakame/sdk`, re-exported through `lib/campaign.ts`; pledge-free); list
  remounts and detail entries paint
  it with no spinner, then refresh in the background. Pledge totals always
  stream fresh per viewer.

## Writes (SDK clients)

All writes go through `@kasakame/sdk`'s `CampaignClient` / `ClaimsVaultClient` /
`RegistryClient` (generated from the pinned ARC-56 specs by the SDK build;
`SDK_SPECS=local` regenerates them for contracts changes; never edited by hand).
Pledges pay the **vault** (its app address, derived from `VITE_VAULT_APP_ID` via
`algosdk.getApplicationAddress`), never the campaign escrow.

### create - create + register

```ts
const { result } = await new CampaignFactory({ algorand, defaultSender, defaultSigner }).send.create.create({
  args: { vault: vaultAppId(), title, metadataUri, goal, deadline },
  appReferences: [vaultAppId()],
})

// registry.register(): official-campaign proof; ~0.019 ALGO refundable deposit.
await registryClient.send.register({ args: { app: appId, payment }, appReferences: [appId] })
```

Creation takes two wallet prompts: registration references the new app id, which exists
only after the creation round confirms, so the steps cannot share an atomic group.

`createCampaign` returns `{ appId, appAddress, registration }`. When
`registration.ok` is `false`, its `error` carries the classified `SdkError` (type,
code, tx id, and message), and the form keeps the app id and offers **Retry
registration**, which calls `registerCampaign(appId, session)`; the campaign is not
recreated. A skipped registration returns `{ ok: true, skipped: true, reason }`.
The form maps the error code to the retry copy and falls back to a generic message
when the code has no dedicated copy. A stale Campaign hash cannot be repaired by retrying:
delete the pristine campaign with the same `[unregister, delete]` group and
recreate it with the matching SDK, or register it against a Registry with the
matching hash.

No funding step exists - the escrow never holds funds.

### pledge - one atomic group with a fresh frontier

```ts
// The wallet signer is registered for composer resolution, then:
const tree = await loadTree(appId, vaultAppId(), vaultAddress())
const composer = algorand.send.newGroup()
composer.addAppCallMethodCall(await campaignClient.params.pledge({
  args: { payment, frontier: frontierForPledge(tree) },  // backer -> VAULT, the pledge amount
  sender,
}))
composer.addAppCallMethodCall(await vaultClient.params.credit({
  args: { app: appId, amount },
  sender,
  appReferences: [registryAppId()],                       // inner isRegistered target
  boxReferences: [vaultCampaignBox, registrationBox],
  extraFee: microAlgos(1000),                            // first-touch Registry check
}))
await composer.send()
```

The frontier is rebuilt from the indexer right before submitting; on a
`stale or forged frontier` rejection the helper rebuilds once and retries.
The payment TxID must be read from the confirmed group (it commits to the
group assignment) - never precomputed.

### claim - the vault pays the derived live total

```ts
await client.send.claim({
  args: [],
  appReferences: [vaultAppId()],          // inner call target
  boxReferences: [vaultCampaignBox],      // the one 65-byte campaign box
  extraFee: microAlgos(2000),             // inner app call + inner payment
})
```

### refund / cancelPledge - one leaf per call, routed by the vault box

Each spend carries a freshly rebuilt path for one position. Routing reads the
vault box fresh from algod: an `Open`/missing box goes through the campaign,
a `Failed` box goes straight to `vault.refund` (covers post-settle and
post-delete with the same proofs):

```ts
await client.send.refund({
  args: { k: position, amount, txid, path },
  appReferences: [vaultAppId()],
  boxReferences: [vaultCampaignBox],
  extraFee: microAlgos(dynamicSpendExtra), // 2 payout inners + 1,000 per OpUp take
})
// …or vaultClient.send.refund({
//   args: { app: appId, k: position, amount, txid, path },
//   boxReferences: [vaultCampaignBox],
//   extraFee: microAlgos(dynamicSpendExtra),
// })
```

`dynamicSpendExtra` comes from the SDK's tree-shape helper; do not hard-code it.

A `proof does not match root` rejection rebuilds once and retries (a
concurrent spend moved the root).

### deleteCampaign - unregister + settle/close, one atomic group

Delete sends unregister and delete in a single atomic group, so you approve
once. Unregister runs first: every app reference resolves while the campaign
app still exists, and the Registry requires its `delete()` to be the immediately
following transaction. The campaign requires the unregister immediately before
its delete, so a raw delete is rejected; an unregistered campaign's unregister
no-ops, and the same group still cleans it up.

```ts
const composer = algorand.send.newGroup()
composer.addAppCallMethodCall(
  await registryClient.params.unregister({
    args: { app: appId },
    sender: session.address,
    appReferences: [appId],
    extraFee: microAlgos(FEE_UNREGISTER_EXTRA),
  }),
)
composer.addAppCallMethodCall(
  await client.params.delete.delete({
    args: [],
    sender: session.address,
    appReferences: [vaultAppId()],
    boxReferences: vaultBoxRef(appId),
    extraFee: microAlgos(FEE_DELETE_EXTRA),
  }),
)
await composer.send()
await waitForIndexerCatchUp()
```

### Fees

Each inner transaction (inner app call, inner payment, inner asset transfer) is
funded by fee pooling: the outer app call carries one extra minimum fee
(1,000 µA) per inner transaction via `extraFee`. Amounts are never reduced by
fees.

> Do **not** use `coverAppCallInnerTransactionFees: true` on the generated client
> send path - it requires a per-transaction `maxFee` + `additionalAtcContext` that
> the typed client doesn't populate. `extraFee` is the supported path.

## Refund UX & fee disclaimers

A failed campaign keeps the backers' funds at the vault until they reclaim them
(one leaf per call), and every spend is itself a transaction the backer signs
and pays for. The detail page states the estimated network fee beside every
money-moving action, and shows the refund-window banner (window end + sweep
target) once settled:

| Action | Transactions | Estimated network fee |
| --- | --- | --- |
| create + register | 1 app create + 1 deposit payment + 1 app call | ≈ 0.003 ALGO fees + ≈ 0.59 ALGO locked |
| `pledge()` | 1 payment + 2 app calls + tree-shape OpUp takes | ≈ 0.004-0.010 ALGO |
| `refund()` / `cancelPledge()` | 1 app call + 1 inner app call + 1 inner payment + tree-shape OpUp takes | ≈ 0.004-0.018 ALGO |
| `refund()` via the vault (post-settle) | 1 app call + 1 inner payment + tree-shape OpUp takes | ≈ 0.003-0.016 ALGO |
| `claim()` | 1 app call + 1 inner app call + 1 inner payment | ≈ 0.003 ALGO |
| `[unregister, delete]` | 1 atomic group (2 app calls) + inner txns | ≈ 0.005 ALGO |

The pledge/refund ranges depend on the campaign's tree size; the SDK charges the exact take count. See
[`limits.md`](limits.md#current-transaction-fees) for the formula and the supported cap.

Every confirmed detail action (pledge, cancel, refund, claim) shows the confirmed round and a Lora transaction link from the SDK
`WriteConfirmation`. `createCampaign` returns the same payload; the create form navigates to the new campaign.

The create row's 0.59 ALGO is **locked**, not spent: 571,000 µA campaign app MBR + 18,900 µA registration deposit, returned by
`[unregister, delete]`. The fee-only cost of a create is ~0.003 ALGO. The vault box MBR (32,100 µA) is paid by the vault on first
pledge. See [`limits.md`](limits.md) for the current sizes, page counts, and minimum fees.

### Creator capital disclosure

Creating a campaign locks **~0.59 ALGO**: the campaign app MBR (~0.571 ALGO) plus the registration deposit (~0.0189 ALGO). It is
**not a fee**; it is returned when the campaign is deleted. The create flow also spends **~0.003 ALGO** in network fees. Show this
before the create approval, in plain ALGO (not µA), with the storage/deposit breakdown in a tooltip or learn-more. On the creator's
campaign actions, repeat it next to the **Delete** button and in the delete confirmation: deleting returns the ~0.59 ALGO locked for
this campaign, and backers can still refund from the vault until the window closes.

## Edge cases & gotchas

- **Indexer lag.** After a write (create/pledge/claim/refund), the indexer may lag a
  round or two; the helpers wait on the confirmation round where available.
- **Clock drift.** Deadline and outcome decisions use chain time (`fetchChainTimestamp`), never the client clock; the create form clamps the duration to 180 days, matching the contract.
- **Bytes vs. characters.** `title`/`metadataUri` are capped at 123 and 117
  **bytes**; keep the `TextEncoder` check.
- **Pledge > wallet balance.** Validate against the connected account's ALGO balance
  before opening the wallet.
- **Approval race.** The user signs a pledge/cancel, but the deadline passes before
  submission - the transaction fails; handle the message gracefully.
- **Proof race.** A concurrent pledge/refund can move the tree root between the
  UI's read and its submit - the helpers rebuild proofs once and retry; only a
  second failure surfaces, with a retry hint.
- **Close-out needs the exact `closeRemainderTo` parameter** (the escrow close
  is a payment with `closeRemainderTo`, set by the contract, not the UI).
- **The Registry and the vault must be funded.** `register()` needs the Registry's
  app account to hold the registration deposits; the vault's app account holds
  the pooled pledges plus its parked per-campaign MBR (32,100 µA per box). The
  deploy scripts fund both once.
- **`VITE_REGISTRY_APP_ID` / `VITE_VAULT_APP_ID`.** Both ids are required. The
  vault receives every pledge, and Registry registration is what lets the vault's
  first `credit` accept it. With an empty Registry id the browse list falls back
  to the unfiltered app scan, `createCampaign` skips `register`, and the campaign
  cannot take pledges until it is registered. Deleting it also fails while the
  Registry id is empty: a campaign bound to the official vault requires
  `unregister` immediately before `delete`. To recover, set the Registry id and
  retry the delete (`unregister` is a no-op for an unregistered campaign); a
  custom client can register the campaign instead. Set both ids before creating
  new campaigns.
- **Inner vault calls need box references.** `claim()`, `refund()`,
  `cancelPledge()`, and `delete()` inner-call the vault, whose box read/write
  requires the campaign box (`'c' + appId`) declared on the outer transaction
  - the AVM rejects undeclared box access. First-touch `credit` additionally
  declares the Registry app and its registration box.
- **The vault address is the pledge receiver.** `pledge()` rejects payments
  sent anywhere else, so the helper derives the address from
  `algosdk.getApplicationAddress(VITE_VAULT_APP_ID)`.
- **The composer does not dedupe.** Pass each transaction either explicitly
  (`addTransaction`) or by method-arg reference, never both - otherwise the
  group carries it twice.
- **Spent leaves drop out of the live set.** After a claim, the detail view's
  "Your pledge" reflects the live total naturally - the spent leaves are gone.

## Logging

`src/lib/log.ts` builds a development-only `SdkLogger` and passes it to `configureSdk`; production builds keep the SDK silent. `VITE_LOG_LEVEL` (`debug` by default in development) sets the minimum level. `logError` writes through the same logger with a `[kasakame:<action>]` prefix and the caught error, so browser diagnostics never leave the page and carry no wallet material. The event names, levels, and context keys are in the [SDK event catalog](sdk.md#logging).

### Errors

`src/lib/errors.ts` maps the SDK's `wallet-rejected`, `session`, and chain failure types to user copy. Wallet rejections show the rejection message, dead sessions trigger disconnect and reconnect, and common codes get short copy: closed campaign, goal reached, deadline or refund-window state, creator-only actions, full tree, registry mismatch, unregistered campaign, stale proof, not found, and network failure. Unknown failures fall back to an action-specific message. The copy map is `Partial<Record<SdkErrorCode, string>>`, and the SDK's `CONTRACT_ERROR_CODES` list gates it: a code without copy must appear in the spec's deliberate fallback list, and the test names a new code that has neither. `fetchCampaign`, `fetchCampaignHeader`, and `fetchVaultBox` throw `SdkError('not-found')` with `READ_ABSENCE_CODES`; the detail and list views treat those as empty states, not failures. The raw chain message goes only to the development logger through `logError`, never to the visible status line.

### Profile and settings loads

Only a missing profile (404) is cached as empty. Other profile or settings load failures show an error with a Retry button and leave the form values untouched. Saves send only the fields the user changed, so a failed load followed by a save cannot blank stored data; a save with no changes is a no-op.

## Wallet integration

`App.tsx` builds a `WalletManager`
(`@txnlab/use-wallet-react`) with Pera (`@perawallet/use-wallet-pera`), Defly,
and Exodus (mainnet/testnet) or KMD (localnet, driven by
`VITE_ALGOD_NETWORK === 'localnet'`). Components consume
`useWallet()` for `activeAddress`, `activeWallet`, `transactionSigner`, and `wallets`.

## Formatting & units

- **Amounts** are always microAlgos on-chain (`bigint`). Display as ALGO with
  `algo()` / `microAlgos()` from `@algorandfoundation/algokit-utils`.
- **Deadline** is a UNIX timestamp in seconds; the UI renders a local date and a
  countdown.
- **Pledge positions** are 0-based leaf indices, stable forever (positions are
  never reused); the detail view labels them "Pledge #k".

## Styling (Tailwind CSS v4)

All styling is Tailwind utilities. The palette lives as `@theme` tokens in
`projects/frontend/src/styles/App.css` (`bg-teal`, `text-ink`, `border-line`,
`bg-badge-open`, …) - no BEM classes, no separate stylesheet per component.
Status badges map via a `badgeBg` record in each of `CampaignCard` and `CampaignDetail`,
so class names stay static for the Tailwind scanner (never `bg-badge-${status}`).

## Testing (Vitest)

The frontend has its own Vitest config (jsdom environment) plus
`@testing-library/react` and `@vitest/coverage-v8`. Run with `npm run test`;
coverage via `npm run test:coverage`.

Coverage gates all `src/**/*.{ts,tsx}`, including `Home`, with thresholds of
100% across lines/branches/functions/statements. Explicit one-line excludes
cover `App.tsx` (shell), `main.tsx` (entry), `vite-env.d.ts` (Vite types),
`interfaces/network.ts` (types), `src/test/**` (fixtures), `scripts/**` (manual
tools), and specs. Generated clients are outside `src`.
Genuinely unreachable defensive branches carry `/* v8 ignore next */` with a
reason instead of theater tests:

- `lib/format.ts` - ALGO/microAlgo conversion, deadline/countdown formatting.
- `lib/campaign.ts` - a re-export of the SDK campaign read model.
- `lib/claimtree.ts` - a re-export of the SDK's proof builder (tree math,
  oracle vectors, and indexer replay); its replay tests live in the SDK.
- `lib/algorand.ts` / `lib/transaction.ts` - client singletons and the SDK
  session config (the timestamp/indexer waiters are re-exported from
  `@kasakame/sdk`); the create/register/pledge/claim/refund/cancel/delete
  helpers are re-exported from the SDK (mocked at the client/composer boundary
  in its suite).
- `lib/wallets.ts` - the shared wallet manager plus `disconnectQuietly`.
- `features/campaigns/**/*`, `features/account/*`, and `features/layout/*`,
  `components/*`, `utils/*`.

Component tests mock `@txnlab/use-wallet-react` (wallet context) and the
indexer/client services via `vi.mock`.

## Out of scope

- Campaign metadata - implemented (hybrid, see [Campaign metadata](#campaign-metadata)) and rendered from IPFS.
- CLI workflows - refund, withdraw, claim, and delete by app ID ship in the
  separate `@kasakame/cli` package (see [`cli.md`](cli.md)).
- Frontend hosting - tracked in the [TestNet go-live epic](https://github.com/kasakame/kasakame/issues/61).
- Backend / database - optional catalog only; the indexer + Registry are the read model.

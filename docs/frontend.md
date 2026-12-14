# Frontend

React + Vite + TypeScript dApp (`projects/frontend/`). The contract is the source of truth; the frontend reads chain state from the indexer via `@kasakame/sdk` and submits unsigned groups to the user's wallet. It holds no keys, funds, or outcome authority.

Folder layout and import boundaries (`Home.tsx` → feature barrels → `lib`/`components`/`utils`) live in [`conventions.md#frontend`](conventions.md#frontend).

## Views and navigation

Lightweight state-based navigation in `Home.tsx` (no router dependency). Browse stays eager; the other views load on first navigation, with a loading line inside `Home` and a full-page loader while `App` resolves the wallet manager.

| View | Content | Reads | Writes |
| --- | --- | --- | --- |
| **Browse** | Paged, status-filtered grid of Registry-registered campaigns + **Deleted campaigns** section for vault boxes still holding refunds | `listCampaigns`, Registry + vault boxes, `GET /moderation/blocked-addresses` | — |
| **Detail** | Campaign summary, progress bar, refund-window banner, per-pledge actions, creator delete | `fetchCampaign`, `fetchMyLeaves`, `fetchVaultBoxOrUndefined` | `pledge`, `claim`, `refund`, `cancelPledge`, `deleteCampaign` |
| **Create** | Title, cover image, story, category, goal (ALGO), end date/time | — | Backend pin → `createCampaign` (`create` + `register`) |
| **My pledges** | Connected wallet's live pledges across active and deleted campaigns | `fetchCampaignIds`, headers, `fetchMyLeaves` | — |
| **Account** | Profile (`Profile.tsx`) and notification settings (`Settings.tsx`) | Optional backend | Optional backend |

## SDK facade and writes

`src/lib/algorand.ts` creates the `AlgorandClient` and calls `configureSdk` with the primary indexer endpoint plus the comma-separated `VITE_INDEXER_FALLBACK_SERVERS`; a network failure rotates the read to the next endpoint and retries once. `src/lib/campaign.ts` and `src/lib/transaction.ts` are the permanent frontend re-export facades over `@kasakame/sdk` ([`sdk.md`](sdk.md)).

- **Create + register:** takes two wallet prompts (registration references the newly created app ID). Creation is refused before any upload or prompt when `VITE_REGISTRY_APP_ID` or `VITE_VAULT_APP_ID` is unset, or when the wallet cannot cover the ~0.59 ALGO locked capital plus fees. If registration fails, `createCampaign` returns `registration: { ok: false, error }`; the form preserves the created campaign and exposes **Resume setup** (`registerCampaign`) without recreating it.
- **Pending setup:** the retry state lives in `localStorage`, scoped by network, registry, and address, so a reload resumes it. A stale program hash makes retries fail permanently; the setup notice offers **Resume setup** and a confirmed **Delete campaign** that recovers the locked ALGO via `[unregister, delete]` so the creator can recreate with the matching SDK.
- **Confirmed actions:** every confirmed detail write displays the confirmed round and Lora explorer link from `WriteConfirmation`; the transaction id is URL-encoded before it reaches the explorer; `createCampaign` navigates to the new campaign.
- **Reads and caching:** `listCampaigns` paints the last cached base list immediately (`getCachedCampaigns`) and refreshes in the background while viewer pledge totals load in one batch; a failed refresh keeps those cards on screen. Only the default first page is cached, so a later or filtered page never replaces the instant paint, and a campaign outside that page opens its detail with the usual loader. A wallet change re-reads only pledge totals, not the catalog, and the deleted-section enumeration compares vault boxes with the registry and runs on the default view, so paging or filtering never re-enumerates them. The vault fallback runs only for failed campaigns, and the detail page derives the viewer total from its single leaf read. Campaign metadata is cached per URI (successful blobs only) and shared between cards and detail; owner profiles are cached per address and cleared with the account caches. Switching campaign ids drops the previous view and its in-flight reads. Deleted campaigns with live vault boxes recover title, metadata URI, goal, deadline, and unrefunded balance via `fetchCampaignHeader` and remain refundable straight from the vault; a failed pledge read shows Retry.
- **Browse paging, filters, and moderation:** the grid loads 24 campaigns per page with an all/active/funded/failed status filter; **Next** and **Previous** follow the SDK's `nextOffset`, and a filter change returns to page one. Live campaigns from creators blocked by the backend takedown (`GET /moderation/blocked-addresses`) are hidden and the page refills with `hiddenCreators`; deleted campaigns stay listed so backers keep refund access, the on-chain Registry stays permissionless, and the catalog always renders even when moderation is slow or unreachable.

## Campaign metadata and backend auth

On-chain `title` (≤ 123 bytes) and `metadataUri` (≤ 117 bytes) lock at `create` (checked via `TextEncoder`). Off-chain JSON (`{ name, description, image, category }`, `features/campaigns/shared/metadata.ts`) is pinned through the optional backend ([`backend.md`](backend.md)):

- Creating a campaign requires `VITE_BACKEND_URL`, title, cover image (PNG/JPEG/WebP/GIF, ≤ 5 MiB checked before prompting the wallet), description, goal, and end date (category optional). Upload quotas, image re-encoding, and route rate limits live in [`backend.md#upload-rules-and-quotas`](backend.md#upload-rules-and-quotas).
- Backend sign-in (`lib/backend/auth.ts`) uses canonified SIWA, pre-warmed at connect and deduplicated per address and proof path while in flight; the token is cached per JWT lifetime per address and cleared on logout, external disconnect, or account switch. It tries ARC-60 `signData` first and discloses the zero-fee self-payment proof in the UI before asking the wallet to sign it.
- `ipfs://` metadata pointers resolve through `VITE_IPFS_GATEWAY` (default `https://green-cooperative-koi-991.mypinata.cloud/ipfs/`; the value is a gateway root ending in `/ipfs/`), and `https://` pointers pass through. Metadata fetches time out after 10 s, stream at most 256 KiB, and send no referrer; covers render only from `ipfs://` (the blob's `image` or a direct image pointer) with `referrerPolicy="no-referrer"`; any other scheme shows the placeholder, as do load errors and oversized or empty metadata blobs.
- **Profile & settings loads:** a missing profile (`404`) loads as empty; settings and other load errors show a Retry button without overwriting form fields, and saves send only modified fields.

## Fees and creator capital disclosures

Every money-moving action displays estimated network fees beside the button, and settled failed campaigns display the refund-window end date and `sweepTarget`. Exact fee ranges and formulas live in [`limits.md#current-transaction-fees`](limits.md#current-transaction-fees).

- **Creator capital:** creating a campaign locks **~0.59 ALGO** (571,000 µA app MBR + 18,900 µA Registry deposit, refundable on `[unregister, delete]`) and spends **~0.003 ALGO** in network fees. Disclose locked capital vs spent fees in plain ALGO before create approval (with breakdown in a tooltip/learn-more), next to **Delete**, and inside the delete confirmation (noting that backers can still refund from the vault until the window closes).

## Wallet, units, and styling

- **Wallets (`App.tsx`, `lib/wallets.ts`):** `@txnlab/use-wallet-react` with Pera (`@perawallet/use-wallet-pera`), Defly, and Exodus on TestNet/MainNet, or KMD when `VITE_ALGOD_NETWORK` resolves to `localnet` (the default when unset; the shared helper lowercases it for wallets, Account, explorer, and SIWA). The KMD wallet adapter is imported only on LocalNet, so TestNet/MainNet never load that chunk; algosdk's own KMD client stays in the shared bundle. Pera and Defly sessions are pinned to the configured chain (MainNet 416001, TestNet 416002), so a wallet on another network fails at connect before any signing prompt; if the wallet switches network later, its rejection shows the same switch-and-reconnect copy. The menu offers only wallets available on the current network (Exodus is MainNet-only) and names the rest.
- **Units:** microAlgos (`bigint`) on-chain; display in ALGO via `algo()`/`microAlgos()`. Deadlines are UNIX seconds rendered as local date + countdown. Pledge positions are 0-based immutable leaf indices (`Pledge #k`).
- **Tailwind CSS v4 (`src/styles/App.css`):** palette and sizing live in `@theme` tokens (`rem` for scalable sizes, `px` for hairlines). Status badges map via the static `campaignStatusBadge` record in `features/campaigns/shared/statusBadge.ts` so the Tailwind scanner sees full class names.

## Logging

`src/lib/log.ts` passes a development-only `SdkLogger` to `configureSdk` (silent in production; `VITE_LOG_LEVEL` defaults to `debug` in dev). `logError` logs `[kasakame:<action>]` with the caught error locally without leaking wallet material. `logReadError` adds the classified SDK `type`/`code` and, when known, the campaign `appId` for browse (`browse-load`, `browse-deleted`, `browse-deleted-header`, `browse-pledge`), My Pledges (`pledges-load`, `pledges-campaign`), and campaign detail (`detail-leaves`, `detail-vault-box`, `detail-vault-config`, `detail-load`, `detail-spend-refresh`, `detail-window-refresh`); a failed pledge-total read leaves that card without a total, and a failed detail background refresh keeps the last good campaign, leaves, and window banner. SDK event names and context rules live in [`sdk.md#logging`](sdk.md#logging).

### Error handling

`src/lib/errors.ts` maps `SdkError` types and codes (`Partial<Record<SdkErrorCode, string>>`, gated against all SDK codes and enforced against raw string literals by `projects/sdk/spec/consumer-literals.spec.ts`) to short user copy: wallet rejections and cancellations show their shared copy (`WALLET_REJECTION_COPY`, `WALLET_DISMISSAL_COPY`), wrong-network wallet failures show `WALLET_NETWORK_COPY` through `isWrongNetworkError`, dead sessions use `SESSION_COPY` and prompt reconnect, `LOOKUP_CODES` render as empty states, and raw chain traces stay in `logError` only. An existing `SdkError` keeps its typed category and code ahead of any prose matching; wallet and session phrases apply only to raw failures, and `isDismissalError` ignores `SdkError`. The same module exports `VALIDATION_COPY`, the pre-submit messages shared with the create and pledge forms, and `sessionRecovery` for the shared disconnect-and-reconnect branch. `ErrorBoundary` logs render failures through `logError` and offers Retry behind a generic fallback that never renders the raw message.

## Env, gotchas, and tooling

- **Referrer and CSP:** `index.html` sets `referrer=no-referrer`; production builds inject a CSP meta via `src/utils/csp.ts` with `default-src`, `script-src`, and `base-uri` limited to self, `object-src 'none'`, `form-action 'self'`, inline styles for wallet UI, remote frames/images over `https:`, and `https:`/`wss:` plus localhost transports for wallet SDKs and LocalNet (workers limited to self/blob). Dev is CSP-free because the React refresh preamble is inline.
- **Required env IDs (`VITE_REGISTRY_APP_ID`, `VITE_VAULT_APP_ID`):** both must be set before creating campaigns. With an empty Registry ID, browse falls back to an unfiltered app scan, pledges fail, and delete fails until the Registry ID is configured (`unregister` no-ops on unregistered campaigns).
- **Chain time & balance checks:** use `fetchChainTimestamp` for deadlines (create clamps duration to 180 days; the chain time fills the default deadline when it loads, and an unreadable chain time requires the user to pick the date). Goal and pledge amounts are checked against the contract caps and the spendable wallet balance (balance minus the account minimum) including fees, with at most six decimals, before the wallet opens; an unreadable balance shows a retry message instead of a false shortfall.
- **Indexer failover:** `VITE_INDEXER_FALLBACK_SERVERS` is a comma-separated host list tried in order; a failed read retries on the next endpoint and later reads keep using it. The primary port and token apply to every fallback, so use an empty token unless all hosts share the same credential. A final failure keeps cached campaigns visible with a non-blocking banner and a Try again action.
- **Bundle size:** `npm run build:testnet` is the bundle check. Non-browse views, the LocalNet-only KMD adapter, and the buffer-only node polyfill keep the initial chunks small; `App` shows a loading screen until the wallet manager resolves.
- **No `coverAppCallInnerTransactionFees`:** generated client sends use `extraFee` (`@kasakame/sdk` handles fee pooling, box/app references, and stale-proof retries).
- **Demo reclaim script:** `projects/utils/scripts/demo/reclaim.ts` (`npm run reclaim:testnet` from `projects/utils`) reads the seed state to refund/cancel known leaves, delete, and unregister seeded campaigns.
- **Testing:** Vitest + Testing Library + jsdom, 100% coverage across `src/**/*.{ts,tsx}` (exclusions in [`testing.md#coverage`](testing.md#coverage)).

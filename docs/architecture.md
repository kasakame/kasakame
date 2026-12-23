# Architecture

Contract state and methods live in [`campaign.md`](campaign.md); claim-tree math and protocol invariants live in [`claim-tree-protocol.md`](claim-tree-protocol.md); sizes, MBR, limits, and fees live in [`limits.md`](limits.md).

## Pieces

| Piece | Type | Role |
| --- | --- | --- |
| Campaign app | One stateful app per campaign | Enforces rules; tracks the Merkle root; holds no funds |
| ClaimsVault | One ownerless app per deployment | Holds all pledged ALGO pooled; pays cancels, refunds, and claims |
| Registry | One ownerless app per deployment | Registers campaigns against the deployment's fixed Campaign hash and official vault |
| Frontend | React + Vite + TypeScript | Browse, create, pledge, claim, refund; wallet via Pera / Defly (KMD on LocalNet) |
| CLI | Node.js + TypeScript | Escape hatch: list, refund, withdraw, claim, abort, delete, `settle-open`, `finalize`, `release-claimed` via WalletConnect v1 or mnemonic ([`cli.md`](cli.md)) |
| Backend (optional) | Fastify + Postgres | Wallet-signature auth, profiles/settings, IPFS pinning, campaign catalog read model, and catalog chain watcher ([`backend.md`](backend.md)); creator updates planned |

Any Algorand address with a wallet is a creator or backer; no username/password account system exists.

## Package dependency graph

Packages follow a strict upstream-to-downstream order:

| Package | Upstream inputs | Consumption mode |
| --- | --- | --- |
| `@kasakame/constants` | None | Published to npm (`sdk`, `cli`); consumed from workspace via `file:../constants` by private/compile-time packages (`contracts`, `frontend`, `backend`, `utils`) |
| `@kasakame/contracts` | `@kasakame/constants/source` (`file:../constants`), `@kasakame/utils` (`file:../utils`) | Compiled ARC-56/Puya artifacts published to npm; feeds SDK codegen, CLI LocalNet specs, and backend LocalNet specs |
| `@kasakame/sdk` | `@kasakame/contracts` (codegen), `@kasakame/constants` (published), `@kasakame/utils` (`file:../utils`) | Published to npm; feeds CLI, frontend, backend, and `utils` demo scripts |
| `@kasakame/cli` | `@kasakame/sdk` (published), `@kasakame/constants` (published), `@kasakame/contracts` (devDep for LocalNet), `@kasakame/utils` (`file:../utils`) | Published to npm |
| `frontend` (private) | `@kasakame/sdk` (published), `@kasakame/constants` (`file:../constants`) | Deployed web app |
| `@kasakame/utils` (private) | `@kasakame/constants` (`file:../constants`), `@kasakame/sdk` (devDep for demo scripts) | Workspace-only helper consumed via `file:../utils` by `contracts`, `sdk`, `cli`, and `backend` |
| `backend` (private) | `@kasakame/constants` (`file:../constants`), `@kasakame/sdk` (published), `@kasakame/contracts` (devDep for LocalNet), `@kasakame/utils` (`file:../utils` for LocalNet) | Deployed optional service |

**Release order:** `@kasakame/contracts` → `@kasakame/constants` → TestNet deploy and ID fan-out (when program hashes, sweep target, or refund window changed) → `@kasakame/sdk` → consumer dependency bump (`projects/cli`, `projects/frontend`, `projects/backend`, and `projects/utils` where applicable) → `@kasakame/cli` → frontend deploy. Downstream feature PRs consume published upstream versions and land after the upstream release and consumer bump rather than relying on permanent local overrides.

## Deployments

A **deployment** is one Registry, one ClaimsVault, and one Campaign approval-program version, with its own app IDs. Anyone can deploy from top-level transactions; no owner role exists. Clients choose which deployment they trust by pinning `registryAppId` and `vaultAppId`. The Registry fixes the Campaign and ClaimsVault program hashes, expected sweep target, and expected refund window at `create`.

Deployment setup order:

1. Deploy the Registry with the Campaign hash, ClaimsVault hash, expected sweep target, and expected refund window.
2. Deploy the ClaimsVault with the Registry ID, the same sweep target, and the same refund window.
3. Call `Registry.bindVault(vault)` permissionlessly to verify the vault's back-pointer, program hash, sweep target, and refund window and store its ID.
4. Fund the vault's platform storage reserve; binding first means a failed bind cannot strand the reserve in an unbound vault.
5. Publish the manifest (Registry ID, vault ID, both hashes, network, version, sweep target, refund window).

On TestNet/MainNet, set `SWEEP_TARGET` explicitly; LocalNet defaults the residual sweep to the deployer.

The vault deployer pre-reads the Registry and refuses an already-bound Registry, or one whose committed Campaign or ClaimsVault program hash, sweep target, or refund window does not match the local build, before creating anything, so a retried deploy cannot burn another vault MBR.

### Registry binding and upgrades

- **No owner or timelock:** the Registry exposes no post-deployment setters or upgrade methods. All hashes and parameters lock at `create`.
- **One-time vault binding:** `bindVault` is permissionless and runs once against a vault matching the committed program hash and config. A deployer should bind its intended vault immediately and publish the ID.
- **Upgrades are new deployments:** changing the Campaign or Vault program, sweep target, or refund window deploys a new Registry and Vault bundle. Existing campaigns stay on their original bundle and keep working.
- **Verifiable deployer:** a deployer chooses only the `create` arguments and cannot alter the bundle afterward; clients pin the Registry/Vault IDs and verify the published manifest.
- **Creator-only cleanup:** no Registry action can pause, seize, or delist a campaign; only the campaign creator can run `[Registry.unregister, Campaign.delete]`.

## Creation flow

1. Deploy a Campaign app bound to the official vault with title, metadata URI, goal, deadline, optional start time (`startsAt`), and optional funding cap (`hardCap`).
2. Submit `[deposit payment (18,900 µA), Registry.register]` with `register` as the final transaction so one deposit registers one campaign whose `vault` global matches the Registry's bound vault.
3. Share the app ID; clients discover it from the Registry.

The frontend chains these into one user flow ([`frontend.md`](frontend.md)). See [`limits.md#current-creator-cost-create-a-campaign`](limits.md#current-creator-cost-create-a-campaign) for the current locked MBR/deposit and transaction fees, and [`campaign.md#state-machine`](campaign.md#state-machine) for the atomic `[Registry.unregister, Campaign.delete]` cleanup rules.

## Escrow and vault

Campaign escrows hold zero ALGO. Every pledge pays the vault app account, appends one receipt leaf to the campaign's Merkle tree ([`claim-tree-protocol.md`](claim-tree-protocol.md)), and records the inflow in the vault's per-campaign box. Every payout passes a per-campaign balance guard (`amount <= paidIn - paidOut`), isolating campaigns inside the shared pool.

## Settlement flows

| Path | Trigger | Effect |
| --- | --- | --- |
| Success | Creator calls `claim()` after deadline with goal met | Vault pays the creator `paidIn - paidOut`; box marks `Claimed` |
| Failure | First `refund()` after deadline with goal missed | Box settles `Failed` on delete or `settleOpen`; backers refund leaves from campaign or vault |
| Pre-deadline exit | Backer calls `cancelPledge()` while open | Leaf nulls in place; vault pays the backer |
| Early abort | Creator calls `abort()` while open before deadline | Campaign marks `Failed`; vault settles immediately so backers can refund |
| Creator delete | Creator submits `[Registry.unregister, Campaign.delete]` | Unregister returns deposit; delete settles/notifies vault, closes escrow, deletes app |

Both settlement paths run in O(1). Failed-campaign refunds stay open for 730 days after settlement, after which permissionless `finalize()` sweeps residual ALGO to `sweepTarget` and releases the box (a fully paid-out box can finalize immediately). Deleted campaigns keep refunding straight from the vault with the same proofs.

## Privacy boundary

If the contract does not need a piece of data to enforce an outcome, it stays off-chain:

| Data | Location | Reason |
| --- | --- | --- |
| Wallet address, public key | On-chain / indexer | Public by design |
| Campaign title | On-chain global state | Cheap, listable without extra lookups |
| Campaign description, image, category | Off-chain JSON (IPFS), cached in the optional backend catalog | Rich content kept out of AVM state |
| Pledge tiers, FAQ, creator links | Off-chain JSON (IPFS) | Rich content kept out of AVM state |
| Pledge history and leaves | On-chain (Merkle tree + vault box) | Source of truth for refunds |
| Display name, avatar, bio | Off-chain DB (optional backend) | Public profile; unneeded on-chain |
| Email address, notification settings | Off-chain DB (private to owner) | Privacy; email encrypted at rest with AES-256-GCM and used for notifications only |

## Optional backend

The Registry and indexer handle campaign discovery and outcome verification without a backend. The optional Fastify + Postgres service ([`backend.md`](backend.md)) adds wallet-signature auth, profiles/settings, authenticated IPFS uploads, moderation hiding for blocked creators and individual campaigns, and a read-only campaign catalog for fast browse, search, and detail; its chain watcher keeps the catalog synchronized from Registry, Campaign, and ClaimsVault state and emits structured transition events, while an on-demand sync endpoint refreshes one campaign on request, and the catalog remains derived from chain state and never replaces the Registry or indexer as source of truth. Creator updates ([Creator updates](https://github.com/kasakame/kasakame/issues/58)) and notifications ([Notifications](https://github.com/kasakame/kasakame/issues/788)) build on it. It holds no wallet keys, funds, or outcome authority; its server-side secrets (Postgres credentials, `PINATA_JWT`, `EMAIL_ENCRYPTION_KEY`, and optional watcher `ALGOD_TOKEN`/`INDEXER_TOKEN`) serve database access, IPFS pinning, notification-email encryption, and read-only chain access only.

## Tech stack

| Layer | Choice |
| --- | --- |
| Contracts | Algorand TypeScript (PuyaTs) via AlgoKit; TEAL + ARC-32/56 specs |
| Client SDK | AlgoKit Utils `AlgorandClient` + generated typed clients |
| Wallet | `@txnlab/use-wallet` + `@perawallet/use-wallet-pera` (Pera, Defly; KMD on LocalNet) |
| CLI | Node.js + `@kasakame/sdk`; WalletConnect v1 or local mnemonic |
| Reads | `algosdk.Indexer` for app state, boxes, and transaction history |
| Frontend tests | Vitest + Testing Library, 100% gate across `src/**/*.{ts,tsx}` |
| Contract tests | Offline AVM emulation + LocalNet integration ([`testing.md`](testing.md)) |
| CI | `build-and-test` with path-filtered project lanes + manual release workflows ([`ci.md`](ci.md)) |

## Core constraints

- **Backend-free core:** browsing, pledging, claiming, refunding, and deletion work using only the chain and indexer.
- **Contract as source of truth:** clients derive display state from on-chain data; contract assertions decide every transition.
- **Immutable pledge-time content:** `title` and `metadataUri` lock at `create` so a campaign cannot be re-described after pledges land ([`campaign.md#design-decisions`](campaign.md#design-decisions)).
- **Zero protocol fee (v1):** KasaKame v1 takes 0% platform fee on claims and refunds; 100% of pledged ALGO goes to the creator on success or back to backers on cancel/refund, while users pay only Algorand network transaction fees and refundable MBR/registration deposits.

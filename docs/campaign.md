# Campaign contract

Reference for the `Campaign` app: state, methods, transition rules, and design decisions. See [`claim-tree-protocol.md`](claim-tree-protocol.md) for tree math and proofs, [`architecture.md`](architecture.md) for deployments and system flows, [`limits.md`](limits.md) for compiled sizes, MBR, input bounds, and fees, and [`projects/constants/src/index.ts`](../projects/constants/src/index.ts) for numeric constants.

The contract is the source of truth; the indexer is a read model.

## Receipts and leaves

The campaign escrow holds zero ALGO; every pledge pays the vault and appends one receipt leaf `H(0x01 ‖ backer ‖ amount ‖ paymentTxId)` to the campaign's incremental Merkle tree ([`claim-tree-protocol.md`](claim-tree-protocol.md)). A backer's stake is the sum of their live leaves. Cancels and refunds null a leaf in place (replays fail closed), and clients reconstruct paths from indexer history with zero per-backer on-chain state.

## Global state and boxes

### Campaign global state (4 byte-slices + 8 uints)

| Key | Type | Set | Meaning |
| --- | --- | --- | --- |
| `creator` | Account | `create` | Receives `claim()`; authorizes `abort()` and `delete()` |
| `vault` | Application | `create` | ClaimsVault app; receives pledge payments |
| `title` | bytes | `create` | Short on-chain title, max 123 bytes |
| `metadataUri` | bytes | `create` | Off-chain metadata pointer (ARC-3-style JSON), max 117 bytes |
| `goal` | uint64 | `create` | Raise target in microAlgos, 0.1 ALGO to total supply (10¹⁶ µA) |
| `deadline` | uint64 | `create` | UNIX seconds; 1 to 180 days after effective start (`startsAt` when non-zero, otherwise creation) |
| `startsAt` | uint64 | `create` | Optional UNIX seconds when pledging opens; `0` opens immediately, otherwise up to 90 days out |
| `hardCap` | uint64 | `create` | Optional funding cap in microAlgos; `0` leaves the campaign uncapped, otherwise `goal` to total supply (10¹⁶ µA) |
| `raised` | uint64 | pledges/spends | Live pledged total; rises on `pledge`, falls on `cancelPledge`/`refund` |
| `status` | uint64 | settlement | `0 = Open`, `1 = Failed`, `2 = Claimed` |
| `root` | bytes32 | pledges/spends | Current Merkle root |
| `n` | uint64 | pledges | Append counter; positions are never reused |

### Vault box (per campaign, 65 bytes)

Key = `'c' + appId` (9 bytes). Value = `paidIn (8) ‖ paidOut (8) ‖ root (32) ‖ N (8) ‖ status (1) ‖ settledAt (8)`. Box MBR is **32,100 µA**, parked on the platform-funded vault account (guarded against borrowing backer pledges via `totalLiability`) and released by `notifyDelete`, `releaseClaimed`, `settle` / `settleOpen` (when `paidIn == paidOut`), or `finalize`.

## State machine

`status` starts `Open` and moves one way:

```mermaid
stateDiagram-v2
    Open --> Claimed: claim() - vault pays the creator, settlement recorded
    Open --> Failed: abort() - creator aborts before deadline, settles vault box
    Open --> Failed: Campaign.refund() - first refund while vault box Open, vault pays back
    Failed --> Failed: Campaign.refund() - while campaign app exists and vault box Open
    Open --> Deleted: delete() on open-but-unfunded state, or failed-in-fact (settle then close)
    Failed --> Deleted: delete() - settle then close, vault path continues
    Claimed --> Deleted: delete() - notify then close
```

Transitions:

- `claim()` writes `Claimed` and pays `paidIn - paidOut` from the vault to the creator (creator only, after deadline, `raised >= goal`, `status == Open`).
- `abort()` (creator only, while `status == Open` and before `deadline`, regardless of `raised`) writes `Failed` and inner-calls `Vault.settle(app, root, n)` so backers can refund immediately through `Vault.refund` (settlement deletes the box when `paidIn == paidOut`). Once `deadline` passes, `abort()` rejects so successful campaigns remain creator-claim-only.
- `Campaign.refund()` works while the campaign app exists and its vault box stays `Open`; the first refund flips campaign `status` to `Failed`. On the failed path, the vault box stays `Open` until `abort()`, `delete()` on a non-`Claimed` campaign, or `settleOpen()` settles it, pushing `root`/`N`/`settledAt` into the box when it moves to `Failed` (or deleting it when `paidIn == paidOut`) so post-delete refunds never read a deleted app. Once settled, `Vault.payBack` rejects and refunds route through `Vault.refund`, which operates on the box without changing campaign `status`; `cancelPledge` runs only while `Open`.
- `delete()` (creator only) settles non-`Claimed` campaigns through the vault, notifies the vault on `Claimed` campaigns, pays any leftover balance to the creator, and deletes the app. It rejects live campaigns with live pledges, allowing `Open` with `raised == 0` and failed-in-fact campaigns (deadline passed with `raised < goal`, or tree full at `MAX_TREE_SIZE` with `raised < goal`).
- When the campaign's vault has a Registry binding, `delete()` requires `Registry.unregister` (a `NoOp` call) immediately before it, and `unregister` requires `delete()` immediately after, making delisting and deletion one atomic group (`[Registry.unregister, Campaign.delete]`). An unregistered campaign's `unregister` is a no-op, so the same group cleans up failed registrations.

## Methods

| Method | Who | When | Does |
| --- | --- | --- | --- |
| `create(vault, title, metadataUri, goal, deadline, startsAt, hardCap)` | anyone | once | Stores creator/vault/title/uri/goal/deadline/startsAt/hardCap; zeroes `raised`/`status`/`root`/`n` |
| `pledge(payment, frontier)` | any backer except creator | `Open`, on/after `startsAt`, before deadline, within `hardCap` | Appends one leaf; `raised += amount`; paired with `Vault.credit` |
| `cancelPledge(k, amount, txid, path)` | leaf owner (path-bound) | `Open`, before deadline, passes final-day guard | Nulls leaf `k`; `raised -= amount`; vault pays backer |
| `refund(k, amount, txid, path)` | leaf owner (path-bound) | after deadline, goal missed; campaign status `Open`/`Failed`, vault box `Open` | Nulls leaf `k`; `raised -= amount`; flips `Open` to `Failed` on first refund; vault pays backer |
| `claim()` | creator | after deadline, goal met | Vault pays creator `paidIn - paidOut`; writes `Claimed` |
| `abort()` | creator | `Open`, before deadline | Writes `Failed`; settles vault box so backers can refund immediately via `Vault.refund` |
| `delete()` | creator | settled, open with `raised == 0`, deadline passed below goal, or cap-saturated below goal | Settles/notifies vault, closes escrow, deletes app |

Validation summary (exact numeric bounds live in [`limits.md#product-input-bounds`](limits.md#product-input-bounds)):

- `create` enforces title, metadata URI, goal, optional start time, optional hard cap, and deadline bounds.
- `pledge` rejects pre-start, post-deadline, non-`Open`, wrong receiver/sender, creator self-pledges, out-of-range amounts, pledges exceeding `hardCap`, mismatched frontiers, tree-cap saturation, and `raised` overflow. Reaching `hardCap` follows the standard deadline lifecycle (backers may cancel under normal rules; creator claims after `deadline`).
- `refund` and `cancelPledge` reject invalid positions, wrong path lengths, and non-matching roots; malformed TxIDs reject at the fixed 32-byte ABI boundary. Amounts are never reduced by fees.
- **Final-day goal protection:** in the final 24 hours, `cancelPledge` rejects cancels that would drop an at-or-above-goal campaign below its goal (`raised >= goal && amount > raised - goal`). Campaigns already below goal, cancels that stay at or above goal, and post-deadline `refund` calls are unaffected. A one-day campaign sits inside this window as soon as it hits its goal (disclosed in the UI).
- **Top-level caller:** every user-facing method requires `Global.callerApplicationId == 0` so nested inner groups cannot append leaves invisible to the SDK ([`claim-tree-protocol.md#top-level-caller-model`](claim-tree-protocol.md#top-level-caller-model)).

## Pledge accounting

`raised` counts live leaves only; each spend subtracts its amount:

```text
A pledges 300 (leaf 0), B pledges 200 (leaf 1) → raised 500
A cancels leaf 0                              → raised 200
deadline passes, goal missed → B refunds 1    → raised 0
(or goal met → creator claims 200)
```

Double-spending a leaf or submitting a stale proof fails the root check with state untouched; clients rebuild the proof once and retry. The vault tracks `paidIn` independently and enforces `amount <= paidIn - paidOut` on every outflow.

## Vault interaction

- `pledge` pairs with top-level `Vault.credit(app, amount)` in `[Payment, Campaign.pledge, Vault.credit]` (both `NoOp`; `credit` final in group). First-touch `credit` checks `Registry.isRegistered(app)`. Full group-position invariants live in [`claim-tree-protocol.md#9-exact-transaction-protocol`](claim-tree-protocol.md#9-exact-transaction-protocol).
- `cancelPledge` and `refund` inner-call `Vault.payBack`; `claim` inner-calls `Vault.payClaim` for `paidIn - paidOut`; `abort` inner-calls `Vault.settle`; `delete` inner-calls `Vault.settle` or `Vault.notifyDelete` (a no-op if `Vault.releaseClaimed` already freed the box).
- Inner vault methods authenticate `Txn.sender == app.address` and reject top-level calls. Outer transactions must declare the vault campaign box reference.

Per-call fees and locked MBR totals live in [`limits.md#current-transaction-fees`](limits.md#current-transaction-fees).

## Design decisions

1. **Hash opcode:** uses `op.sha512_256` (same cost as `op.sha256`), pinned differentially against `projects/utils/testing/claim-tree/reference.ts`.
2. **One app call per spend:** each `cancelPledge`/`refund` nulls one leaf; batching adds path/box complexity with no fee savings.
3. **ALGO-only (no ASA):** avoids opt-in minimum balances, clawback trust, and per-holder state.
4. **Vault-local settlement markers:** `app_global_get_ex` fails on deleted apps, so `delete()` pushes `root`/`N`/`settledAt` into the vault box and `settleOpen` handles vanished creators while the app still exists.
5. **Unconditional settle on delete:** `delete()` settles every non-`Claimed` campaign (including pristine ones) so no vault box can strand.
6. **Creator-only claim and inactivity:** only the creator can call `claim()` on a successful campaign. If a creator never claims, funds stay in the vault and backers cannot refund; no timeout fallback or platform sweep applies to successful campaigns (the 730-day window applies to failed campaigns only).
7. **Creator capital:** the campaign app holds zero ALGO; the creator locks app MBR plus the Registry deposit and recovers both on `[unregister, delete]`. Current numbers and the one-page footprint live in [`limits.md#current-creator-cost-create-a-campaign`](limits.md#current-creator-cost-create-a-campaign).
8. **Immutable creation metadata:** `title` and `metadataUri` have no update method so pledges cannot be re-described; corrections ship via the off-chain [creator updates feed](https://github.com/kasakame/kasakame/issues/58).
9. **Official vault binding:** `create` accepts any nonzero app ID, but settlement and delete read that vault's state; creating against a custom vault that is later deleted strands the campaign app MBR. The SDK always passes the Registry-bound official `ClaimsVault`.
10. **Zero protocol fee (v1):** `claim()`, `cancelPledge()`, and `refund()` pay out 100% of pledged ALGO with no protocol fee; any future fee-bearing version ships as a separate Registry + ClaimsVault deployment bundle without affecting v1 campaigns.

## Implementation notes

1. **OpUp sizing:** each `ensureBudget` iteration submits one ephemeral create-and-delete inner app call (1,000 µA, ~700 ops). `pledge` requests `240 × popcount(N) + 400`; `cancelPledge`, `refund`, and `Vault.refund` request `250 × min(⌊path.length/32⌋, 36) + 700` ([`limits.md#current-transaction-fees`](limits.md#current-transaction-fees)). Oversized paths clamp the request to 36 elements before failing the path-length check.
2. **Raw inner `appArgs` encoding:** ABI-encode dynamic types (the settle `root` carries its uint16 length prefix); pass static `uint64`/`address` args raw.
3. **Delete path:** invoke `delete()` through `send.delete` (or a composer group with `DeleteApplicationOC`); `send.call` with an `onComplete` override mis-encodes the call.
4. **No deploy-time template flags:** omit `updatable`/`deletable` on `send.create`; the TEAL contains no template placeholders for them.
5. **Registry program hash:** registration checks `sha256(itob(approval.length) ‖ approval ‖ clear)` over compiled ARC-56 bytecode. Changing the Campaign program requires a new Registry + Vault bundle ([`architecture.md#registry-binding-and-upgrades`](architecture.md#registry-binding-and-upgrades)).

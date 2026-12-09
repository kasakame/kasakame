# Campaign contract

This page is the reference for the Campaign app: its state, its methods, and the rules each method enforces. The tree math behind pledges and refunds is in [`claim-tree-protocol.md`](claim-tree-protocol.md); the system around the contract is in [`architecture.md`](architecture.md). Compiled sizes, page counts, MBR, and fee formulas are in [`limits.md`](limits.md).

The numeric bounds and fee coefficients in this reference live in [`projects/constants/src/index.ts`](../projects/constants/src/index.ts).

The chain is the source of truth; the indexer is a read model. Escrow and fee behavior below is verified on LocalNet.

## Trust model and receipts

The campaign escrow is never funded and holds nothing. Every pledge payment goes to the vault app account. Each pledge appends one receipt leaf to the campaign's incremental Merkle tree, computed as:

```text
leaf = H(0x01 ‖ backer-address ‖ amount ‖ payment-txid)
```

The leaf commits to the full receipt. Consequences for backers:

- Your pledge is the sum of your live leaves. Re-pledging appends another leaf; the contract adds it to `raised`.
- A cancel or refund nulls the leaf in place. Your leaf stays visible in history with amount zero, so replays can never resurrect it.
- A refund or cancel needs the leaf data (position, amount, payment TxID) plus the authentication path. The frontend rebuilds both from the indexer; the contract verifies the path against the stored root.
- No per-backer state exists on-chain. Nothing to opt into, nothing to close.

The contract owns the root; the frontend owns reconstruction. A stale or forged frontier or path fails closed with state untouched.

## Global state and boxes

### Campaign global state (4 byte-slices + 6 uints)

| Key | Type | Set | Meaning |
| --- | --- | --- | --- |
| `creator` | Account | `create` | Receives `claim()`; authorizes `delete()` |
| `vault` | Application | `create` | ClaimsVault app; receives pledge payments |
| `title` | bytes | `create` | Short on-chain title, max 123 bytes |
| `metadataUri` | bytes | `create` | Off-chain metadata pointer (ARC-3-style JSON), max 117 bytes |
| `goal` | uint64 | `create` | Raise target in microAlgos, 0.1 ALGO to the total supply (10¹⁶ µA) |
| `deadline` | uint64 | `create` | UNIX seconds; must be in the future and at most 180 days after creation |
| `raised` | uint64 | pledges/spends | Live pledged total; rises on `pledge`, falls on `cancelPledge`/`refund` |
| `status` | uint64 | settlement | `0 = Open`, `1 = Failed`, `2 = Claimed` |
| `root` | bytes32 | pledges/spends | Current Merkle root |
| `n` | uint64 | pledges | Append counter; positions are never reused |

### Vault box (per campaign, 65 bytes)

Key = `'c' + appId` (9 bytes). Value = `paidIn (8) ‖ paidOut (8) ‖ root (32) ‖ N (8) ‖ status (1) ‖ settledAt (8)`. Box MBR = 2,500 + 400 × (9 + 65) = **32,100 µA**, parked on the vault's platform-funded account and released by `notifyDelete` / `releaseClaimed` / `finalize`. Opening the box is the vault's only per-campaign cost.

## State machine

`status` starts `Open` and moves one way:

```mermaid
stateDiagram-v2
    Open --> Claimed: claim() - vault pays the creator, settlement recorded
    Open --> Failed: refund() - first refund flips the status, vault pays back
    Failed --> Failed: refund() - while the campaign app exists
    Open --> Deleted: delete() on open-but-unfunded state, or failed-in-fact (settle then close)
    Failed --> Deleted: delete() - settle then close, vault path continues
    Claimed --> Deleted: delete() - notify then close
```

Transitions:

- `claim()` writes `Claimed`, sends the vault total `paidIn - paidOut` to the creator. Only the creator, only after the deadline, only when `raised >= goal`. Double claims fail (`status != Open`).
- The first `refund()` flips the campaign status to `Failed`. The vault box stays `Open` until settlement: `root`/`N`/`settledAt` are recorded when `delete()` settles or when `settleOpen` runs. Any later refund, or vault-direct refund, nulls one leaf and pays the backer. `cancelPledge` works only while `Open`.
- `delete()` settles through the vault, pays the app's leftover balance to the creator, and closes the escrow. Only the creator. `delete()` on a live campaign with live pledges fails, except failed-in-fact (deadline passed, goal missed, or tree full at the cap with goal missed), which settles then closes; on a `Claimed` campaign it notifies the vault so the box deletes. When the campaign's vault has a Registry binding, `delete()` requires the Registry's `unregister` (a NoOp app call) to be the immediately preceding transaction; the Registry requires the delete immediately after, so delisting and deletion are one atomic operation and a raw delete of an official campaign is rejected. An unregistered campaign's `unregister` is a no-op, so the same group cleans up a registration that never landed. The Registry also treats a cap-saturated campaign with the goal missed as failed-in-fact, so the same `[unregister, delete]` group works before the deadline.
- Settling never depends on reading a possibly-deleted app: the campaign pushes `root`/`N`/`settledAt` into the vault box at settle time.

## Methods

| Method | Who | When | Does |
| --- | --- | --- | --- |
| `create(vault, title, metadataUri, goal, deadline)` | anyone | once | Stores creator/vault/title/uri/goal/deadline; zeroes `raised`/`status`/`root`/`n` |
| `pledge(payment, frontier)` | any backer except creator | `Open`, before deadline | Appends one leaf; `raised += amount`; vault records the inflow |
| `cancelPledge(k, amount, txid, path)` | leaf owner (path-bound) | `Open`, before deadline, not a final-day goal-dropping cancel | Nulls leaf `k`; `raised -= amount`; vault pays the backer |
| `refund(k, amount, txid, path)` | leaf owner (path-bound) | after deadline, goal missed, `Failed` | Nulls leaf `k`; `raised -= amount`; vault pays the backer |
| `claim()` | creator | after deadline, goal met | Vault pays the creator `paidIn - paidOut`; writes `Claimed` |
| `delete()` | creator | settled, open with no live pledges, or cap-saturated with goal missed | Settles through the vault, pays leftover balance to the creator, closes the app |

`create` rejects an empty title, a title over 123 bytes, a metadata URI over 117 bytes, a goal below 0.1 ALGO or above 10 billion ALGO (the total ALGO supply), a deadline less than 24 hours out, and a deadline more than 180 days out. `pledge` rejects pledges after the deadline, when not `Open`, with a wrong payment receiver or sender, below 0.1 ALGO or above 10 billion ALGO, from the creator, with a frontier whose length or fold does not match, and when the addition would overflow `raised`. `refund` and `cancelPledge` reject unknown positions, bad TxIDs, wrong path lengths, and proofs that do not match the root. Amounts are never reduced by fees.

In the final 24 hours, `cancelPledge` also rejects a cancel that would drop a campaign currently at or above its goal below the goal (`raised >= goal && amount > raised - goal`). A campaign that is already below its goal is unaffected, and a cancel that leaves the campaign at or above the goal is allowed. This follows Kickstarter's last-24-hour goal protection. A one-day campaign is entirely inside the window, so once it reaches its goal, a goal-dropping cancel is blocked for the rest of the campaign; the UI discloses this. `refund` after the deadline is not gated.

Every user-facing method (`create`, `pledge`, `cancelPledge`, `refund`, `claim`, `delete`) requires a **top-level caller** (`Global.callerApplicationId == 0`). An app-created inner group could satisfy the position checks but would leave the campaign tree unreadable to the SDK, so it is rejected before a leaf is appended. The campaign's inner calls to the vault are unaffected; see [`claim-tree-protocol.md`](claim-tree-protocol.md#top-level-caller-model).

## Pledge accounting

`raised` counts live leaves only. Each spend subtracts the spent amount, so the creator's claim is the live total by construction:

```text
pledge 300 → raised 300
pledge 200 → raised 500
cancel 300 → raised 200
claim        → creator paid 200
```

Pledge does not mint assets, write per-backer boxes, or touch global state beyond `raised`/`root`/`n`. The vault's `paidIn` counts verified inflows independently, and every vault outflow runs a balance guard (`amount <= paidIn - paidOut`), so no accounting bug in the campaign can drain another campaign's funds.

## Design decisions

1. **Hash opcode.** `op.sha256` is plain SHA-256; the protocol hash is `op.sha512_256` (same cost). The offline and integration suites pin this differentially against the reference oracle.
2. **One App-call per spend.** Each `cancelPledge`/`refund` spends one leaf. Grouping N spends per call is possible but adds paths, larger boxes, and messier failure modes for no fee saving (each spend is one app call either way).
3. **No ASA anywhere.** Assets would add opt-in minimum balances, clawback trust, and per-holder state. The tree needs none of that.
4. **Vault-local settlement markers.** `app_global_get_ex` fails on deleted apps, so vault logic never reads a possibly-deleted campaign's state. The campaign pushes `root`/`N`/`settledAt` into its vault box; `settleOpen` covers vanished-creator campaigns from live globals.
5. **Delete-before-fund is a creator no-op.** `delete()` materializes failed-in-fact campaigns (deadline passed, goal missed, or tree full at the cap with goal missed) through `settle` before closing, so a failed campaign with no live pledges deletes without stranding anything.
6. **Unconditional settle on delete.** `delete()` settles for every non-`Claimed` campaign, even pristine ones, so any existing box is settled and swept through `finalize` instead of stranding. New credits always follow a pledge, so there are no new pledge-less inflows.
7. **Creator pays the way.** Nothing funds the campaign app itself. The current campaign program is 2 pages (2,253 B total, 1 extra page), so creation locks the app MBR (571,000 µA) plus the 18,900 µA registration deposit = **589,900 µA (~0.59 ALGO)**, all of it returned O(1) in the atomic `[unregister, delete]` group; the create flow also spends ~3,000 µA in transaction fees. The 1-page target is ~0.49 ALGO (489,900 µA); an extra page adds 100,000 µA. The 32,100 µA box MBR sits on the vault's platform-funded account and returns to the vault pool via `notifyDelete` / `releaseClaimed` / `finalize`. See [`limits.md`](limits.md) for the current size/MBR/fee table and the rule against silently changing this cost.
8. **No metadata updates.** `title` and `metadataUri` are creation-time fields and there is no `updateMetadata()`, deliberately: a backer's pledge can never be re-described under them. Corrections and progress ship through the off-chain [creator updates feed](https://github.com/kasakame/kasakame/issues/58), and mutability can return later via the off-chain JSON.
9. **Use the official vault.** `create` accepts any nonzero app id, but every settlement and delete path reads that vault's state and calls its methods. A campaign created against a custom vault that is later deleted cannot `delete`: the vault global read fails and the 571,000 µA campaign app MBR stays locked. The SDK always passes the Registry-bound official ClaimsVault.

## Multi-backer examples

Pledges accumulate per leaf; spends null per leaf:

```text
A pledges 300 (leaf 0), B pledges 200 (leaf 1) → raised 500, root R2
A cancels leaf 0                              → raised 200
deadline passes, goal missed
B refunds leaf 1                              → raised 0
```

Double-spend of one leaf fails: the second proof no longer matches the root. Concurrent spends that move the root between read and submit fail the same way; the frontend rebuilds the proof once and retries.

## Vault interaction

The campaign never holds funds, so every payout is an inner vault call. User-initiated methods stay top-level; the inner calls are the campaign's own instructions to the vault:

- `pledge` pairs with top-level `Vault.credit(app, amount)`, which verifies the payment from the outer group and adds it to `paidIn`.
  The payment must be immediately before `pledge`, and the matching `credit` must be immediately after it and the group's final
  transaction; both the pledge and credit must be `NoOp` app calls (`ClearState` runs the clear program and is rejected). The vault
  also requires that preceding `pledge`, so a credit without a pledge is rejected and every payer is a
  backer. `pledge` asserts the credit's app id and amount, so a pledge can never be left uncredited. First-touch `credit` also
  checks Registry registration, so an unregistered campaign cannot open a vault box.
- `cancelPledge`/`refund` inner-call `payBack`; `claim` inner-calls `payClaim` with the derived amount `paidIn - paidOut`.
- `delete` inner-calls `settle` (or `notifyDelete` when `Claimed`). A claimed box can also be released permissionlessly with
  `Vault.releaseClaimed(app)`; `notifyDelete` is then a no-op, so the campaign still deletes cleanly.

Inner calls authenticate the caller as the campaign app address; top-level calls to `payBack`/`payClaim`/`settle`/`notifyDelete` fail. Box access on the outer transaction must declare the vault campaign box. The full vault reference is in the protocol spec (§9); the fee table below carries the measured outer-call costs.

## Testing

The full behavioral matrix lives in `contract.algo.spec.ts` (100% lines/branches/functions) plus the LocalNet integration suite (µA-exact ledger accounting, oracle-differential roots). Vault and Registry suites live next to their contracts. See [`testing.md`](testing.md).

## Fees

Measured on LocalNet; each inner transaction costs one current minimum fee via `extraFee` (1,000 µA on LocalNet; the SDK reads `SuggestedParams.minFee`). Amounts are never reduced by fees. The full size/MBR/fee table, including the current create cost and the dynamic SDK extras, is in [`limits.md`](limits.md).

| Call | SDK total | Notes |
| --- | ---: | --- |
| create + register | 5,000 µA | measured on-chain 3,000; plus 589,900 µA locked (app MBR + deposit) |
| pledge group (pay + pledge + credit) | 4,000-10,000 µA | 4,000 base; +1,000 per tree-shape OpUp take |
| `cancelPledge` / campaign `refund` | 5,000-18,000 µA | outer + inner `payBack` + inner payment; +1,000 per funded OpUp take |
| vault `refund` | 4,000-17,000 µA | outer + inner payment; +1,000 per funded OpUp take |
| `claim` | 3,000 µA | app call + inner `payClaim` + inner payment |
| `[unregister, delete]` | 5,000 µA | unregister + deposit + delete + settle/notify + escrow close |
| `delete` component (inside `[unregister, delete]`) | 3,000 µA | settle/notify + escrow close; official campaigns always require the unregister pair |
| `Registry.unregister` alone | 2,000 µA | unregister + inner deposit |
| `settleOpen` (no inners) | 1,000 µA | permissionless; SDK helper, no CLI command |
| `finalize` | 2,000 µA with residual, 1,000 µA without | permissionless; SDK helper, no CLI command |
| `releaseClaimed` | 1,000 µA | permissionless; SDK helper, no CLI command |

The pledge and spend extras are derived from the tree (`popcount(N)` for a
pledge, the `(r, c, top)` path shape for a spend); the fee ranges above cover
the supported tree size, capped at 524,287 positions. See
[`limits.md`](limits.md#supported-tree-size).

## Implementation notes

1. **OpUp sizing.** Each `ensureBudget` iteration submits one inner app call (the Puya create-and-delete program), costing 1,000 µA and adding ~700 ops. `pledge` sizes for `240 × popcount(N) + 400`; `spendLeaf`/`vault.refund` size for `250 × (r + c) + 100 × top + 700`. The SDK mirrors these formulas; `claim` and `delete` are fixed (inner call + payment, settle/notify + close).
2. **Two encoding rules for raw inner appArgs** (see the vault interaction above). ABI-encode dynamic types: the settle `root` (`byte[]`) carries its uint16 length prefix. Static `uint64`/`address` args go raw.
3. **Delete path.** `delete()` uses the dedicated `send.delete` path (or a manual composer group with `DeleteApplicationOC`). `send.call` with an `onComplete` override mis-encodes the call.
4. **No `updatable`/`deletable` flags.** Do not pass them to the campaign app factory's `send.create`; the contract TEAL has no deploy-time templates for them.
5. **Registry program hash.** Registration compares `sha256(itob(approval.length) ‖ approval ‖ clear)` over the approval **and clear-state** programs. The 8-byte length prefix binds the approval/clear split, so moving bytes between the two programs changes the hash. The deploy script hashes the ARC-56 bytecode, exactly what the SDK/AppFactory deploys. The Campaign hash is fixed when the Registry is created; changing the Campaign program requires a new Registry and Vault bundle. See [`limits.md`](limits.md) and [`architecture.md`](architecture.md#registry-binding-and-upgrades).

## AVM and TypeScript notes

- `assert` is imported explicitly; it is not a global.
- `GlobalState` and `BoxMap` properties take the options object, for example `BoxMap<Account, uint64>({ keyPrefix: 'p' })`.
- Create-time methods use `@abimethod({ onCreate: 'require' })`.
- Reading a missing `BoxMap` entry's `.value` fails; use `.get({ default: 0 })` for first-write patterns.
- ABI payment arguments are `gtxn.PaymentTxn`, asset-transfer arguments are `gtxn.AssetTransferTxn`, and the escrow address is `Global.currentApplicationAddress`.
- Store an asset id as `GlobalState<uint64>` and wrap it with `Asset(...)` where a reference type is needed.
- Inner asset transactions and `op.AssetHolding.assetBalance` require the asset in the outer call's foreign assets. Grouped `gtxn` transfers pool their own assets, so `refund(axfer)` needs none.
- Destroy an ASA with `itxn.assetConfig({ configAsset, fee: Uint64(0) })` and no other fields; this is valid while the creator holds the full supply.
- Inner app calls that read or write another app's boxes need the box names in the outer call's `boxReferences`. Keep BoxMap keys derivable from ABI arguments so `populateAppCallResources` can fill them; a key derived from an inner-created id cannot be declared.
- Inner app calls use raw ARC-4 selectors. The emitted signatures flatten `Application` to `uint64` and `Account` to `address`; compute the selectors from the emitted ARC-56 and pin them in a test. A readonly bool return arrives as the inner call's `lastLog` (`0x151f7c75` + `0x80` or `0x00`).
- Reading a foreign app's global state uses `op.AppGlobal.getExUint64` or `getExBytes(app, key)`. Foreign box reads have no opcode; derive lookups from caller-supplied ids verified against local mappings.
- A box written by an app is charged to that app's account. The Registry app account must be funded before `register()` writes its registration box.
- A zero-amount asset transfer opts a receiver in only when sender equals receiver; an app cannot opt another account in.

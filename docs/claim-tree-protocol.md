# kasakame Claim Tree Protocol - Specification

> This specification defines the claim tree: a trustless **incremental frontier-Merkle claim tree with in-place null-deletion**. The independent reference implementation and property suite live in [`reference.ts`](../projects/utils/testing/claim-tree/reference.ts) (driven by `test/utils/oracle.ts`). Numeric constants live in [`projects/constants/src/index.ts`](../projects/constants/src/index.ts).

## 1. Scope and protocol sources

System architecture and Registry upgrades live in [`architecture.md`](architecture.md), Campaign state and methods in [`campaign.md`](campaign.md), and AVM hard limits, compiled sizes, MBR, and measured fees in [`limits.md`](limits.md).

AVM assumptions below were verified against go-algorand `master` (`opcodes.go`, `TEAL_opcodes_v12.md`, `consensus.go`, `application.go`, `userBalance.go`): `sha512_256` costs 35 ops; `txn TxID` / `gtxn i TxID` returns 32 bytes; group opcode pooling adds 700 ops per top-level and inner app call; `block` exposes header fields only (no history or state-proof opcodes).

## 2. Formal protocol definition

### Hash function

`H(x) = SHA-512/256(x)` — the AVM `sha512_256` opcode (`op.sha512_256`). `Z = 0x00 × 32` (32 zero bytes).

### Leaf

```text
leaf = H( 0x01 ‖ backer ‖ amount ‖ paymentTxId )
      backer      : 32 bytes - pledger address (contract-derived: Txn.sender)
      amount      :  8 bytes - big-endian uint64 (contract-derived: payment.amount)
      paymentTxId : 32 bytes - pledge payment TxID (contract-derived: payment.txnId)
```

**Domain separation:** internal node combines and peak folds hash two 32-byte values (64-byte preimages). The 73-byte `0x01`-prefixed leaf preimage has distinct length and prefix, preventing leaf/node confusion.

**Contract derivation:** the contract computes the leaf directly from `Txn.sender`, `payment.amount`, and `payment.txnId` in the atomic pledge group and asserts `leaf ≠ Z`. The caller supplies none of the leaf components at pledge time.

## 3. Canonical tree definition

The tree is a **left-filled binary Merkle tree over `N` positions**, where `N` is the monotonic append counter (never decremented).

- **Positions:** `0 … N−1`; position `i` holds a leaf value `v_i ∈ {leaf, Z}`.
- **Nodes:** node `(l, i)` covers `[i·2ˡ, (i+1)·2ˡ)` and exists iff `(i+1)·2ˡ ≤ N`. Leaf level: `(0, i) = v_i`. Internal: `(l, i) = H((l−1, 2i) ‖ (l−1, 2i+1))`.
- **Tree shape:** uniquely determined by `N`.
- **Peaks (frontier):** `N = Σ 2ˡ` over set bits. Each set bit `l` gives one peak `f_l` — the root of the complete subtree ending at `N`. Peak count `p = popcount(N)`, ordered ascending by level `[f₀, f₁, …]`.
- **Fold (stored root):**

```text
fold([f₀ … f_{p−1}])  =  acc := f_{p−1};  for j = p−2 … 0:  acc := H(acc ‖ f_j)
```

The highest peak is always the left child of every combine, matching the natural left-filled tree root. Empty tree: `Root(∅) = Z` while `N = 0`.

| N | Symbolic root |
| --- | --- |
| 0 | `Z` |
| 1 | `l₀` |
| 2 | `H(l₀‖l₁)` |
| 3 | `H(H(l₀‖l₁)‖l₂)` |
| 4 | `H(H(l₀‖l₁)‖H(l₂‖l₃))` |
| 5 | `H(H(H(l₀‖l₁)‖H(l₂‖l₃))‖l₄)` |
| 6 | `H(H(H(l₀‖l₁)‖H(l₂‖l₃))‖H(l₄‖l₅))` |
| 7 | `H(H(H(H(l₀‖l₁)‖H(l₂‖l₃))‖H(l₄‖l₅))‖l₆)` |
| 8 | `H(H(H(l₀‖l₁)‖H(l₂‖l₃))‖H(H(l₄‖l₅)‖H(l₆‖l₇)))` |

## 4. Frontier authentication and append

`pledge()` takes the caller-supplied frontier as one concatenated byte string of `p = popcount(N)` ascending peaks (`32·p` bytes, length asserted against stored `N`).

1. **Payment checks** (§9) verify the paired payment atomically.
2. **Frontier authentication:** compute `fold(frontier)` from stored `N` and assert equality with `storedRoot`. Under SHA-512/256 collision resistance, only the committed tree's peaks fold to `storedRoot`.
3. **Merge cascade:** `g := leaf; l := 0; while bit l of N is set: g := H(f_l ‖ g); l += 1` (older peak left, incoming node right).
4. **Surviving peaks:** peaks at levels `> l` survive; `g` becomes the peak at level `l`.
5. **New root:** `root′ = fold([g] ‖ surviving peaks)`, `N′ = N + 1`.

**Induction invariant:** `storedRoot = Root(v₀ … v_{N−1})`. Base: `N = 0, root = Z`. Append preserves the canonical left-filled root by construction; nullification preserves it per §5.

## 5. Nullification (refund)

A spend proof carries `(k, amount, paymentTxId, path)`, with `paymentTxId` a fixed 32-byte ABI value (`byte[32]`), so malformed lengths reject before the method body. The contract:

1. Recomputes `leaf_k = H(0x01 ‖ Txn.sender ‖ amount ‖ paymentTxId)`.
2. Reconstructs the root from `leaf_k` along `path` and asserts equality with `storedRoot`.
3. Recomputes and stores the root with `Z` in place of `leaf_k`, updates accounting (`raised -= amount` on Campaign; `paidOut += amount` on ClaimsVault), and pays `amount`.

**Path structure** (derived from `(N, k)`): for `l = 0, 1, …` while `(((k>>l)⊕1)+1)·2ˡ ≤ N`, append sibling `(l, (k>>l)⊕1)` (count `r`, where peak `f_r` contains `k`). Next comes `top` — the fold of all peaks at levels `> r` (32 bytes, omitted when none exist; `e ∈ {0, 1}`) — followed by peaks at levels `< r` in ascending order (`c = popcount(N mod 2ʳ)`). Expected length `r + c + e` is asserted.

**Combine rule:** for the first `r` siblings, bit `l` of `k` sets child order (`0` → `H(current ‖ sibling)`, `1` → `H(sibling ‖ current)`); if `top` exists, `acc := H(top ‖ acc)`; then for each lower peak in **descending** order, `acc := H(acc ‖ peak)`.

### Proofs A–G

- **A. Validity:** replacing `leaf_k` with `Z` over the same siblings yields `Root(v₀ … Z … v_{N−1})`.
- **B. Append compatibility:** because nullification preserves `storedRoot = Root(v₀ … v_{N−1})` and append depends only on `(root, N)`, appends and nulls interleave arbitrarily (verified across 100 randomized sequences and the trace `append A, B, C; refund B; append D; refund A; append E; refund D; append F`).
- **C. Arbitrary ordering:** positions null in any order provided `k < N` and the leaf is live.
- **D. Double refund:** once position `k` holds `Z`, any replay of `leaf_k ≠ Z` reconstructs the prior root and fails deterministically.
- **E. Amount binding:** `amount` is hashed into `leaf_k`; altering it breaks root verification.
- **F. Sender binding:** `leaf_k` hashes `Txn.sender`; only the original pledger can authenticate the leaf.
- **G. Transaction binding:** `paymentTxId` was captured from the pledge group and hashed into `leaf_k`; substituting any other TxID breaks the hash.

## 6. Frontier after deletions

After nullifications, the frontier remains the canonical frontier of the current leaf vector `v_i ∈ {Z} ∪ leaves`. Nulling `k` updates only the peak containing `k` and the folded root.

**Client/indexer reconstruction (from public chain history):**

1. Replay pledges in `(round, txn-index)` order: derive `leaf = H(0x01 ‖ sender ‖ amount ‖ txid)` from each group's payment and apply the §4 merge cascade.
2. Replay nullifying calls (`cancelPledge`, `refund`, `Vault.refund`) in order: replace leaf `k` with `Z` and recompute its path.

The contract never stores the frontier; stale or forged frontiers fail `fold(frontier) == storedRoot` atomically.

## 7. Concurrency and stale proofs

Algorand applies transactions serially and groups atomically:

- **Concurrent spends against root `R₀`:** A lands first (`R₀ → R₁`). Because `R₁` commits every leaf, B's proof against `R₀` fails atomically with nothing written (whether paths overlap or not). B rebuilds the path and retries.
- **No stale-root overwrite:** the contract writes only roots it recomputed from its own state plus a verified proof.
- **Spend vs append (`OPEN`):** whichever lands second fails its fold or root check and retries.
- **Delete vs refund:** `delete()` settles the vault box atomically; a racing refund executes either before (via `Campaign.refund`) or after (via `Vault.refund`), never losing funds.
- **Delete vs pledge:** `Vault.credit` requires the box to be absent or `OPEN`; a settlement landing first reverts the pledge group.

### Recent-root decision

The protocol stores one current root. Accepting recent roots would allow double-spending a leaf nulled since an older root unless the contract also stored a spent-position set. At `MAX_TREE_SIZE = 2¹⁹ − 1`, a 65,536-byte bitmap locks ~26.2 ALGO in two boxes (vs 32,100 µA for the current vault box), and a sparse spent map locks 400 µA per byte (~36 ALGO at 10,000 entries).

Modeled stale-proof probability `1 − e^(−λT)` (wallet window ~6 s, CLI ~2 s; one automatic retry squares the rate):

| Campaign write rate | First attempt (6 s) | After one retry | First attempt (2 s) |
| --- | --- | --- | --- |
| 1 per 500 s | 1.2% | 0.01% | 0.4% |
| 1 per 100 s | 5.8% | 0.34% | 2.0% |
| 1 per 20 s | 25.9% | 6.7% | 9.5% |

The SDK clears its replay cache, rebuilds the proof, and retries once in `retryOnStaleProof`; a second conflict surfaces as a retryable `contract` error.

## 8. Receipt design

All proof data is reconstructable from public chain history; a receipt is a cache, never a secret.

- **Recommended cache (56 bytes):** `campaignAppId (8) ‖ k (8) ‖ amount (8) ‖ paymentTxId (32)`.
- **Reconstructable:** authentication path, current root, and current `N` (read from chain state; `N`-at-pledge-time is unneeded because path shape depends only on `(k, current N)`).
- Possession of receipt data without control of the pledger's address grants zero spend power (§5-F).

## 9. Exact transaction protocol

Three contracts participate: **Campaign**, **ClaimsVault**, and **Registry**. The vault holds all pledged ALGO; campaign escrows hold zero ALGO.

### Vault global state and boxes

Global state: `registry (Application)`, `refundWindow (uint64)`, `sweepTarget (Account)`, `totalLiability (uint64)`. Campaign global schema is documented in [`campaign.md#global-state-and-boxes`](campaign.md#global-state-and-boxes).

Per campaign, one 65-byte box with key `'c' ‖ appId` (9 bytes; MBR 32,100 µA):

```text
paidIn (8, BE) ‖ paidOut (8, BE) ‖ root (32) ‖ N (8, BE) ‖ status (1) ‖ settledAt (8, BE)
```

`status`: `1 = OPEN`, `2 = FAILED`, `3 = CLAIMED`. Inner vault methods authenticate `Txn.sender == app.address`; first-touch `credit` verifies Registry admission.

### Pledge

Atomic group: `[Payment (backer → vault, amount a), Campaign.pledge(payment, frontier), Vault.credit(app, amount)]`.

Position guards ensure one payment backs exactly one pledge and one credit, preventing payment replay or uncredited leaves: `Payment` is immediately before `pledge`, `credit` is immediately after `pledge` and **final in the group**, and both app calls must be `NoOp` (rejecting `ClearState` bypasses). Standalone credits are rejected so every inflow has a backer leaf.

- **`Campaign.pledge` asserts:** top-level caller (`Global.callerApplicationId == 0`); `status == OPEN`; on or after `startsAt` (`latestTimestamp ≥ startsAt`); before deadline; the ABI payment transaction is bound to `Txn.groupIndex − 1` and type-checked as a payment; `payment.receiver == vault.address`; `payment.sender == Txn.sender`; `payment.amount` within bounds; `Txn.sender != creator`; `frontier.length == 32·popcount(N)`; next txn is `NoOp` `Vault.credit(app, amount)` from same sender; `leaf ≠ Z`; `fold(frontier) == root`; `N < MAX_TREE_SIZE`; `raised + amount` does not overflow; if `hardCap > 0`, `raised + amount ≤ hardCap`. Updates `root`, `N`, `raised`.
- **`Vault.credit` (top-level, backer-signed) asserts:** `Global.callerApplicationId == 0`; `Txn.groupIndex == Global.groupSize − 1`; preceding txn is type-checked as an application call and must be a `NoOp` `Campaign.pledge` for `app` and `Txn.sender`; box is absent or `OPEN`; if absent, inner-call `Registry.isRegistered(app)` returns true; the transaction at `groupIndex − 2` is type-checked as a payment and pays `vault.address` from `Txn.sender` for `amount` with no `closeRemainderTo`/`rekeyTo`. Increments `paidIn += amount` (creating the box on first pledge).

### Top-level caller model

User-facing methods assert `Global.callerApplicationId == 0`:

- **Campaign:** `create`, `pledge`, `cancelPledge`, `refund`, `claim`, `abort`, `delete`.
- **ClaimsVault:** `create`, `credit`, `refund`, `settleOpen`, `finalize`, `releaseClaimed`.
- **Registry:** `create`, `bindVault`, `register`, `unregister`.

Campaign-driven vault methods (`payBack`, `payClaim`, `settle`, `notifyDelete`) and `Registry.isRegistered` remain inner-callable.

Clients reconstruct each campaign tree from **top-level** block transactions; inner transactions nest inside outer app metadata ([inner transaction spec](https://specs.algorand.co/avm/avm-ops-inner-transactions)) and cannot be paired by the SDK. Rejecting inner callers blocks an app from submitting a valid `[inner pay, inner pledge, inner credit]` group that would make the tree unreadable. Trade-off: application accounts (DAOs, smart-contract wallets) cannot act as creators or backers; regular wallets and multisigs are unaffected.

### Cancel (pre-deadline, `OPEN`)

`[Campaign.cancelPledge(k, amount, txid, path)]` asserts `OPEN`, before deadline, final-day goal protection ([`campaign.md`](campaign.md)), `k < N`, and valid proof; nulls leaf `k`; `raised -= amount`; inner-calls `Vault.payBack(app, Txn.sender, amount)`.

`Vault.payBack` asserts `Txn.sender == app.address`, box `OPEN`, and `amount ≤ paidIn − paidOut`; increments `paidOut += amount` and pays `backer`.

### Refund, campaign alive (post-deadline, vault box `OPEN`)

`[Campaign.refund(k, amount, txid, path)]` asserts deadline passed and `raised < goal`, flips `OPEN → FAILED` on first refund, verifies and nulls `k`, decrements `raised`, and inner-calls `Vault.payBack`, which requires the vault box to be `OPEN`. It works with no creator involvement while the campaign app exists and its vault box remains `OPEN`. After `abort()` or `settleOpen()` settles the box to `FAILED`, `Vault.payBack` rejects and refunds route through `Vault.refund` even while the campaign app exists; after `delete()`, only `Vault.refund` can run. Settlement deletes the box immediately when `paidIn == paidOut`, leaving nothing to refund.

### Refund, after settlement (campaign may be deleted)

`[Vault.refund(app, k, amount, txid, path)]` asserts box exists, `status == FAILED`, `k < N`, within refund window (§13), and valid proof against the box's stored `(root, N)`; nulls leaf `k` in the box; asserts `amount ≤ paidIn − paidOut`; increments `paidOut += amount`; pays `Txn.sender`. Never reads the campaign app.

### Successful settlement

- **`Campaign.claim()` (creator):** asserts deadline passed, `raised ≥ goal`, `status == OPEN`; sets `CLAIMED`; inner-calls `Vault.payClaim(app)`. `Vault.payClaim` asserts `Txn.sender == app.address` and box `OPEN`, derives `payout = paidIn − paidOut`, reads `app.creator`, pays creator, sets `paidOut += payout` and `status = CLAIMED`. Creator inactivity on successful campaigns leaves funds in the vault until the creator claims ([`campaign.md#design-decisions`](campaign.md#design-decisions)).
- **`[Registry.unregister(app), Campaign.delete()]` (creator):** atomic cleanup group ([`campaign.md#state-machine`](campaign.md#state-machine)). On a `Claimed` campaign, `delete` inner-calls `Vault.notifyDelete(app)`, which asserts `CLAIMED` and `paidIn == paidOut` and deletes the box (no-op if already released).
- **`Vault.releaseClaimed(app)` (permissionless):** asserts `CLAIMED` and `paidIn == paidOut`, then deletes the box so claimed boxes never pin vault MBR.

### Failed settlement

Three paths converge on `status = FAILED` in the vault box:

- **`Campaign.abort()` (creator, before deadline):** asserts `status == OPEN` and `latestTimestamp < deadline` (regardless of `raised`), sets campaign `status = FAILED`, and inner-calls `Vault.settle(app, root, N)` so backers can refund immediately through `Vault.refund`.
- **`Campaign.delete()` (creator):** inner-calls `Vault.settle(app, root, N)` (`Txn.sender == app.address`; deletes the box immediately if `paidIn == paidOut` in either `OPEN` or `FAILED`; otherwise writes `root, N, settledAt = latestTimestamp, status = FAILED` if `OPEN`, or no-ops if already `FAILED`).
- **`Vault.settleOpen(app)` (permissionless):** asserts box `OPEN`, reads live campaign globals, verifies `vault` matches, `root` is 32 bytes, and either deadline passed with `raised < goal` or `n == MAX_TREE_SIZE && raised < goal`; deletes the box immediately if `paidIn == paidOut`, otherwise writes `root, N, settledAt = now, status = FAILED`. After this, `payBack` rejects and refunds flow through `Vault.refund`.

Once `status == FAILED` and either `paidIn == paidOut` or `latestTimestamp > settledAt + refundWindow`, permissionless `Vault.finalize(app)` pays `paidIn − paidOut` to `sweepTarget` and deletes the box in O(1). When `Vault.settle(app, root, n)` or `Vault.settleOpen(app)` runs on a campaign with `paidIn == paidOut`, it deletes the box directly without waiting for `finalize`.

### Cross-campaign isolation and outer resource references

Inner vault calls authenticate `Txn.sender == app.address`, blocking cross-campaign calls. Top-level `credit` requires a matching preceding `pledge` for the same `app`; misattribution is impossible without self-harm (§17 #31).

Outer transactions triggering vault calls must declare the vault campaign box (`'c' ‖ appId`) in `boxReferences` and the vault app in `appReferences`; first-touch `credit` also declares the Registry app and its registration box (`'r' ‖ appId`).

## 10. State layout

See [`campaign.md#global-state-and-boxes`](campaign.md#global-state-and-boxes) for the schemas and [`limits.md`](limits.md) for current MBR and storage costs. No local state, ASA, or per-backer on-chain storage exists anywhere.

## 11. Accounting and solvency

All invariants are enforced on-chain:

1. `paidIn` increments only on vault-verified in-group payments (§9 `credit`).
2. `paidOut` increments only via `payBack`, `payClaim`, and `Vault.refund`, each guarded by `amount ≤ paidIn − paidOut`, so `paidOut ≤ paidIn` always holds.
3. Every leaf matches one verified payment and one `credit` (§9 group-position guards), so `refunds + cancels + claim ≤ paidIn`.
4. `finalize` pays `paidIn − paidOut`, so per campaign `paidIn = cancels + liveRefunds + vaultRefunds + claim + residual`.
5. **Pooled isolation:** per-campaign balance guards prevent one campaign's outflows from touching another campaign's funds.
6. **Storage reserve isolation:** `totalLiability` tracks `sum(paidIn − paidOut)` across all boxes; box creation asserts `vault.balance − totalLiability ≥ vault.minBalance` so box MBR never borrows against escrowed backer pledges.

## 12. State machines

Campaign app transitions live in [`campaign.md#state-machine`](campaign.md#state-machine).

### Vault box

```text
absent ──credit──▶ OPEN          (first pledge; campaign OPEN, Registry check on creation)
OPEN ──credit/payBack──▶ OPEN
OPEN ──payClaim──▶ CLAIMED ──notifyDelete/releaseClaimed──▶ absent
OPEN ──settle (paidIn == paidOut)──▶ absent
OPEN ──settle (paidIn > paidOut)──▶ FAILED
OPEN ──settleOpen (paidIn == paidOut)──▶ absent
OPEN ──settleOpen (paidIn > paidOut)──▶ FAILED
FAILED ──refund──▶ FAILED        (within window; paidOut grows)
FAILED ──settle (paidIn == paidOut)──▶ absent
FAILED ──finalize──▶ absent      (window closed or paidIn == paidOut; residual to sweepTarget)
```

Rejected: `credit`/`payBack` on `FAILED`/`CLAIMED`; `credit` without preceding `Campaign.pledge` or on a non-`OPEN` campaign; `refund` on non-`FAILED` or past window; `finalize` before window unless `paidIn == paidOut`; double `finalize`. Double `settle` is an idempotent no-op.

### Edge cases

- **Zero pledges / abandonment:** box stays absent; `delete()` with `raised == 0` succeeds (`settle` no-ops); `settleOpen` rejects an absent box.
- **One pledge:** single-leaf tree, path length 0.
- **Boundary timing:** consensus serialization places a transaction strictly before or after `deadline`; pre-deadline exits use `cancelPledge`, post-deadline use `refund`.
- **Creator disappears on a failed campaign:** permissionless `settleOpen` opens vault refunds.
- **Backers never refund:** nothing blocks settlement (§17); `finalize` sweeps residual in O(1) after the refund window.

## 13. Refund window decision

`ClaimsVault` enforces a bounded **730-day** failed-campaign refund window (`refundWindow`, fixed at vault creation, valid range 30 days to 10 years). Unbounded refunds would pin every failed campaign's 32,100 µA box and residual liability forever (violating Requirement B). Within `latestTimestamp <= settledAt + refundWindow`, backers self-refund permissionlessly (satisfying Requirement A; both the window and `sweepTarget` are disclosed in the UI at pledge time). Afterward — or immediately once `paidIn == paidOut` — permissionless `finalize()` sweeps residual ALGO to `sweepTarget` (platform treasury, or a community fund on a future vault) and frees the box. Target validation rules live in [`limits.md#sweep-target`](limits.md#sweep-target); paying residual to the creator was rejected because it would reward failure.

## 14. Opcode and resource analysis

Derived from `projects/utils/testing/claim-tree/reference.ts`:

| N | popcount(N) | pledge `H` calls (2·popcount) | worst-case refund path length | refund `H` calls (2·path+1) |
| --- | --- | --- | --- | --- |
| 1 | 1 | 2 | 0 | 1 |
| 10 | 2 | 4 | 4 | 9 |
| 100 | 3 | 6 | 8 | 17 |
| 1,000 | 6 | 12 | 14 | 29 |
| 10,000 | 5 | 10 | 17 | 35 |
| 65,535 (2¹⁶−1) | 16 | 32 | 30 | 61 |
| 65,536 (2¹⁶) | 1 | 2 | 16 | 33 |
| 100,000 | 6 | 12 | 21 | 43 |
| 131,071 (2¹⁷−1) | 17 | 34 | 32 | 65 |
| 131,072 (2¹⁷) | 1 | 2 | 17 | 35 |
| 262,143 (2¹⁸−1) | 18 | 36 | 34 | 69 |
| 524,287 (2¹⁹−1) | 19 | 38 | 36 | 73 |
| 1,000,000 | 7 | 14 | 25 | 51 |

Worst case for pledge is `N = 2ᵏ−1` (maximal popcount); worst case for refund is position 0 of `N = 2ᵏ−1` (path `2k−2`).

**Budget and OpUp model:** each `sha512_256` costs 35 ops plus loop slicing/concatenation overhead. Inner self-calls are forbidden by consensus ([Inner Transactions](https://dev.algorand.co/concepts/smart-contracts/inner-txn/)), so heavy methods call Puya's `ensureBudget(requiredOps)`, which submits ephemeral create-and-delete inner app calls (1,000 µA each, +700 ops gross, ~675 ops net after ~25-op loop cost, exiting when `required + 10 ≤ OpcodeBudget`):

- **Pledge** (2 top-level app calls; prelude leaves ~1,000 ops): `ensureBudget(240·popcount(N) + 400)`. Measured takes: N=15 → 1; N=1,000 → 2; N=131,071 → 5; `2¹⁹ − 1` → 6.
- **Spend (`cancelPledge`, `refund`, `Vault.refund`):** sized from the caller's path blob before `pathLen`/`popcount` run: `ensureBudget(250·min(⌊path.length/32⌋, 36) + 700)` (`h = r + c + top`, capped at the 36-element protocol maximum so oversized paths fail on the length check within the 16-inner-transaction limit). The ABI router and guards leave ~600 of the 700 base ops. Measured takes: N=4, k=2 → 2; N=100, k=0 → 4; N=1,023, k=11 (h=18) → 7; `2¹⁹ − 1` (h=36), k=0 → 14.

The SDK mirrors these formulas with zero pre-top-up headroom on spends (`ceil((250·h + 700 + 12) / 670)`) and sizes pledge takes on the net 670 after the ~1,000-op prelude (`ceil((240·popcount(N) + 400 + 10 − 1,000) / 670)`), which can fund one extra take over the measured count at some rungs (for example N=131,071); spends fund up to 15 takes while the contract requests at most 14 (14 takes + `payBack` + payment = 16 inner txns = `MaxInnerTransactions`). `FEE_CREDIT_EXTRA_MICRO_ALGOS` (1,000 µA) covers the first-touch Registry check. The `07-tree-boundaries` ladder's N=1,023 rung (`CON-221`, `h = 18`, 7 takes) proves ≥ 487 prelude ops survive (above the ~262 needed at cap).

**Supported cap, footprint, and fees:** `Campaign.pledge` caps `N` at **524,287** (`2¹⁹ − 1`; argument ceiling `N ≤ 2³² − 1` is higher, bounded by `MaxInnerTransactions = 16`). See [`limits.md#supported-tree-size`](limits.md#supported-tree-size) for cap saturation and AVM shapes, [`limits.md#current-compiled-footprint`](limits.md#current-compiled-footprint) for bytecode sizes, and [`limits.md#current-transaction-fees`](limits.md#current-transaction-fees) for measured fee ranges.

## 15. Reference implementation

[`reference.ts`](../projects/utils/testing/claim-tree/reference.ts) is an independent TypeScript implementation (`node:crypto` SHA-512/256, separate from the SDK's `@noble/hashes`) used by the contract oracle and SDK vector generator. Its property suite in [`reference.spec.ts`](../projects/utils/testing/claim-tree/reference.spec.ts) checks:

- `fold == naiveRoot` for N = 1..299;
- `append == naiveRoot` over 500 random sequences;
- exhaustive verification and full null sequences for every leaf pattern at N ≤ 12;
- randomized verify and arbitrary null order at N ∈ {13, 31, 63, 64, 100, 255, 256, 1000};
- 100 random mixed append/null sequences;
- stale-proof and post-null proof rejection, amount/txid/sender binding, and `2·popcount(N)` pledge hashes;
- the §14 worst-case table.

## 16. Differential testing plan

For randomized `append`/`null` interleavings, boundary `N`, and traces from §5-B and §17, contract tests assert:

```text
reference_root == onchain_root
reference_N    == onchain_N
reference_raised == onchain_raised (campaign paths)
reference_paidIn/paidOut == vault box values
```

Every proof the reference rejects (stale, forged, double, wrong amount/sender/`k`) must fail on-chain with state untouched. Offline tests run full sequences; LocalNet suites run end-to-end §9 groups and §7 races against real consensus.

## 17. Adversarial security analysis

| # | Attack | Why it fails | Layer |
| --- | --- | --- | --- |
| 1 | Forged leaf | Leaves are computed on-chain in `pledge()` from the verified payment | app checks + AVM |
| 2 | Forged amount | Amount is hashed into the leaf; tampering breaks root check | SHA-512/256 |
| 3 | Forged sender | Leaf preimage binds `Txn.sender` | app checks + SHA |
| 4 | Forged TxID | TxID committed in the leaf at pledge time | SHA |
| 5 | Forged position | Path verifies against stored root at exact position `k` | SHA |
| 6 | Forged Merkle path | Sibling path must reconstruct stored root | SHA |
| 7 | Forged frontier | `fold(frontier)` must equal stored root | SHA |
| 8 | Second refund | Position holds `Z` after first refund; replay fails root check | SHA + AVM state |
| 9 | Refund of another's pledge | Leaf binds `Txn.sender` | app checks + SHA |
| 10 | Stale proof | Rejected against mutated root (§7) | AVM serialization |
| 11 | Stale frontier | `fold ≠ current root` | SHA |
| 12 | Cross-campaign proof | Box is keyed by app ID; root is campaign-specific | app checks |
| 13 | Cross-campaign TxID | Tree root is campaign-specific | SHA |
| 14 | Malformed path | Path length asserted from `(N, k)` | app checks |
| 15 | Path-length manipulation | Mis-sized paths rejected structurally | app checks |
| 16 | `Z` as forged leaf | `leaf ≠ Z` asserted at append; `Z` fails verification | app checks + SHA |
| 17 | Hash collision | SHA-512/256 collision resistance | SHA |
| 18 | Second-preimage on nodes | Replacement sibling must fold to stored root | SHA |
| 19 | Integer overflow | Wrapping-free AVM uint64 + `amount ≤ paidIn − paidOut` | AVM + app checks |
| 20 | Accounting overflow | Balance guard prevents over-pay regardless of campaign bugs | app checks |
| 21 | Pooled vault insolvency | Per-campaign outflows capped by per-campaign `paidIn` | app checks |
| 22 | Malicious creator | Cannot edit `paidIn`/`paidOut` or root; `claim` pays derived balance; `delete` rejects live `raised > 0` | app checks |
| 23 | Malicious backer | Refund powers reduce to proving their own committed leaf | SHA + app checks |
| 24 | Abandoned campaign | `raised == 0` deletes via `[unregister, delete]`; `settleOpen` covers vanished creators | app checks + group shape |
| 25 | Deletion race | Atomic groups; box transitions asserted, never blind-written | AVM atomicity |
| 26 | Finalize race | Window + status assertions; absent-box reject | app checks |
| 27 | Repeated finalize | Box absent after first call | app checks |
| 28 | Malicious indexer data | Every supplied frontier/path is verified against on-chain root; bad data fails closed | SHA + app checks |
| 29 | `credit` without matching `pledge` | `credit` requires preceding `NoOp` `Campaign.pledge` | app checks |
| 29a | One payment reused across pledges/credits | Payment at `pledge − 1`, `credit` at `pledge + 1` and final in group; each payment credits at most one box | app checks + group shape |
| 30 | Inner self-call for budget | Reentrancy forbidden; `ensureBudget` uses ephemeral OpUp creates (§14) | AVM |
| 31 | `credit` under another campaign's box | Registration-gated and pledge-paired; misattribution is self-harm under that campaign's cap | app checks |
| 32 | `credit` after delete/settlement | Settled/deleted campaigns cannot emit `pledge`; `FAILED`/`CLAIMED` boxes reject `credit` | app checks + AVM |
| 33 | Campaign registered with foreign vault | `register` checks campaign's `vault` global against Registry's bound vault | app checks |
| 34 | Delisted campaign keeps taking pledges | `unregister` requires `Campaign.delete` immediately after (`NoOp` unregister, `DeleteApplication` campaign delete) | app checks + group shape |
| 35 | Raw delete leaves registration behind | `Campaign.delete` requires preceding `Registry.unregister` (`unregister` skips state changes if unregistered but still requires the paired delete) | app checks + group shape |
| 36 | `ClearState` paired-call bypass | Paired calls assert `NoOp` on-completion | app checks + AVM |
| 37 | Custom clear-state program | `register` hashes `sha256(itob(approval.length) ‖ approval ‖ clear)` | SHA + app checks |
| 38 | Inner-call pollution (`[pay, pledge, credit]` inside an app) | Top-level caller guard (`Global.callerApplicationId == 0`) rejects inner groups before a leaf appends | app checks |
| 39 | Tree-cap saturation (524,287 lifetime positions) | `settleOpen`, `delete`, and `unregister` treat `n == MAX_TREE_SIZE && raised < goal` as failed-in-fact (#229; residual risk accepted in #208) | app checks + AVM |
| 40 | Last-minute goal flip (final 24 h cancel) | `cancelPledge` rejects cancels that drop `raised >= goal` below `goal` | app checks |
| 41 | App upgrade or raw on-completion bypass | Routers reject `UpdateApplication`, raw `DeleteApplication`, `OptIn`, and `CloseOut`; no opt-in blocks `ClearState` (`CON-250`..`CON-253`) | app checks + AVM |

## 18. Six-requirement scorecard

| Requirement | Status | Proof |
| --- | --- | --- |
| A - Backer-controlled refund | ✓ | Self-service `refund`/`cancelPledge` from wallet alone; works post-delete and after creator disappearance (`settleOpen`) within the 730-day window. |
| B - Complete bounded finalization | ✓ | One 32,100 µA vault box per campaign, freed in O(1) via `notifyDelete`/`releaseClaimed` (claimed) or time-gated `finalize` (failed). |
| C - No O(N) platform operations | ✓ | Clients compute frontiers and proofs; contracts only verify. |
| D - Very high scalability | ✓ | Zero per-backer on-chain state; constant per-campaign storage; OpUp refunds scale to `N = 2¹⁹ − 1` (≤ 14 takes, §14). |
| E - Minimal creator capital | ✓ | ~0.55 ALGO locked (1-page campaign + registration deposit), fully returned on `[unregister, delete]` ([`limits.md`](limits.md)). |
| F - Zero backer action after success | ✓ | No ASA, opt-in, or local state to close or clean up. |

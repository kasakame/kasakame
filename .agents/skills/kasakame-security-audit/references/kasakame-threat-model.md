# KasaKame Threat Model

Use this reference with `kasakame-security-audit`. It describes what the protocol is supposed to enforce. Verify every claim against the source and tests; the docs and source are the source of truth, not this summary.

## Architecture and trust boundaries

| Piece | Holds | Trust boundary |
| --- | --- | --- |
| Campaign app (one per campaign) | Rules and Merkle state; no funds | Backer and creator transactions to campaign state |
| ClaimsVault (one platform-wide) | All pledged ALGO, pooled | Campaign apps to pooled funds; backers to refunds |
| Registry (one, ownerless) | Campaign/Vault hashes, sweep target, refund window | Any deployer to the admitted program hash |
| SDK | Transaction assembly and claim-tree math | User intent to signed groups |
| CLI | Signer handling and escape-hatch commands | Local keys/WalletConnect to signed groups |
| Frontend | Wallet connection and display | Wallet and network to signed group |
| Backend | Profiles, settings, sessions, uploads | Wallet signature to user data |

The campaign escrow is never funded. A pledge pays the vault app account, appends the campaign leaf, and records the vault inflow in one atomic group. The vault pays cancels, refunds, and claims.

## State machines

**Campaign:** `create` opens it. `pledge` appends leaves while open and before the deadline. `cancelPledge` nullifies a leaf while open, with the final-day goal-protection rule. After the deadline, a reached goal allows the creator to `claim`; otherwise the campaign settles Failed and each backer `refund`s. `delete` settles the vault box and removes the app after the paired Registry `unregister`. `settleOpen` is the permissionless fallback when the creator is gone or the tree is cap-saturated.

**Vault box:** Open (1), Failed (2), Claimed (3). `credit` records inflows; `payBack` covers cancels and campaign refunds; `payClaim` pays the creator; `settle`/`settleOpen` materialize the outcome; `refund` pays a backer after deletion; `notifyDelete` handles a claimed box; `releaseClaimed` recovers a claimed box permissionlessly; `finalize` sweeps residual after the window and releases the box.

**Registry:** `create` fixes the Campaign hash, Vault hash, sweep target, and refund window. `bindVault` is permissionless and one-time, and only accepts the configured vault. `register` admits a campaign whose program hash matches; `unregister` removes it and returns the deposit. `isRegistered` is the read path.

## Accounting and fees

- Per campaign, `paidIn - paidOut` is the outstanding liability. The vault balance must cover the sum across live campaigns.
- `raised` is the sum of active leaves; `n` is the leaf count. Cancels nullify leaves and reduce `raised`; refunds pay out without reviving them.
- `paidIn` is the sum of credits; `paidOut` is the sum of `payBack`, `payClaim`, and vault refunds. They are monotonic.
- A campaign box parks 32,100 µA of MBR. The Registry registration deposit is 18,900 µA and is returned by `unregister`.
- App MBRs and size/page limits are pinned in `test/utils/contract-budgets.ts` and `docs/limits.md`.
- Fee baselines: pledge 4,000 µA; campaign spends start at 4,000–5,000 µA; claims 3,000 µA; each OpUp take adds 1,000 µA. Use `pledgeExtraFee`/`spendExtraFee`, never a fixed 4,000 for every group.

## Authorization matrix

| Action | Authorized caller | Key guard |
| --- | --- | --- |
| Campaign `create` | Anyone (top-level) | Pays MBR; binds the configured vault |
| Campaign `pledge` | Backer, not creator (top-level) | Preceding payment to vault app account; followed by `Vault.credit` |
| Campaign `cancelPledge` | Backer (top-level) | Open, before deadline, final-day goal protection |
| Campaign `refund` | Backer (top-level) | After deadline, Failed, valid proof |
| Campaign `claim` | Creator (top-level) | After deadline, goal reached |
| Campaign `delete` | Creator (top-level) | Settled, failed in fact, or pristine; paired `unregister`; never live |
| Vault `credit` | Anyone (top-level) | Immediately follows `Campaign.pledge` and is final in group; Registry first-touch check |
| Vault `payBack`, `payClaim`, `settle`, `notifyDelete` | Campaign app only (inner call) | `Txn.sender` equals the campaign app account; `settle`/`notifyDelete` return early without a box |
| Vault `settleOpen` | Anyone (top-level) | Deadline/failed or cap-saturation escape |
| Vault `refund` | Backer (top-level) | Failed, inside the window, valid proof |
| Vault `releaseClaimed` | Anyone (top-level) | Claimed box only |
| Vault `finalize` | Anyone after the window (top-level) | Failed, residual only |
| Registry `bindVault` | Anyone, once (top-level) | Correct vault/hash/config |
| Registry `register` | Campaign creator (top-level) | Program hash, configured vault, deposit, final in group |
| Registry `unregister` | Campaign creator (top-level) | Not live, paired with `Campaign.delete` |

## Proof and replay model

- The leaf is `H(0x01 ‖ backer ‖ amount-be64 ‖ txid)`: the backer address, amount, and payment transaction ID under a one-byte domain separator.
- The stored root and `n` pin the frontier. A proof carries the sibling path, top, and lower segments; the vault verifies it against its own stored root.
- A nullified leaf cannot be refunded twice. A proof from one campaign cannot be replayed in another: the vault verifies it against that campaign's box root.
- The pledge payment TxID anchors the leaf. One payment must not back two credits or two leaves.
- `sender` binding prevents a third party from redirecting a proof. Verify the exact field order and endianness in `docs/claim-tree-protocol.md`.

## Known design decisions

These are intentional; verify they hold instead of reporting them alone:

- `settleOpen`, `releaseClaimed`, and the residual `finalize` are permissionless.
- The Registry is ownerless. It admits campaigns by program hash and cannot be upgraded or deleted.
- Exact group size is not enforced. Composability is intentional; relative indices and one-payment-per-credit are the controls.
- The vault is pooled; the campaign app holds no funds. Pledges pay the vault app account.
- The refund window is fixed at 730 days; the sweep target is fixed at Registry creation.
- Campaign accepts `DeleteApplication` only through its `delete` method; Vault and Registry reject Delete. All three reject Update, OptIn, and CloseOut, and keep no local state for ClearState to expose.
- `delete` requires the paired Registry `unregister`; the cap-saturation path has an early `settleOpen` escape.
- Payment TxIDs and nullified leaves provide replay protection; there is no lease-based scheme.
- `settleOpen` before the deadline is limited to cap saturation; it is not a general early exit.
- Successful-campaign creator inactivity leaves funds locked until the creator claims; no timeout refund or platform sweep exists.

## Algorand pattern applicability

| # | Pattern | Applies | Where to look |
| --- | --- | --- | --- |
| 1 | Rekeying | Yes | Pledge and register payments, inner payouts; no user-controlled rekey |
| 2 | Unchecked fee | Partial | No smart signatures; app calls use fee pooling and `ensureBudget` |
| 3 | `CloseRemainderTo` | Yes | Pledge and register payments must reject close |
| 4 | `AssetCloseTo` | No | ALGO-only protocol; confirm no ASA path |
| 5 | Group size | Yes | Relative indices and one payment per credit; exact size is not enforced |
| 6 | Time-based replay | Yes | Payment TxID, nullified leaf, deadline; no lease |
| 7 | Access control | Yes | Update/delete/clear, creator checks, top-level vs inner vault calls |
| 8 | Asset ID | No | ALGO-only; confirm no ASA path |
| 9 | Asset opt-in DoS | No | ALGO-only; confirm no ASA path |
| 10 | Inner transaction fee | Yes | `ensureBudget` takes, fee pooling, no self inner calls |
| 11 | ClearState | Yes | Apps keep no local state, so clearing it cannot skip approval checks |

## Adversarial scenarios and existing tests

Read the test before trusting it; a passing test is evidence, not proof of absence.

| Scenario | Existing coverage |
| --- | --- |
| Rekey or close on pledge/register | `CON-122`, `CON-127` |
| Double spend, stale proof, forged proof | `CON-125` |
| Cross-campaign or sender-bound replay | `CON-125` |
| Final-day goal protection | `CON-130`–`CON-132` |
| `settleOpen` guards and interplay | `CON-042`, `CON-043`, `CON-120` |
| `releaseClaimed` and delete | `CON-044`, `CON-121` |
| Update/delete/clear-state guards | `CON-250`–`CON-253` |
| Registry admission | `CON-118`, `CON-126`, `CON-127` |
| Vault refund guards | `CON-119` |
| Inner-only vault methods | `CON-115` |
| Credit/group shape | `CON-114`, `CON-123` |
| Cap saturation | `CON-240`, `CON-241` |
| Size and MBR | `CON-300`–`CON-302` |
| SDK rejection paths | `SDK-100`–`SDK-102` |

## Source of truth

- `docs/architecture.md` — components, deployments, and flows.
- `docs/campaign.md` — contract state machines and method reference.
- `docs/claim-tree-protocol.md` — leaf, root, proof, and replay rules.
- `docs/limits.md` — program size, pages, MBR, and fees.
- `docs/sdk.md` — send path and grouping.
- `docs/testing.md` — lanes, IDs, and invariants exercised.
- `projects/contracts/smart_contracts/*/contract.algo.ts` — implementation.

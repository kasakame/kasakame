# Limits, sizes, storage, and fees

Canonical reference for Algorand/AVM limits, contract input bounds, compiled footprints, MBR, and transaction fees. Constants live in [`projects/constants/src/index.ts`](../projects/constants/src/index.ts). Footprint values reflect `npm run build` bytecode (`.arc56.json`) as of 2026-12-17; update this page in the same PR whenever a contract change alters size, storage, group shape, or fees.

## Hard AVM / Algorand limits

| Limit | Value | Notes |
| --- | --- | --- |
| Approval + clear program size | 2,048 B combined base | `MaxAppTotalProgramLen`; each extra page adds 2,048 B |
| Extra program pages | 3 without fee surcharge | `MaxExtraAppProgramPages`; AVM 13/v42 allows up to 7 with a fee surcharge (`MaxAbsoluteExtraProgramPages`) |
| Extra page MBR | 100,000 µA per page | Charged to app creator |
| Opcode budget | 700 per app call | `MaxAppProgramCost`; pooled across a group; inner app calls add 700 each |
| App args | 16 max, 2,048 B total | `MaxAppArgs`, `MaxAppTotalArgLen`; up to 16,384 B with fee surcharge |
| Global state | 64 entries | Key ≤ 64 B; byte value ≤ 128 B; key + value ≤ 128 B |
| Local state | 16 entries | Unused by KasaKame contracts |
| Box | Name ≤ 64 B, value ≤ 32,768 B | MBR `2,500 + 400 × (name + value)` µA; 8 box refs per call |
| Box IO | 2,048 B per box reference | `BytesPerBoxReference` |
| Foreign references | 8 total per app call | Accounts + assets + apps + boxes (`MaxAppTotalTxnReferences`) |
| Access list | 16 entries | `MaxAppAccess` (`txn.Access`); unused by these contracts |
| Inner transactions | 16 per app call, 256 per group | `MaxInnerTransactions`; worst-case campaign refund uses 16 |
| Group size | 16 top-level txns | `MaxTxGroupSize` |
| Stack | 1,000 entries; byte array ≤ 4,096 B | `MaxStackDepth`, `MaxStackSize` |
| Logs | 32 calls, 1,024 B each | Unused by these contracts |
| Minimum fee | 1,000 µA per txn | `MinTxnFee` |
| Larger-transaction fee | +1,000 µA per 1,000 B | Inner txn fees are paid from the group fee pool |
| Account base MBR | 100,000 µA | Required on app accounts with boxes; campaign app account holds 0 |
| App creation MBR | `100,000 + 25,000 × entries + 25,000 × bytes + 3,500 × uints + 100,000 × extraPages` | Charged to creator (`28,500 µA` per uint slot, `50,000 µA` per byte-slice slot) |
| App opt-in MBR | `100,000 + 25,000 × entries + 25,000 × bytes + 3,500 × uints` | Unused (no opt-in) |
| Box MBR | `2,500 + 400 × (name + value)` | Charged to owning app account |

Sources: [protocol parameters](https://dev.algorand.co/concepts/protocol/protocol-parameters/), [smart-contract costs and constraints](https://dev.algorand.co/concepts/smart-contracts/costs-constraints/), [ledger parameters](https://specs.algorand.co/ledger/ledger-parameters), [fees](https://dev.algorand.co/concepts/transactions/fees/), and [AVM reference](https://dev.algorand.co/concepts/smart-contracts/avm/).

Stay within the 3-extra-page no-surcharge limit (8,192 B total) unless target consensus supports the 7-page surcharge path and the extra cost is accepted.

## Product input bounds

Enforced at contract method boundaries (decided in [#207](https://github.com/kasakame/kasakame/issues/207), implemented in [#235](https://github.com/kasakame/kasakame/issues/235)). Consumers validate before calling the SDK; the SDK forwards caller values unchanged so the contract remains the source of truth.

| Input | Bound | Enforced by | Rationale |
| --- | --- | --- | --- |
| Title | 1 to 123 B | `Campaign.create` | AVM 128 B global-entry cap minus 5 B key (`title`) |
| Metadata URI | 0 to 117 B | `Campaign.create` | AVM 128 B global-entry cap minus 11 B key (`metadataUri`) |
| Goal | 100,000 µA (0.1 ALGO) to 10¹⁶ µA (total supply) | `Campaign.create` | UX floor at min pledge; ceiling at total ALGO supply |
| Hard cap (`hardCap`) | `0` (uncapped) or `goal` to 10¹⁶ µA (total supply) | `Campaign.create`, `Campaign.pledge` | Optional overfunding ceiling; strict reject when `raised + amount > hardCap` |
| Start time (`startsAt`) | `0` (immediate) or future up to 90 days out | `Campaign.create` | Optional scheduled launch; caps pre-launch lifetime |
| Deadline | 1 day to 180 days after effective start | `Campaign.create` | 1-day review window (blocks flash settle/delete); 180-day cap from start bounds vault-box lifetime with the 730-day refund window |
| Pledge | 100,000 µA to 10¹⁶ µA | `Campaign.pledge` | ~3× box MBR and 100× min fee; blocks 1 µA dust while keeping micro-pledges refundable |
| Pledge TxID (`txid`) | Fixed 32 bytes | ABI `byte[32]` on `Campaign.cancelPledge`, `Campaign.refund`, `ClaimsVault.refund` | Pledge payment TxID committed in the leaf; malformed lengths reject at the ABI boundary |
| `raised` / `paidIn` | Explicit uint64 overflow guard | `Campaign.pledge`, `Vault.credit` | Safety bound with no lower cumulative cap (cheaper to grief than uint64 overflow; #208) |
| Refund window | 30 days to 10 years | `Vault.create`, `Registry.create` | Prevents 1-second windows and `settledAt + refundWindow` overflow |
| Registration deposit | Exactly 18,900 µA | `Registry.register` | Covers Registry registration box MBR |
| Campaign status | `0`, `1`, or `2` | `Registry.unregister`, `Vault.settleOpen` | Rejects malformed foreign state |
| Vault `n` | At most 524,287 | `Vault.settle`, `Vault.settleOpen` | Matches `MAX_TREE_SIZE` (`2¹⁹ − 1`) |

## Current compiled footprint

Measured from `smart_contracts/artifacts/*/*.arc56.json` (`byteCode.approval` + `byteCode.clear`) and pinned by `npm run test:size` in `test/utils/contract-budgets.ts`:

| Contract | Approval | Clear | Total | Extra pages | Page capacity | Headroom to next page |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Campaign | 2,016 B | 4 B | 2,020 B | 0 (1 page) | 2,048 B | 28 B |
| ClaimsVault | 2,024 B | 4 B | 2,028 B | 0 (1 page) | 2,048 B | 20 B |
| Registry | 961 B | 4 B | 965 B | 0 (1 page) | 2,048 B | 1,083 B |

All three programs fit within the base 2,048 B page; `Campaign` has 28 B and `ClaimsVault` 20 B of headroom.

## Current app MBR and storage

| Contract | Global schema | Extra pages | App MBR | Who pays | Local state |
| --- | --- | ---: | ---: | --- | --- |
| Campaign | 4 byte-slices + 8 uints | 0 | **528,000 µA** | Creator | None |
| ClaimsVault | 1 byte-slice + 3 uints | 0 | **235,500 µA** | Platform/deployer | None |
| Registry | 3 byte-slices + 2 uints | 0 | **307,000 µA** | Platform/deployer | None |

- Campaign app account holds **0 ALGO** (no boxes or assets).
- Vault app account holds `100,000` base + `32,100` per live/failed campaign box (deploy funds 1 ALGO ≈ 28 boxes; `totalLiability` blocks box creation from borrowing MBR against escrowed backer pledges).
- Registry app account holds `100,000` base + `18,900` per registration box (deploy funds 1 ALGO; each creator's 18,900 µA deposit covers their box).

### Per-campaign boxes

| Item | Key | Value | MBR | Owner | Lifecycle |
| --- | --- | --- | ---: | --- | --- |
| Vault campaign box | `'c' + appId` (9 B) | `paidIn(8) ‖ paidOut(8) ‖ root(32) ‖ N(8) ‖ status(1) ‖ settledAt(8)` (65 B) | 32,100 µA | Vault app account (platform-funded) | Opened by first `credit`; freed by `notifyDelete`, `releaseClaimed`, `settle` / `settleOpen` (when `paidIn == paidOut`), or `finalize` |
| Registry box | `'r' + appId` (9 B) | Creator address (32 B) | 18,900 µA | Registry app account (creator deposit) | Opened by `register`; freed by `unregister` |

## Supported tree size

`Campaign.pledge` caps `N` at **524,287** (`2¹⁹ − 1`, counting all appended positions including cancelled leaves). At that size, leaf 0 has `r = c = 18` (36 path elements), requiring 14 OpUp takes: `14 + payBack + payment = 16` inner transactions (`MaxInnerTransactions`). Oversized malformed paths clamp the budget request to the same 36-element maximum before failing the path-length check, so they stay within the 16-inner-transaction limit. The SDK's zero-headroom fee bound funds **15** takes so a group never underfunds while the contract requests at most 14. The `07-tree-boundaries` N=1,023 rung (`CON-221`, `h = 18`, 7 takes) guards prelude headroom before the cap breaks; `heavy-tests` (`99-cap-failed` and `99-cap-claimed`) exercise the full `2¹⁹ − 1` tree on LocalNet.

**Cap saturation:** once `n == MAX_TREE_SIZE && raised < goal`, the campaign can never succeed. `Vault.settleOpen`, `Campaign.delete`, and `Registry.unregister` treat it as failed-in-fact so the creator recovers MBR and backers refund immediately (#229 harm-reduction escape; #208 accepts the underlying fill cost).

### AVM shapes the contracts depend on

| Shape | Maximum | Where |
| --- | ---: | --- |
| Frontier peaks | 19 peaks / 608 B | `Campaign.pledge` app arg at `2¹⁹ − 1` |
| Proof path | 36 elements / 1,152 B | `cancelPledge`/`refund` at `r = c = 18` |
| App args per call | 2,048 B total | Largest contract arg is 1,154 B (1,152 B path + 2 B ABI length) |
| Inner transactions | 16 per app call | Worst-case campaign refund: 14 OpUp takes + `payBack` + payment |
| Opcode budget | 700 per app call | Expanded in 700-op OpUp blocks |

## Current creator cost (create a campaign)

Flow: `[create app call]` then `[deposit payment, register app call]`.

| Item | Amount | Capital or fee |
| --- | ---: | --- |
| Campaign app MBR | 528,000 µA | Locked on creator account; returned on `delete` |
| Registration deposit | 18,900 µA | Paid to Registry; returned on `unregister` |
| Create + deposit + register fees | 3,000 µA | Spent (3 × 1,000 µA) |
| **Total capital locked** | **546,900 µA (~0.55 ALGO)** | Recoverable via `[unregister, delete]` |

Create followed by immediate delete spends ~8,000 µA total (`3,000` create + `5,000` cleanup) and returns the full 546,900 µA. Create never funds the campaign app or pays the vault box MBR.

## Current transaction fees

Each `ensureBudget` OpUp take adds one inner app call (1,000 µA at LocalNet `minFee`, +700 ops, ~25 ops loop overhead), and the SDK sizes pledge takes on the conservative net 670. The SDK reads `SuggestedParams.minFee` at build time and mirrors the contract's fee formulas (`240 × popcount(N) + 400` for pledge; `250 × h + 700` for spends from the valid path shape `h ≤ 36` — see [`claim-tree-protocol.md`](claim-tree-protocol.md) §14).

| Action | Transactions | SDK total (at 1,000 µA `minFee`) | Notes |
| --- | --- | ---: | --- |
| Create + register | create + deposit + register | 3,000 µA | Measured 3,000 µA; no SDK headroom |
| Pledge | pay + `pledge` + `credit` + 0..6 OpUp takes | 4,000–10,000 µA | 4,000 base (includes first-touch Registry check); +1,000 per take |
| Cancel / refund (campaign) | campaign + `payBack` + payment + 0..14 actual takes (15 funded) | 5,000–18,000 µA | 5,000 at N=4; 8,000 at N=100; +1,000 per funded take |
| Refund (vault) | vault + payment + 0..14 actual takes (15 funded) | 4,000–17,000 µA | One payout inner; +1,000 per funded take |
| Claim | campaign + `payClaim` + payment | 3,000 µA | Fixed |
| Abort | campaign + `settle` | 2,000 µA | Fixed (creator only, before deadline) |
| `[unregister, delete]` | unregister + deposit return + delete + settle/notify + escrow close | 5,000 µA | Fixed (`Registry.unregister` alone: 2,000 µA) |
| `settleOpen` | vault only | 1,000 µA | Permissionless; SDK and CLI |
| `finalize` | vault + inner payment (if residual) | 1,000–2,000 µA | 1,000 µA without residual; SDK and CLI |
| `releaseClaimed` | vault only | 1,000 µA | Permissionless; SDK and CLI |

## Current platform cost (deploy)

| Item | Amount | Notes |
| --- | ---: | --- |
| Registry app MBR | 307,000 µA | Locked on deployer account |
| Registry app-account funding | 1,000,000 µA | Base + registration headroom |
| Vault app MBR | 235,500 µA | Locked on deployer account |
| Vault app-account funding | 1,000,000 µA | Base + ~28 campaign boxes; monitor and top up as active campaigns grow |
| Deploy fees | ~5,000 µA | Registry create/fund + vault create/fund/bind |

## Sweep target

`Vault.finalize` sweeps failed-campaign residuals to `sweepTarget`, fixed at `Vault.create`. `Vault.create` rejects a zero address, its own address, and the Registry's address; `Registry.create` rejects its own address. Sending residual to the ownerless Registry would strand funds permanently because the Registry only returns registration deposits via `unregister`.

## Check a contract change

Before merging any `.algo.ts` change, run `npm run build`, `npm run test:size`, `npm run test:measure`, and `npm run test:integration` in `projects/contracts` (and let `heavy-tests` confirm cap scale). Compare before and after:

1. **Footprint and pins:** approval/clear bytes, extra pages (stay within 3 extra pages), app MBR, box MBR, and program hashes (`test/utils/contract-budgets.ts` + this page updated together).
2. **Creator capital:** call out any change to locked capital (currently ~0.55 ALGO; +100,000 µA per extra page, +50,000 µA per byte-slice slot, +28,500 µA per uint slot) in the PR and keep frontend disclosures aligned ([`frontend.md`](frontend.md)). Always distinguish refundable locked capital from spent fees.
3. **Fees and opcodes:** verify group fees, OpUp takes, `appBudgetConsumed` (`test/utils/contract-opcodes.json` via `test:measure:update`), 8-reference and 16-inner-txn ceilings, and `2¹⁹ − 1` cap headroom.
4. **Deployment impact:** any Campaign or Vault program change changes the Registry program hash (`sha256(itob(approval.length) ‖ approval ‖ clear)`), requiring a new Registry + Vault bundle and SDK release ([`architecture.md#registry-binding-and-upgrades`](architecture.md#registry-binding-and-upgrades)).

Hard failures: ABI/layout break, page limit crossed, or opcode guard exhausted. MBR, fee, or hash deltas are explicit tradeoffs — record the measured delta and update the pins and release plan in the same change.

## See also

- [`campaign.md`](campaign.md) — Campaign state, methods, and design decisions
- [`claim-tree-protocol.md`](claim-tree-protocol.md) — tree math, opcode budget, and resource analysis
- [`architecture.md`](architecture.md) — pieces, deployments, and settlement flows
- [`frontend.md`](frontend.md) — user-facing fee and capital disclosures

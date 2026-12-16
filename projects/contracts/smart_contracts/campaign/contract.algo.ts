import type { Account, Application, bytes, uint64 } from '@algorandfoundation/algorand-typescript'
import {
  Bytes,
  Contract,
  Global,
  GlobalState,
  OnCompleteAction,
  OpUpFeeSource,
  TransactionType,
  Txn,
  Uint64,
  abimethod,
  assert,
  ensureBudget,
  gtxn,
  itxn,
  op,
  urange,
} from '@algorandfoundation/algorand-typescript'
import {
  CAMPAIGN_STATUS_CLAIMED,
  CAMPAIGN_STATUS_FAILED,
  CAMPAIGN_STATUS_OPEN,
  FINAL_DAY_SECONDS,
  LEAF_DOMAIN_HEX,
  MAX_CAMPAIGN_DURATION_SECONDS,
  MAX_CAMPAIGN_LEAD_SECONDS,
  MAX_GOAL_MICRO_ALGOS,
  MAX_METADATA_URI_BYTES,
  MAX_PATH_ELEMENTS,
  MAX_PLEDGE_MICRO_ALGOS,
  MAX_TITLE_BYTES,
  MAX_TREE_SIZE,
  MAX_UINT64,
  MIN_CAMPAIGN_DURATION_SECONDS,
  MIN_GOAL_MICRO_ALGOS,
  MIN_PLEDGE_MICRO_ALGOS,
  PLEDGE_BASE_COST,
  PLEDGE_PEAK_COST,
  SPEND_BASE_COST,
  SPEND_ELEMENT_COST,
  ZERO_ROOT_HEX,
} from '@kasakame/constants/source'

/**
 * Campaign - a non-custodial crowdfunding campaign with a frontier-Merkle receipt tree; the escrow holds nothing and actions are top-level only (see docs/claim-tree-protocol.md).
 */

// Status is stored in global state as a uint64.
const STATUS_OPEN = Uint64(CAMPAIGN_STATUS_OPEN)
const STATUS_FAILED = Uint64(CAMPAIGN_STATUS_FAILED)
const STATUS_CLAIMED = Uint64(CAMPAIGN_STATUS_CLAIMED)

// `H(0x01)` domain prefix for leaves: no 64-byte internal-node preimage can collide with the 73-byte leaf preimage.
const LEAF_DOMAIN = Bytes.fromHex(LEAF_DOMAIN_HEX)

// Protocol sizes and fixed ABI shapes; named here so every literal has one meaning.
const HASH_BYTES = 32
const TREE_MAX_LEVELS = 64
const TREE_NODE_LOG2 = 5
const TREE_FOLD_GAP = 2
const UINT16_BYTES = 2
const UINT64_BYTES = 8
const REGISTRY_UNREGISTER_ARG_COUNT = 2
const VAULT_CREDIT_ARG_COUNT = 3
const VAULT_CREDIT_AMOUNT_ARG = 2

// `Z`, the consumed-leaf marker and the empty-tree root.
const ZERO_ROOT = Bytes.fromHex(ZERO_ROOT_HEX)

// ARC-4 selectors for the ClaimsVault inner calls this contract makes, computed from the emitted ARC-56 (see claimsvault/contract.algo.ts; synced by the integration tests).
const VAULT_PAY_BACK_SELECTOR = Bytes.fromHex('b0e0eedf') // payBack(uint64,address,uint64)void
const VAULT_PAY_CLAIM_SELECTOR = Bytes.fromHex('f8c4e0cb') // payClaim(uint64)void
const VAULT_SETTLE_SELECTOR = Bytes.fromHex('09200848') // settle(uint64,byte[],uint64)void
const VAULT_NOTIFY_DELETE_SELECTOR = Bytes.fromHex('87060e1d') // notifyDelete(uint64)void

// ARC-4 selector for the top-level Vault.credit(uint64,uint64)void that must immediately follow every pledge.
const VAULT_CREDIT_SELECTOR = Bytes.fromHex('8027a4bb') // credit(uint64,uint64)void

// ARC-4 selector for Registry.unregister(uint64)void; it must be the transaction immediately before delete(), so delisting and deletion are atomic.
const REGISTRY_UNREGISTER_SELECTOR = Bytes.fromHex('5df32277') // unregister(uint64)void

export class Campaign extends Contract {
  /** Address of the creator - the only account allowed to claim and delete. */
  creator = GlobalState<Account>()

  /** The ClaimsVault app - the pooled refund escrow that holds pledges and pays refunds/claims. */
  vault = GlobalState<Application>()

  /** Campaign title, e.g. "My first novel". */
  title = GlobalState<bytes>()

  /** URI pointing to off-chain campaign metadata (ARC-3-style JSON blob, e.g. on IPFS). */
  metadataUri = GlobalState<bytes>()

  /** Funding target, in microAlgos. */
  goal = GlobalState<uint64>()

  /** Deadline, as a UNIX timestamp (seconds). */
  deadline = GlobalState<uint64>()

  /** Optional start time as a UNIX timestamp (seconds); 0 opens immediately on creation. */
  startsAt = GlobalState<uint64>({ initialValue: 0 })

  /** Optional funding cap in microAlgos; 0 leaves the campaign uncapped. */
  hardCap = GlobalState<uint64>({ initialValue: 0 })

  /** Live pledge total, in microAlgos (pledges minus cancellations/refunds). */
  raised = GlobalState<uint64>({ initialValue: 0 })

  /** Current status: 0 Open, 1 Failed, 2 Claimed. */
  status = GlobalState<uint64>({ initialValue: STATUS_OPEN })

  /** The single stored tree root: fold of the frontier peaks, or Z while N == 0. */
  root = GlobalState<bytes>()

  /** N: number of positions ever appended; never decremented. */
  n = GlobalState<uint64>({ initialValue: 0 })

  /**
   * Deploy the campaign (nothing to fund: pledges go to the vault, and the creator's account sponsors the global state).
   *
   * @param vault The ClaimsVault app that holds the backers' pledges.
   * @param title Short campaign title (on-chain).
   * @param metadataUri URI of the off-chain campaign metadata (ARC-3-style JSON blob).
   * @param goal Funding target in microAlgos.
   * @param deadline UNIX timestamp (seconds) after which pledging closes.
   * @param startsAt Optional UNIX timestamp (seconds) when pledging opens; 0 opens immediately.
   * @param hardCap Optional funding cap in microAlgos; 0 leaves the campaign uncapped.
   */
  // eslint-disable-next-line max-params -- ABI create arguments are flat positional values; struct packing adds bytecode and opcode overhead.
  @abimethod({ onCreate: 'require' })
  create(vault: Application, title: bytes, metadataUri: bytes, goal: uint64, deadline: uint64, startsAt: uint64, hardCap: uint64): void {
    assert(Global.callerApplicationId === Uint64(0), 'must be called from the top level')
    assert(Txn.applicationId.id === 0, 'must be called on app creation')
    assert(vault.id !== Uint64(0), 'vault required')
    // The AVM caps a state entry at 128 bytes including the 5-byte `title` and 11-byte `metadataUri` keys.
    assert(title.length > 0, 'title must not be empty')
    assert(title.length <= MAX_TITLE_BYTES, 'title must be 123 bytes or fewer')
    assert(metadataUri.length <= MAX_METADATA_URI_BYTES, 'metadata uri must be 117 bytes or fewer')
    // A goal below the minimum pledge can only be met by overfunding; 10^16 µA is the total ALGO supply.
    assert(goal >= Uint64(MIN_GOAL_MICRO_ALGOS), 'goal below minimum')
    assert(goal <= Uint64(MAX_GOAL_MICRO_ALGOS), 'goal too large')
    if (hardCap !== Uint64(0)) {
      assert(hardCap >= goal, 'hard cap below goal')
      assert(hardCap <= Uint64(MAX_GOAL_MICRO_ALGOS), 'hard cap too large')
    }
    let effectiveStart: uint64 = Global.latestTimestamp
    if (startsAt !== Uint64(0)) {
      assert(startsAt > Global.latestTimestamp, 'start time must be in the future')
      assert(startsAt <= Global.latestTimestamp + Uint64(MAX_CAMPAIGN_LEAD_SECONDS), 'start time too far')
      effectiveStart = startsAt
    }
    // At least one day of review; at most 180 days from start so the failed-campaign box cannot be pinned indefinitely.
    assert(deadline > effectiveStart, 'deadline must be in the future')
    assert(deadline >= effectiveStart + Uint64(MIN_CAMPAIGN_DURATION_SECONDS), 'deadline must be at least one day out')
    assert(deadline <= effectiveStart + Uint64(MAX_CAMPAIGN_DURATION_SECONDS), 'deadline too far')

    this.creator.value = Txn.sender
    this.vault.value = vault
    this.title.value = title
    this.metadataUri.value = metadataUri
    this.goal.value = goal
    this.deadline.value = deadline
    this.startsAt.value = startsAt
    this.hardCap.value = hardCap
    this.raised.value = 0
    this.status.value = STATUS_OPEN
    this.root.value = ZERO_ROOT
    this.n.value = 0
  }

  /**
   * Append one pledge leaf: the in-group payment must immediately precede this call and the vault's NoOp credit must immediately follow it (see docs/claim-tree-protocol.md).
   *
   * @param payment Payment from the caller to the vault.
   * @param frontier The current frontier peaks, ascending level order.
   */
  @abimethod()
  pledge(payment: gtxn.PaymentTxn, frontier: bytes): void {
    assert(Global.callerApplicationId === Uint64(0), 'must be called from the top level')
    assert(Global.latestTimestamp >= this.startsAt.value, 'campaign has not started yet')
    assert(Global.latestTimestamp < this.deadline.value, 'pledging is closed')
    assert(this.status.value === STATUS_OPEN, 'campaign is not open')
    assert(payment.receiver === this.vault.value.address, 'payment must be made to the vault')
    assert(payment.sender === Txn.sender, 'payment must come from the caller')
    assert(payment.amount > Uint64(0), 'pledge must be greater than zero')
    assert(payment.groupIndex === Txn.groupIndex - Uint64(1), 'payment must immediately precede pledge')
    assert(payment.closeRemainderTo === Global.zeroAddress, 'payment must not close')
    assert(payment.rekeyTo === Global.zeroAddress, 'payment must not rekey')
    assert(Txn.sender !== this.creator.value, 'creator cannot pledge to their own campaign')
    // ~3x the vault box MBR and 100x the minimum fee; a pledge cannot exceed the total ALGO supply either.
    assert(payment.amount >= Uint64(MIN_PLEDGE_MICRO_ALGOS), 'pledge below minimum')
    assert(payment.amount <= Uint64(MAX_PLEDGE_MICRO_ALGOS), 'pledge too large')
    assert(this.raised.value <= Uint64(MAX_UINT64) - payment.amount, 'raised overflow')
    assert(this.hardCap.value === Uint64(0) || this.raised.value + payment.amount <= this.hardCap.value, 'pledge exceeds hard cap')

    const n = this.n.value
    // 2^19 - 1: the largest tree whose worst-case refund path fits the inner-transaction limit.
    assert(n < Uint64(MAX_TREE_SIZE), 'campaign reached maximum size')
    const p = this.popcount(n)
    assert(frontier.length === p * Uint64(HASH_BYTES), 'bad frontier length')
    // 240 per peak covers the hash plus the fold-loop overhead; 400 covers the rest and the vault credit sharing the group budget.
    ensureBudget(p * Uint64(PLEDGE_PEAK_COST) + Uint64(PLEDGE_BASE_COST), OpUpFeeSource.GroupCredit)

    const leaf = op.sha512_256(LEAF_DOMAIN.concat(Txn.sender.bytes).concat(op.itob(payment.amount)).concat(payment.txnId))
    /* v8 ignore next - a SHA-512/256 preimage of zero is infeasible; defensive null-marker check. */
    assert(leaf !== ZERO_ROOT, 'leaf must not be zero')

    let newRoot: bytes = leaf
    if (n > Uint64(0)) {
      assert(this.foldPeaks(frontier) === this.root.value, 'stale or forged frontier')
      const t = this.trailingOnes(n)
      let g: bytes = leaf
      for (const i of urange(t)) {
        g = this.hashPair(frontier.slice(i * Uint64(HASH_BYTES), (i + Uint64(1)) * Uint64(HASH_BYTES)), g)
      }
      newRoot = this.foldPeaks(g.concat(frontier.slice(t * Uint64(HASH_BYTES))))
    }

    // The vault credit must be the very next transaction: a leaf cannot exist without the vault recording the same payment.
    const creditIndex: uint64 = Txn.groupIndex + Uint64(1)
    assert(creditIndex < Global.groupSize, 'credit must follow pledge')
    assert(gtxn.Transaction(creditIndex).type === TransactionType.ApplicationCall, 'credit must follow pledge')
    const creditCall = gtxn.ApplicationCallTxn(creditIndex)
    assert(creditCall.appId === this.vault.value, 'credit must call the vault')
    assert(creditCall.sender === Txn.sender, 'credit must come from the pledger')
    assert(creditCall.onCompletion === OnCompleteAction.NoOp, 'credit must be a NoOp call')
    assert(creditCall.numAppArgs === Uint64(VAULT_CREDIT_ARG_COUNT), 'credit args mismatch')
    assert(creditCall.appArgs(Uint64(0)) === VAULT_CREDIT_SELECTOR, 'credit selector mismatch')
    assert(creditCall.appArgs(Uint64(1)) === op.itob(Global.currentApplicationId.id), 'credit app mismatch')
    assert(creditCall.appArgs(Uint64(VAULT_CREDIT_AMOUNT_ARG)) === op.itob(payment.amount), 'credit amount mismatch')

    this.root.value = newRoot
    this.n.value = n + Uint64(1)
    this.raised.value = this.raised.value + payment.amount
  }

  /**
   * Withdraw a pledge before the deadline: the proof nulls the leaf and the vault pays the caller back, so a position pays at most once.
   *
   * @param k Leaf position to null.
   * @param amount Pledged amount committed by the leaf.
   * @param txid The pledge payment's transaction ID, committed in the leaf at pledge time.
   * @param path The auth path as one blob: siblings (32·r) ‖ top (32·e) ‖ lower (32·c).
   */
  @abimethod()
  cancelPledge(k: uint64, amount: uint64, txid: bytes, path: bytes): void {
    assert(Global.callerApplicationId === Uint64(0), 'must be called from the top level')
    assert(Global.latestTimestamp < this.deadline.value, 'pledging is closed')
    assert(this.status.value === STATUS_OPEN, 'campaign is not open')

    // Kickstarter-style goal protection: in the final day, a cancel cannot drop a campaign at or above its goal below the goal.
    if (this.raised.value >= this.goal.value) {
      assert(
        Global.latestTimestamp + Uint64(FINAL_DAY_SECONDS) < this.deadline.value || amount <= this.raised.value - this.goal.value,
        'cancel would drop below goal in the final day',
      )
    }

    this.spendLeaf(k, amount, txid, path)
  }

  /**
   * Return a pledge after a failed campaign (same proof mechanics as `cancelPledge`); works after deletion via the vault's `refund`.
   *
   * @param k Leaf position to null.
   * @param amount Pledged amount committed by the leaf.
   * @param txid The pledge payment's transaction ID, committed in the leaf at pledge time.
   * @param path The auth path as one blob: siblings (32·r) ‖ top (32·e) ‖ lower (32·c).
   */
  @abimethod()
  refund(k: uint64, amount: uint64, txid: bytes, path: bytes): void {
    assert(Global.callerApplicationId === Uint64(0), 'must be called from the top level')
    assert(Global.latestTimestamp >= this.deadline.value, 'deadline has not passed')
    assert(this.raised.value < this.goal.value, 'goal was reached, no refunds')

    if (this.status.value === STATUS_OPEN) {
      this.status.value = STATUS_FAILED
    }
    assert(this.status.value === STATUS_FAILED, 'campaign is not refundable')

    this.spendLeaf(k, amount, txid, path)
  }

  /**
   * Release the funds to the creator (creator only, after the deadline, goal reached); the vault derives the payout as `paidIn − paidOut`.
   */
  @abimethod()
  claim(): void {
    assert(Global.callerApplicationId === Uint64(0), 'must be called from the top level')
    assert(Txn.sender === this.creator.value, 'only the creator can claim')
    assert(Global.latestTimestamp >= this.deadline.value, 'deadline has not passed')
    assert(this.raised.value >= this.goal.value, 'goal not reached')
    assert(this.status.value === STATUS_OPEN, 'campaign is not open')

    this.status.value = STATUS_CLAIMED

    itxn
      .applicationCall({
        appId: this.vault.value,
        appArgs: [VAULT_PAY_CLAIM_SELECTOR, op.itob(Global.currentApplicationId.id)],
        fee: Uint64(0),
      })
      .submit()
  }

  /**
   * Cancel an open campaign before its deadline (creator only): marks it Failed and settles the vault box so backers can refund immediately via the vault.
   */
  @abimethod()
  abort(): void {
    assert(Global.callerApplicationId === Uint64(0), 'must be called from the top level')
    assert(Txn.sender === this.creator.value, 'only the creator can abort')
    assert(this.status.value === STATUS_OPEN, 'campaign is not open')
    assert(Global.latestTimestamp < this.deadline.value, 'deadline has passed')

    this.status.value = STATUS_FAILED
    this.settleVault()
  }

  /**
   * Delete the campaign and close its account to the creator: O(1) on every path, and the vault keeps paying refunds after deletion (see docs/claim-tree-protocol.md).
   */
  @abimethod({ allowActions: 'DeleteApplication' })
  delete(): void {
    assert(Global.callerApplicationId === Uint64(0), 'must be called from the top level')
    assert(Txn.sender === this.creator.value, 'only the creator can delete')

    // If this is a real deployment, the previous transaction must be the Registry's unregister for this campaign, so a raw delete cannot leave it behind.
    const vaultRegistry = op.AppGlobal.getExUint64(this.vault.value, Bytes('registry'))
    if (vaultRegistry[1]) {
      assert(Txn.groupIndex > Uint64(0), 'unregister must precede delete')
      const unregisterIndex: uint64 = Txn.groupIndex - Uint64(1)
      assert(gtxn.Transaction(unregisterIndex).type === TransactionType.ApplicationCall, 'unregister must precede delete')
      const unregisterCall = gtxn.ApplicationCallTxn(unregisterIndex)
      assert(unregisterCall.appId.id === vaultRegistry[0], 'unregister must call the Registry')
      assert(unregisterCall.sender === Txn.sender, 'unregister must come from the creator')
      assert(unregisterCall.onCompletion === OnCompleteAction.NoOp, 'unregister must be a NoOp call')
      assert(unregisterCall.numAppArgs === Uint64(REGISTRY_UNREGISTER_ARG_COUNT), 'unregister args mismatch')
      assert(unregisterCall.appArgs(Uint64(0)) === REGISTRY_UNREGISTER_SELECTOR, 'unregister selector mismatch')
      assert(unregisterCall.appArgs(Uint64(1)) === op.itob(Global.currentApplicationId.id), 'unregister app mismatch')
    }

    // A full tree that has not reached its goal can never succeed, so treat it as failed in fact and let the creator recover the app MBR early.
    const failedInFact =
      this.status.value === STATUS_OPEN &&
      (Global.latestTimestamp >= this.deadline.value || this.n.value >= Uint64(MAX_TREE_SIZE)) &&
      this.raised.value < this.goal.value
    assert(
      this.status.value !== STATUS_OPEN || this.raised.value === Uint64(0) || failedInFact,
      'cannot delete a campaign with live pledges',
    )

    // 2^19 - 1: a cap-saturated campaign that missed its goal is failed in fact.
    if (failedInFact) {
      this.status.value = STATUS_FAILED
    }

    if (this.status.value === STATUS_CLAIMED) {
      itxn
        .applicationCall({
          appId: this.vault.value,
          appArgs: [VAULT_NOTIFY_DELETE_SELECTOR, op.itob(Global.currentApplicationId.id)],
          fee: Uint64(0),
        })
        .submit()
    } else {
      // Settle before deleting so the vault box moves to FAILED with this tree's root and n; a campaign without pledges has no box and no-ops.
      this.settleVault()
    }

    itxn
      .payment({
        receiver: this.creator.value,
        amount: Uint64(0),
        closeRemainderTo: this.creator.value,
        fee: Uint64(0),
      })
      .submit()
  }

  private settleVault(): void {
    itxn
      .applicationCall({
        appId: this.vault.value,
        appArgs: [
          VAULT_SETTLE_SELECTOR,
          op.itob(Global.currentApplicationId.id),
          this.prefixedBytes(this.root.value),
          op.itob(this.n.value),
        ],
        fee: Uint64(0),
      })
      .submit()
  }

  /**
   * Verify the caller's proof against the stored root, null the leaf, decrement `raised`, and pay them back via the vault (shared by `cancelPledge` and `refund`).
   *
   * @param k Leaf position to null.
   * @param amount Pledged amount committed by the leaf.
   * @param txid The pledge payment's transaction ID, committed in the leaf at pledge time.
   * @param path The auth path as one blob: siblings (32·r) ‖ top (32·e) ‖ lower (32·c).
   */
  private spendLeaf(k: uint64, amount: uint64, txid: bytes, path: bytes): void {
    assert(amount > Uint64(0), 'amount must be greater than zero')
    assert(txid.length === Uint64(HASH_BYTES), 'bad txid length')
    const n = this.n.value
    assert(k < n, 'unknown position')

    // Reserve the whole spend before pathLen/popcount can exhaust the 700-op base budget, capped at the 36-element protocol maximum so oversized paths reach the length check.
    const elements: uint64 = op.shr(path.length, Uint64(TREE_NODE_LOG2))
    ensureBudget(
      (elements > Uint64(MAX_PATH_ELEMENTS) ? Uint64(MAX_PATH_ELEMENTS) : elements) * Uint64(SPEND_ELEMENT_COST) + Uint64(SPEND_BASE_COST),
      OpUpFeeSource.GroupCredit,
    )

    // Derive the expected path shape from (n, k) and reject a mis-sized blob.
    const r = this.pathLen(n, k)
    const c = this.popcount(n - op.shl(op.shr(n, r), r))
    const hasTop = op.shr(n, r + Uint64(1)) > Uint64(0)
    let h: uint64 = r + c
    if (hasTop) {
      h = h + Uint64(1)
    }
    assert(path.length === h * Uint64(HASH_BYTES), 'bad path length')

    const leaf = op.sha512_256(LEAF_DOMAIN.concat(Txn.sender.bytes).concat(op.itob(amount)).concat(txid))
    /* v8 ignore next - a SHA-512/256 preimage of zero is infeasible; defensive null-marker check. */
    assert(leaf !== ZERO_ROOT, 'leaf must not be zero')
    assert(this.combineBlob(leaf, k, path, r, hasTop) === this.root.value, 'proof does not match root')

    this.root.value = this.combineBlob(ZERO_ROOT, k, path, r, hasTop)
    this.raised.value = this.raised.value - amount

    itxn
      .applicationCall({
        appId: this.vault.value,
        appArgs: [VAULT_PAY_BACK_SELECTOR, op.itob(Global.currentApplicationId.id), Txn.sender.bytes, op.itob(amount)],
        fee: Uint64(0),
      })
      .submit()
  }

  /**
   * ARC-4-encode a dynamic `byte[]` for raw inner app args: uint16 big-endian length prefix plus the bytes.
   *
   * @param value The bytes to encode.
   * @returns The length-prefixed encoding.
   */
  private prefixedBytes(value: bytes): bytes {
    return op
      .itob(value.length)
      .slice(UINT64_BYTES - UINT16_BYTES, UINT64_BYTES)
      .concat(value)
  }

  /**
   * Hash two child nodes into their parent (SHA-512/256 - the AVM `sha512_256` opcode, *not* `sha256`).
   *
   * @param left Left child.
   * @param right Right child.
   * @returns The parent node.
   */
  private hashPair(left: bytes, right: bytes): bytes {
    return op.sha512_256(left.concat(right))
  }

  /**
   * Test the lowest bit with `op.shr`/`op.shl`: PuyaTs arithmetic covers `+ - *` and comparisons, while bitwise operators fall back to JS `number` semantics.
   *
   * @param n The value to test.
   * @returns True when `n` is odd.
   */
  private isOdd(n: uint64): boolean {
    return n !== op.shl(op.shr(n, Uint64(1)), Uint64(1))
  }

  /**
   * Count the set bits of N (= the frontier peak count). Exits at the highest set bit, so the cost is O(log N).
   *
   * @param n The value to count.
   * @returns The popcount.
   */
  private popcount(n: uint64): uint64 {
    let count: uint64 = Uint64(0)
    for (const i of urange(Uint64(TREE_MAX_LEVELS))) {
      const rest: uint64 = op.shr(n, i)
      if (rest === Uint64(0)) {
        return count
      }
      if (this.isOdd(rest)) {
        count = count + Uint64(1)
      }
    }
    /* v8 ignore next - reachable only for N = 2^64 − 1 (no early exit in 64 iterations); defensive cap. */
    return count
  }

  /**
   * Count the trailing ones of N (= the merge cascade length).
   *
   * @param n The value to count.
   * @returns The trailing-ones count.
   */
  private trailingOnes(n: uint64): uint64 {
    let t: uint64 = Uint64(0)
    for (const i of urange(Uint64(TREE_MAX_LEVELS))) {
      if (this.isOdd(op.shr(n, i))) {
        t = t + Uint64(1)
      } else {
        return t
      }
    }
    /* v8 ignore next - reachable only for N = 2^64 − 1 (all bits set); defensive cap. */
    return t
  }

  /**
   * Within-peak path length for position k at size N - the first level whose sibling block extends past N (cost O(r), not O(64)).
   *
   * @param n Tree size (positions ever appended).
   * @param k Leaf position.
   * @returns The within-peak path length r.
   */
  private pathLen(n: uint64, k: uint64): uint64 {
    let r: uint64 = Uint64(0)
    for (const l of urange(Uint64(TREE_MAX_LEVELS))) {
      const i = op.shr(k, l)
      let sib: uint64 = i + Uint64(1)
      if (this.isOdd(i)) {
        sib = i - Uint64(1)
      }
      if (op.shl(sib + Uint64(1), l) <= n) {
        r = r + Uint64(1)
      } else {
        return r
      }
    }
    /* v8 ignore next - reachable only for trees of depth 64 (no missing level); defensive cap. */
    return r
  }

  /**
   * Fold ascending peaks into the single stored root: acc = highest; acc = H(acc ‖ peak) descending.
   *
   * @param peaks Concatenated peak values, ascending level order.
   * @returns The fold root.
   */
  private foldPeaks(peaks: bytes): bytes {
    const count = op.shr(peaks.length, Uint64(TREE_NODE_LOG2))
    assert(count > Uint64(0), 'no peaks')
    assert(peaks.length === op.shl(count, Uint64(TREE_NODE_LOG2)), 'bad peaks length')
    let acc: bytes = peaks.slice((count - Uint64(1)) * Uint64(HASH_BYTES), count * Uint64(HASH_BYTES))
    for (const j of urange(count - Uint64(1))) {
      const idx: uint64 = count - Uint64(TREE_FOLD_GAP) - j
      acc = this.hashPair(acc, peaks.slice(idx * Uint64(HASH_BYTES), (idx + Uint64(1)) * Uint64(HASH_BYTES)))
    }
    return acc
  }

  /**
   * Recombine a leaf value along its path into the root: within-peak siblings by direction bit, then H(top ‖ acc), then lower peaks descending.
   *
   * @param start The leaf value (genuine leaf to verify, Z to null).
   * @param k Leaf position.
   * @param siblings Within-peak sibling hashes, ascending level.
   * @param top Fold of higher peaks (empty when none).
   * @param lower Lower peaks, ascending level.
   * @returns The recombined root.
   */
  private combinePath(start: bytes, k: uint64, siblings: bytes, top: bytes, lower: bytes): bytes {
    const r: uint64 = siblings.length / Uint64(HASH_BYTES)
    const c: uint64 = lower.length / Uint64(HASH_BYTES)
    const hasTop = top.length > Uint64(0)
    let acc: bytes = start
    for (const l of urange(r)) {
      const sib = siblings.slice(l * Uint64(HASH_BYTES), (l + Uint64(1)) * Uint64(HASH_BYTES))
      if (this.isOdd(op.shr(k, l))) {
        acc = this.hashPair(sib, acc)
      } else {
        acc = this.hashPair(acc, sib)
      }
    }
    if (hasTop) {
      acc = this.hashPair(top, acc)
    }
    for (const j of urange(c)) {
      const idx: uint64 = c - Uint64(1) - j
      acc = this.hashPair(acc, lower.slice(idx * Uint64(HASH_BYTES), (idx + Uint64(1)) * Uint64(HASH_BYTES)))
    }
    return acc
  }

  /**
   * Recombine along a single-blob path (`siblings ‖ top ‖ lower`), split at the derived cut points.
   *
   * @param start The leaf value (genuine leaf to verify, Z to null).
   * @param k Leaf position.
   * @param path The auth path blob.
   * @param r Within-peak path length.
   * @param hasTop Whether a higher-peak fold is present.
   * @returns The recombined root.
   */
  private combineBlob(start: bytes, k: uint64, path: bytes, r: uint64, hasTop: boolean): bytes {
    const cut1: uint64 = r * Uint64(HASH_BYTES)
    const topLen: uint64 = hasTop ? Uint64(HASH_BYTES) : Uint64(0)
    return this.combinePath(start, k, path.slice(Uint64(0), cut1), path.slice(cut1, cut1 + topLen), path.slice(cut1 + topLen))
  }
}

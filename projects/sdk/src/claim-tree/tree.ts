import { LEAF_DOMAIN_HEX } from '@kasakame/constants'
import { sha512_256 } from '@noble/hashes/sha2.js'
import { decodeAddress, hexToBytes } from 'algosdk'
import { u64be } from '../chain/bytes.js'

// Tree node, leaf preimage, and uint64 widths.
const HASH_BYTES = 32
const UINT64_BYTES = 8
const TREE_FANOUT = 2
const LEAF_DOMAIN_BYTES = 1

/** A pledge as the tree sees it: the three leaf preimage fields. */
export interface PledgeRecord {
  /** Backer address (decoded to 32 bytes for the leaf). */
  backer: string
  /** Pledged amount, in microAlgos. */
  amount: bigint
  /** Pledge payment transaction ID, hex. */
  txidHex: string
}

/** Tree working state: live leaves (or `Z` once nulled) in position order, plus the live total and frontier peaks. */
export interface TreeState {
  /** Leaf values by position (`Z` = 32 zero bytes once nulled); `n = leaves.length`. */
  leaves: Uint8Array[]
  /** Live pledge total, in microAlgos. */
  raised: bigint
  /** Ascending frontier peaks; when present it must match `leaves`, otherwise the tree rebuilds it. */
  frontier?: Uint8Array[]
}

/**
 * A fresh consumed-leaf marker (32 zero bytes). Returned new each call - never mutate the result.
 *
 * @returns 32 zero bytes.
 */
export function zeroLeaf(): Uint8Array {
  return new Uint8Array(HASH_BYTES)
}

/**
 * Hash two child nodes into their parent.
 *
 * @param left Left child.
 * @param right Right child.
 * @returns The parent node.
 */
export function hashPair(left: Uint8Array, right: Uint8Array): Uint8Array {
  const preimage = new Uint8Array(left.length + right.length)
  preimage.set(left, 0)
  preimage.set(right, left.length)
  return sha512_256(preimage)
}

/**
 * Build a pledge leaf: `H(0x01 ‖ backer ‖ amount-be64 ‖ txid)`.
 *
 * @param backer Backer address (checksum-validated by decoding).
 * @param amount Pledged amount, in microAlgos.
 * @param txidHex Pledge payment transaction ID, hex.
 * @returns The leaf value.
 */
export function leafFor(backer: string, amount: bigint, txidHex: string): Uint8Array {
  // A transaction id is a 32-byte hash; a short one would zero-pad the preimage and forge a different leaf.
  if (!/^[\da-f]{64}$/iu.test(txidHex)) throw new Error(`txid must be 64 hex characters, got ${txidHex.length.toString()}`)
  const preimage = new Uint8Array(LEAF_DOMAIN_BYTES + HASH_BYTES + UINT64_BYTES + HASH_BYTES)
  preimage[0] = Number.parseInt(LEAF_DOMAIN_HEX, 16)
  preimage.set(decodeAddress(backer).publicKey, 1)
  preimage.set(u64be(amount), LEAF_DOMAIN_BYTES + HASH_BYTES)
  preimage.set(hexToBytes(txidHex), LEAF_DOMAIN_BYTES + HASH_BYTES + UINT64_BYTES)
  return sha512_256(preimage)
}

/**
 * An empty tree.
 *
 * @returns Tree state with no positions and zero raised.
 */
export function emptyTree(): TreeState {
  return { leaves: [], raised: 0n, frontier: [] }
}

/**
 * Number of set bits in a non-negative integer.
 *
 * @param value The value.
 * @returns The set-bit count.
 */
function countSetBits(value: number): number {
  let count = 0
  for (let bits = value; bits > 0; bits &= bits - 1) count += 1
  return count
}

/**
 * The frontier peaks for a state, rebuilding when the cached peaks do not match the leaf count.
 *
 * @param state Current tree state.
 * @returns The ascending peaks.
 */
export function currentFrontier(state: TreeState): Uint8Array[] {
  const { frontier } = state
  if (frontier?.length === countSetBits(state.leaves.length)) return frontier
  return treeFrontier(state)
}

/**
 * Append one pledge leaf (frontier merge cascade), returning new state.
 *
 * @param state Current tree state (not mutated).
 * @param pledge The pledge record.
 * @returns The new tree state.
 */
export function appendLeaf(state: TreeState, pledge: PledgeRecord): TreeState {
  const leaf = leafFor(pledge.backer, pledge.amount, pledge.txidHex)
  const peaks = currentFrontier(state)
  // Merge cascade over the trailing ones of N: the first t peaks fold into the leaf, lowest first.
  let merged = leaf
  const t = trailingOnes(BigInt(state.leaves.length))
  for (const peak of peaks.slice(0, t)) {
    merged = hashPair(peak, merged)
  }
  // Merged sits at level t, below every remaining higher peak.
  return {
    leaves: [...state.leaves, leaf],
    raised: state.raised + pledge.amount,
    frontier: [merged, ...peaks.slice(t)],
  }
}

/**
 * Trailing one-bits of n (the merge cascade length).
 *
 * @param n The value.
 * @returns The trailing-ones count.
 */
function trailingOnes(n: bigint): number {
  let t = 0
  while ((n >> BigInt(t)) & 1n) t += 1
  return t
}

/**
 * Fold ascending peaks into the single stored root (acc = highest; acc = H(acc ‖ peak) descending).
 *
 * @param peaks Ascending peak values.
 * @returns The fold root (`Z` while empty).
 */
export function foldPeaks(peaks: Uint8Array[]): Uint8Array {
  if (peaks.length === 0) return zeroLeaf()
  return peaks.reduceRight((acc, peak) => hashPair(acc, peak))
}

/**
 * The frontier peaks of the current leaves, ascending level order.
 *
 * @param state Current tree state.
 * @returns The ascending peaks.
 */
export function treeFrontier(state: TreeState): Uint8Array[] {
  return peaksWithLevels(state.leaves.length, buildNodes(state.leaves)).map((peak) => peak.value)
}

/**
 * The single stored root for the current leaves.
 *
 * @param state Current tree state.
 * @returns The fold root (`Z` while empty).
 */
export function treeRoot(state: TreeState): Uint8Array {
  return foldPeaks(currentFrontier(state))
}

/**
 * Null one position (in-place consumption marker), returning new state.
 *
 * @param state Current tree state (not mutated).
 * @param position Position to null.
 * @param amount Pledged amount committed by the leaf (decremented from raised).
 * @returns The new tree state.
 */
export function nullLeaf(state: TreeState, position: number, amount: bigint): TreeState {
  if (position < 0 || position >= state.leaves.length) throw new RangeError(`unknown position: ${position.toString()}`)
  const leaves = [...state.leaves]
  leaves[position] = zeroLeaf()
  const next = { leaves, raised: state.raised - amount }
  return { ...next, frontier: treeFrontier(next) }
}

/**
 * All full nodes: rows[l][i]; row l holds floor(n / 2^l) entries (odd leftovers dropped, never carried).
 *
 * @param leaves Leaf values in position order.
 * @returns Node rows by level.
 */
export function buildNodes(leaves: Uint8Array[]): Uint8Array[][] {
  const n = leaves.length
  const nodes: Uint8Array[][] = [leaves]
  let prev = leaves
  for (let l = 1; TREE_FANOUT ** l <= n; l++) {
    const count = Math.floor(n / TREE_FANOUT ** l)
    const level: Uint8Array[] = []
    for (let i = 0; i < count; i++) {
      // Indices provably in range (count = floor(n / 2^l) over a row of exactly that many pairs).
      const left = prev[TREE_FANOUT * i]
      const right = prev[TREE_FANOUT * i + 1]
      /* v8 ignore next - the indices are provably in range */
      if (left === undefined || right === undefined) throw new RangeError('missing pair')
      level.push(hashPair(left, right))
    }
    nodes.push(level)
    prev = level
  }
  return nodes
}

/**
 * Ascending frontier peaks for size n: `nodes[l][(n >> l) - 1]` for each set bit l, with levels attached.
 *
 * @param n Tree size.
 * @param nodes Node rows from `buildNodes`.
 * @returns Peaks with levels, ascending.
 */
export function peaksWithLevels(n: number, nodes: Uint8Array[][]): { value: Uint8Array; level: number }[] {
  const peaks: { value: Uint8Array; level: number }[] = []
  for (const [level, row] of nodes.entries()) {
    if (Math.floor(n / TREE_FANOUT ** level) % TREE_FANOUT === 0) continue
    // Index provably in range (the set bit guarantees a full block row of exactly this many entries).
    const peak = row[Math.floor(n / TREE_FANOUT ** level) - 1]
    /* v8 ignore next - the index is provably in range */
    if (peak === undefined) throw new RangeError('missing peak')
    peaks.push({ value: peak, level })
  }
  return peaks
}

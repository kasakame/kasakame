import { hash as nodeHash } from 'node:crypto'

/** A 32-byte value: public key, transaction ID, or digest. */
export type Bytes32 = Uint8Array

/** A 32-byte tree hash (node, peak, or leaf value). */
export type TreeHash = Bytes32

const HASH_BYTES = 32
const LEAF_DOMAIN = 0x01
const UINT64_BYTES = 8
const UINT64_BITS = 64n
const UINT32_BITS = 32
const TREE_FANOUT = 2
const MAX_UINT64 = (1n << UINT64_BITS) - 1n

/** An empty tree root and the consumed-leaf marker: 32 zero bytes. */
export const ZERO_HASH: TreeHash = new Uint8Array(HASH_BYTES)

/**
 * Index a value the tree shape guarantees is present.
 *
 * @param items Values to index.
 * @param index Position guaranteed by the tree invariants.
 * @returns The value.
 */
function atIndex<T>(items: readonly T[], index: number): T {
  const value = items[index]
  /* v8 ignore next - the tree invariants guarantee the index */
  if (value === undefined) throw new RangeError('missing tree index')
  return value
}

/**
 * SHA-512/256, the AVM `sha512_256` opcode, via OpenSSL and deliberately independent of the SDK's `@noble/hashes`.
 *
 * @param data Input bytes.
 * @returns The 32-byte digest.
 */
export function hash(data: Uint8Array): Bytes32 {
  return new Uint8Array(nodeHash('sha512-256', data, 'buffer'))
}

/**
 * Hash two child nodes into their parent.
 *
 * @param left Left child.
 * @param right Right child.
 * @returns The parent node.
 */
function hashPair(left: TreeHash, right: TreeHash): TreeHash {
  const preimage = new Uint8Array(left.length + right.length)
  preimage.set(left, 0)
  preimage.set(right, left.length)
  return hash(preimage)
}

/**
 * Build a pledge leaf: `H(0x01 ‖ backer ‖ amount-be64 ‖ txid)`.
 *
 * @param backer Backer public key (32 bytes).
 * @param amount Pledged amount, in microAlgos.
 * @param txid Pledge payment transaction ID (32 bytes).
 * @returns The leaf value.
 */
export function leaf(backer: Bytes32, amount: bigint, txid: Bytes32): TreeHash {
  if (backer.length !== HASH_BYTES) throw new Error('backer must be 32 bytes')
  if (txid.length !== HASH_BYTES) throw new Error('txid must be 32 bytes')
  if (amount < 0n || amount > MAX_UINT64) throw new Error('amount out of uint64 range')
  const preimage = new Uint8Array(1 + HASH_BYTES + UINT64_BYTES + HASH_BYTES)
  preimage[0] = LEAF_DOMAIN
  preimage.set(backer, 1)
  const amountBytes = Buffer.alloc(UINT64_BYTES)
  amountBytes.writeBigUInt64BE(amount)
  preimage.set(amountBytes, 1 + HASH_BYTES)
  preimage.set(txid, 1 + HASH_BYTES + UINT64_BYTES)
  return hash(preimage)
}

/** All full nodes by level: `nodes[0]` is the leaves, `nodes[level][i]` a complete subtree. */
export type NodeLevels = TreeHash[][]

/**
 * Build every full node of the canonical left-filled binary tree.
 *
 * @param leaves Leaf values in position order.
 * @returns The node levels.
 */
export function buildNodes(leaves: readonly TreeHash[]): NodeLevels {
  const nodes: NodeLevels = [leaves.slice()]
  let level = 1
  while (1 << level <= leaves.length) {
    const previous = atIndex(nodes, level - 1)
    const current: TreeHash[] = []
    for (let i = 0; i < leaves.length >> level; i += 1) {
      current.push(hashPair(atIndex(previous, TREE_FANOUT * i), atIndex(previous, TREE_FANOUT * i + 1)))
    }
    nodes.push(current)
    level += 1
  }
  return nodes
}

/**
 * Ascending levels of the frontier peaks, the set bits of `n`.
 *
 * @param n Tree size.
 * @returns The peak levels.
 */
export function peakLevels(n: number): number[] {
  const levels: number[] = []
  for (let level = 0; level < UINT32_BITS - Math.clz32(n); level += 1) {
    if (((n >> level) & 1) !== 0) levels.push(level)
  }
  return levels
}

/**
 * One frontier peak value.
 *
 * @param nodes Prebuilt node levels.
 * @param n Tree size.
 * @param level Peak level.
 * @returns The peak value.
 */
function peakAt(nodes: NodeLevels, n: number, level: number): TreeHash {
  return atIndex(atIndex(nodes, level), (n >> level) - 1)
}

/**
 * Frontier peak values, ascending level.
 *
 * @param n Tree size.
 * @param nodes Prebuilt node levels.
 * @returns The peaks.
 */
export function peaks(n: number, nodes: NodeLevels): TreeHash[] {
  return peakLevels(n).map((level) => peakAt(nodes, n, level))
}

/**
 * Fold peaks from the highest level down; `acc = H(acc ‖ peak)`.
 *
 * @param frontier Peaks, ascending level.
 * @returns The root.
 */
export function fold(frontier: readonly TreeHash[]): TreeHash {
  if (frontier.length === 0) throw new Error('cannot fold an empty frontier')
  let acc = atIndex(frontier, frontier.length - 1)
  for (let i = frontier.length - TREE_FANOUT; i >= 0; i -= 1) {
    acc = hashPair(acc, atIndex(frontier, i))
  }
  return acc
}

/**
 * Root of the canonical tree.
 *
 * @param leaves Leaf values in position order.
 * @returns The root, or `ZERO_HASH` for an empty tree.
 */
export function rootOf(leaves: readonly TreeHash[]): TreeHash {
  if (leaves.length === 0) return ZERO_HASH
  return fold(peaks(leaves.length, buildNodes(leaves)))
}

/**
 * Recursive root from the binary split, independent of `buildNodes`/`peaks`/`fold`.
 *
 * @param leaves Leaf values in position order.
 * @returns The root.
 */
export function naiveRoot(leaves: readonly TreeHash[]): TreeHash {
  const n = leaves.length
  if (n === 0) return ZERO_HASH
  if ((n & (n - 1)) === 0) {
    if (n === 1) return atIndex(leaves, 0)
    const half = n / TREE_FANOUT
    return hashPair(naiveRoot(leaves.slice(0, half)), naiveRoot(leaves.slice(half)))
  }
  const right = n & -n
  return hashPair(naiveRoot(leaves.slice(0, n - right)), naiveRoot(leaves.slice(n - right)))
}

/** Result of appending one leaf. */
export interface AppendResult {
  /** Leaves after the append. */
  leaves: TreeHash[]
  /** Root after the append. */
  root: TreeHash
  /** Hash calls the append model charges. */
  hashes: number
}

/**
 * Append one leaf with the frontier merge cascade.
 *
 * @param leaves Current leaves in position order.
 * @param newLeaf Leaf to append.
 * @returns The new leaves, root, and hash count.
 */
export function append(leaves: readonly TreeHash[], newLeaf: TreeHash): AppendResult {
  const n = leaves.length
  const nodes = buildNodes(leaves)
  const frontier = peaks(n, nodes)
  let hashes = 1
  if (n > 0) {
    hashes += frontier.length - 1
  }
  let merged = newLeaf
  let level = 0
  let index = 0
  while (((n >> level) & 1) !== 0) {
    merged = hashPair(atIndex(frontier, index), merged)
    hashes += 1
    index += 1
    level += 1
  }
  const nextFrontier = [merged, ...frontier.slice(index)]
  const root = fold(nextFrontier)
  hashes += nextFrontier.length - 1
  return { leaves: [...leaves, newLeaf], root, hashes }
}

/** Authentication data for a leaf position. */
export interface LeafPath {
  /** Sibling hashes, lowest level first. */
  siblings: TreeHash[]
  /** Fold of the higher peaks, or `null` when there are none. */
  top: TreeHash | null
  /** Lower peaks, ascending level. */
  lower: TreeHash[]
}

/**
 * Authentication path and fold markers for position `k`.
 *
 * @param k Leaf position.
 * @param leaves Leaf values in position order.
 * @returns The siblings, optional top fold, and lower peaks.
 */
export function pathOf(k: number, leaves: readonly TreeHash[]): LeafPath {
  const n = leaves.length
  if (k < 0 || k >= n) throw new Error('position out of range')
  const nodes = buildNodes(leaves)
  const siblings: TreeHash[] = []
  let level = 0
  for (;;) {
    const sibling = (k >> level) ^ 1
    if ((sibling + 1) << level > n) break
    siblings.push(atIndex(atIndex(nodes, level), sibling))
    level += 1
  }
  const r = level
  const higher = peakLevels(n)
    .filter((peakLevel) => peakLevel > r)
    .map((peakLevel) => peakAt(nodes, n, peakLevel))
  const lower = peakLevels(n)
    .filter((peakLevel) => peakLevel < r)
    .map((peakLevel) => peakAt(nodes, n, peakLevel))
  return { siblings, top: higher.length > 0 ? fold(higher) : null, lower }
}

/** A leaf path serialized as hex. */
export interface HexPath {
  /** Sibling hashes, lowest level first. */
  siblings: string[]
  /** Fold of the higher peaks, or `null` when there are none. */
  top: string | null
  /** Lower peaks, ascending level. */
  lower: string[]
}

/**
 * Serialize a leaf path as hex.
 *
 * @param path Authentication path and fold markers.
 * @returns The hex path.
 */
export function pathToHex(path: LeafPath): HexPath {
  return {
    siblings: path.siblings.map(toHex),
    top: path.top === null ? null : toHex(path.top),
    lower: path.lower.map(toHex),
  }
}

/**
 * Recompute a root from a leaf value and its path.
 *
 * @param k Leaf position.
 * @param acc Leaf value.
 * @param path Authentication path and fold markers.
 * @returns The recomputed root.
 */
function combinePath(k: number, acc: TreeHash, path: LeafPath): TreeHash {
  let current = acc
  for (let level = 0; level < path.siblings.length; level += 1) {
    const sibling = atIndex(path.siblings, level)
    current = ((k >> level) & 1) === 0 ? hashPair(current, sibling) : hashPair(sibling, current)
  }
  if (path.top !== null) current = hashPair(path.top, current)
  for (let i = path.lower.length - 1; i >= 0; i -= 1) {
    current = hashPair(current, atIndex(path.lower, i))
  }
  return current
}

/**
 * Verify a leaf against a stored root.
 *
 * @param k Leaf position.
 * @param leafValue Leaf value.
 * @param path Authentication path and fold markers.
 * @param storedRoot Root to compare against.
 * @returns Whether the path recomputes the root.
 */
export function verify(k: number, leafValue: TreeHash, path: LeafPath, storedRoot: TreeHash): boolean {
  return bytesEqual(combinePath(k, leafValue, path), storedRoot)
}

/** Result of nulling one leaf. */
export interface NullifyResult {
  /** Leaves after the null. */
  leaves: TreeHash[]
  /** Root after the null. */
  root: TreeHash
}

/**
 * Null a leaf in place (the value becomes `ZERO_HASH`).
 *
 * @param k Leaf position.
 * @param leaves Leaf values in position order.
 * @returns The new leaves and root.
 */
export function nullify(k: number, leaves: readonly TreeHash[]): NullifyResult {
  const path = pathOf(k, leaves)
  const root = combinePath(k, ZERO_HASH, path)
  const next = leaves.slice()
  next[k] = ZERO_HASH.slice()
  return { leaves: next, root }
}

/** A synthetic tree for cap-scale tests. */
export interface BulkTree {
  /** Tree size. */
  n: number
  /** Root of the synthetic tree. */
  root: TreeHash
  /** Frontier peaks, ascending level. */
  peaks: TreeHash[]
  /** Path for the set leaf, or `null` when no leaf is set. */
  path: LeafPath | null
}

/**
 * Build a synthetic tree of `n` zero leaves, optionally setting one leaf.
 *
 * @param n Tree size.
 * @param record Optional leaf position and value.
 * @param record.k Leaf position.
 * @param record.value Leaf value.
 * @returns The root, peaks, and optional leaf path.
 */
export function bulkTree(n: number, record?: { k: number; value: TreeHash }): BulkTree {
  const leaves: TreeHash[] = Array.from({ length: n }, () => ZERO_HASH)
  if (record !== undefined) {
    if (record.k < 0 || record.k >= n) throw new RangeError('position out of range')
    leaves[record.k] = record.value
  }
  const nodes = buildNodes(leaves)
  const frontier = peaks(n, nodes)
  return {
    n,
    root: frontier.length === 0 ? ZERO_HASH : fold(frontier),
    peaks: frontier,
    path: record === undefined ? null : pathOf(record.k, leaves),
  }
}

/**
 * Population count of a non-negative integer.
 *
 * @param n Non-negative integer.
 * @returns The number of set bits.
 */
function popcount(n: number): number {
  let value = n
  let count = 0
  while (value > 0) {
    count += value & 1
    value >>>= 1
  }
  return count
}

/**
 * Worst-case refund path length for a leaf in the peak at `level`.
 *
 * @param n Tree size.
 * @param level Peak level.
 * @returns The path length in hashes.
 */
function pathLenAnalytic(n: number, level: number): number {
  const within = popcount(n & ((1 << level) - 1))
  const higher = n >> (level + 1) === 0 ? 0 : 1
  return level + within + higher
}

/** A row of the §14 worst-case table. */
export interface WorstCaseRow {
  /** Tree size. */
  n: number
  /** Set bits of `n`. */
  popcount: number
  /** Pledge hash calls (`2·popcount`). */
  pledgeHashes: number
  /** Worst-case refund path length. */
  worstPath: number
  /** Refund hash calls (`2·path+1`). */
  refundHashes: number
}

/**
 * Compute one §14 worst-case row.
 *
 * @param n Tree size.
 * @returns The row.
 */
export function worstCaseRow(n: number): WorstCaseRow {
  const levels = peakLevels(n)
  const worstPath = levels.reduce((worst, level) => Math.max(worst, pathLenAnalytic(n, level)), 0)
  const count = popcount(n)
  return {
    n,
    popcount: count,
    pledgeHashes: TREE_FANOUT * count,
    worstPath,
    refundHashes: TREE_FANOUT * worstPath + 1,
  }
}

/**
 * Compare two byte arrays.
 *
 * @param a First bytes.
 * @param b Second bytes.
 * @returns Whether they are identical.
 */
export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  return Buffer.from(a).equals(Buffer.from(b))
}

/**
 * Hex-encode bytes.
 *
 * @param bytes Input bytes.
 * @returns Lowercase hex.
 */
export function toHex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('hex')
}

/**
 * Decode lowercase or uppercase hex.
 *
 * @param hex Hex string.
 * @returns The decoded bytes.
 */
export function fromHex(hex: string): Uint8Array {
  return new Uint8Array(Buffer.from(hex, 'hex'))
}

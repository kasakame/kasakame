import { describe, expect, it } from 'vitest'
import type { TreeHash } from './reference.js'
import {
  ZERO_HASH,
  append,
  buildNodes,
  bulkTree,
  bytesEqual,
  fold,
  fromHex,
  leaf,
  naiveRoot,
  nullify,
  pathOf,
  pathToHex,
  peakLevels,
  peaks,
  rootOf,
  toHex,
  verify,
  worstCaseRow,
} from './reference.js'

/** Deterministic PRNG (mulberry32), so the property suite is reproducible. */
interface Rng {
  float: () => number
  int: (min: number, max: number) => number
  bytes: (length: number) => Uint8Array
  sample: <T>(items: readonly T[], count: number) => T[]
  shuffle: <T>(items: T[]) => T[]
}

function createRng(seed: number): Rng {
  let state = seed >>> 0
  const float = (): number => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 0x1_0000_0000
  }
  const int = (min: number, max: number): number => min + Math.floor(float() * (max - min + 1))
  const shuffle = <T>(items: T[]): T[] => {
    for (let i = items.length - 1; i > 0; i -= 1) {
      const j = int(0, i)
      const left = mustGet(items, i)
      const right = mustGet(items, j)
      items[i] = right
      items[j] = left
    }
    return items
  }
  const sample = <T>(items: readonly T[], count: number): T[] => shuffle([...items]).slice(0, count)
  return {
    float,
    int,
    bytes: (length) => {
      const out = new Uint8Array(length)
      for (let i = 0; i < length; i += 1) out[i] = int(0, 255)
      return out
    },
    sample,
    shuffle,
  }
}

const rng = createRng(20_260_915)

function randLeaf(): TreeHash {
  return leaf(rng.bytes(32), BigInt(rng.int(1, 1_000_000_000_000_000)), rng.bytes(32))
}

function popcount(n: number): number {
  let value = n
  let count = 0
  while (value > 0) {
    count += value & 1
    value >>>= 1
  }
  return count
}

function mustGet<T>(items: readonly T[], index: number): T {
  const value = items[index]
  if (value === undefined) throw new Error(`missing index ${index.toString()}`)
  return value
}

function verifyPattern(leaves: TreeHash[], root: TreeHash, a: TreeHash, b: TreeHash): void {
  for (let k = 0; k < leaves.length; k += 1) {
    const path = pathOf(k, leaves)
    const leafValue = mustGet(leaves, k)
    expect(verify(k, leafValue, path, root)).toBe(true)
    const bad = bytesEqual(leafValue, a) ? b : a
    expect(verify(k, bad, path, root)).toBe(false)
  }
}

function nullAll(leaves: TreeHash[]): TreeHash[] {
  let current = leaves
  for (let k = 0; k < leaves.length; k += 1) {
    if (bytesEqual(mustGet(current, k), ZERO_HASH)) continue
    const result = nullify(k, current)
    expect(bytesEqual(result.root, rootOf(result.leaves))).toBe(true)
    current = result.leaves
  }
  return current
}

function expectPattern(n: number, mask: number, a: TreeHash, b: TreeHash): void {
  const leaves = Array.from({ length: n }, (_, i) => (((mask >> i) & 1) === 0 ? a : b))
  const root = rootOf(leaves)
  verifyPattern(leaves, root, a, b)
  const current = nullAll(leaves)
  const path = pathOf(0, current)
  const original = (mask & 1) === 0 ? a : b
  expect(verify(0, original, path, rootOf(current))).toBe(false)
}

function mixedStep(leaves: TreeHash[]): { leaves: TreeHash[]; root: TreeHash } {
  const live: number[] = []
  for (let k = 0; k < leaves.length; k += 1) {
    if (!bytesEqual(mustGet(leaves, k), ZERO_HASH)) live.push(k)
  }
  if (rng.float() < 0.6 || live.length === 0) {
    const { leaves: nextLeaves, root } = append(leaves, randLeaf())
    return { leaves: nextLeaves, root }
  }
  const { leaves: nextLeaves, root } = nullify(mustGet(rng.sample(live, 1), 0), leaves)
  return { leaves: nextLeaves, root }
}

describe('claim-tree reference', () => {
  it('folds to the naive root for every N < 300', { timeout: 60_000 }, () => {
    for (let n = 1; n < 300; n += 1) {
      const leaves = Array.from({ length: n }, randLeaf)
      expect(bytesEqual(fold(peaks(n, buildNodes(leaves))), naiveRoot(leaves))).toBe(true)
    }
  })

  it('matches the naive root over 500 random append sequences', { timeout: 120_000 }, () => {
    for (let trial = 0; trial < 500; trial += 1) {
      let leaves: TreeHash[] = []
      const length = rng.int(1, 300)
      for (let i = 0; i < length; i += 1) {
        const { leaves: nextLeaves, root } = append(leaves, randLeaf())
        leaves = nextLeaves
        expect(bytesEqual(root, naiveRoot(leaves))).toBe(true)
      }
    }
  })

  // eslint-disable-next-line vitest/expect-expect -- the assertions live in expectPattern.
  it('verifies and nulls every leaf pattern at N <= 12', { timeout: 180_000 }, () => {
    const a = leaf(new Uint8Array(32), 1n, new Uint8Array(32))
    const b = leaf(Uint8Array.of(1, ...new Uint8Array(31)), 2n, Uint8Array.of(...new Uint8Array(31), 1))
    for (let n = 1; n <= 12; n += 1) {
      for (let mask = 0; mask < 1 << n; mask += 1) {
        expectPattern(n, mask, a, b)
      }
    }
  })

  it('verifies and nulls random large trees', { timeout: 180_000 }, () => {
    for (const n of [13, 31, 63, 64, 100, 255, 256, 1000]) {
      for (let trial = 0; trial < 12; trial += 1) {
        const leaves = Array.from({ length: n }, randLeaf)
        const root = rootOf(leaves)
        for (const k of rng.sample([...leaves.keys()], Math.min(n, 25))) {
          const path = pathOf(k, leaves)
          expect(verify(k, mustGet(leaves, k), path, root)).toBe(true)
        }
        const order = rng.shuffle([...leaves.keys()].filter((k) => !bytesEqual(mustGet(leaves, k), ZERO_HASH)))
        let current = leaves
        for (const k of order) {
          const result = nullify(k, current)
          expect(bytesEqual(result.root, rootOf(result.leaves))).toBe(true)
          current = result.leaves
        }
        const k0 = mustGet(order, 0)
        const path = pathOf(k0, current)
        expect(verify(k0, mustGet(leaves, k0), path, rootOf(current))).toBe(false)
      }
    }
  })

  it('matches the root over mixed append and null sequences', { timeout: 120_000 }, () => {
    for (let trial = 0; trial < 100; trial += 1) {
      let leaves: TreeHash[] = []
      const length = rng.int(1, 120)
      for (let i = 0; i < length; i += 1) {
        const { leaves: nextLeaves, root } = mixedStep(leaves)
        leaves = nextLeaves
        expect(bytesEqual(root, rootOf(leaves))).toBe(true)
      }
    }
  })

  it('rejects stale proofs after another leaf is nulled', () => {
    const leaves = Array.from({ length: 50 }, randLeaf)
    const k = 20
    const path = pathOf(k, leaves)
    const after = nullify(5, leaves)
    expect(verify(k, mustGet(leaves, k), path, after.root)).toBe(false)
    const k2 = 30
    const path2 = pathOf(k2, leaves)
    expect(verify(k2, mustGet(leaves, k2), path2, after.root)).toBe(false)
  })

  it('binds the leaf to backer, amount, txid, and position', () => {
    const leaves = Array.from({ length: 10 }, randLeaf)
    const k = 3
    const amount = 1_234_567n
    const txid = rng.bytes(32)
    const backer = rng.bytes(32)
    const value = leaf(backer, amount, txid)
    leaves[k] = value
    const root = rootOf(leaves)
    const path = pathOf(k, leaves)
    expect(verify(k, value, path, root)).toBe(true)
    expect(verify(k, leaf(backer, amount + 1n, txid), path, root)).toBe(false)
    expect(verify(k, leaf(backer, amount, rng.bytes(32)), path, root)).toBe(false)
    expect(verify(k, leaf(rng.bytes(32), amount, txid), path, root)).toBe(false)
    expect(verify(k - 1, value, path, root)).toBe(false)
  })

  it('charges 2*popcount(N) hashes per pledge', { timeout: 120_000 }, () => {
    for (let n = 1; n < 2000; n += 1) {
      const leaves = Array.from({ length: n }, randLeaf)
      const result = append(leaves, randLeaf())
      expect(result.hashes).toBe(2 * popcount(n))
    }
  })

  it('returns the zero root for an empty tree', () => {
    expect(rootOf([])).toStrictEqual(ZERO_HASH)
    expect(naiveRoot([])).toStrictEqual(ZERO_HASH)
    expect(peakLevels(0)).toStrictEqual([])
  })

  it('rejects malformed leaves and positions', () => {
    expect(() => leaf(new Uint8Array(31), 1n, new Uint8Array(32))).toThrow('backer')
    expect(() => leaf(new Uint8Array(32), 1n, new Uint8Array(31))).toThrow('txid')
    expect(() => leaf(new Uint8Array(32), -1n, new Uint8Array(32))).toThrow('amount')
    expect(() => leaf(new Uint8Array(32), 1n << 64n, new Uint8Array(32))).toThrow('amount')
    expect(() => fold([])).toThrow('frontier')
    expect(() => pathOf(0, [])).toThrow('position')
    expect(() => pathOf(1, [new Uint8Array(32)])).toThrow('position')
  })

  it('round-trips hex', () => {
    const bytes = rng.bytes(32)
    expect(fromHex(toHex(bytes))).toStrictEqual(bytes)
  })

  it('serializes paths as hex, including a null top', () => {
    const leaves = Array.from({ length: 5 }, randLeaf)
    const path = pathOf(0, leaves)
    expect(pathToHex(path).siblings).toStrictEqual(path.siblings.map(toHex))
    expect(pathToHex(path).top).toStrictEqual(path.top === null ? null : toHex(path.top))
    expect(pathToHex(path).lower).toStrictEqual(path.lower.map(toHex))
    const last = pathOf(4, leaves)
    expect(pathToHex(last).top).toStrictEqual(last.top === null ? null : toHex(last.top))
  })

  it('builds synthetic bulk trees with and without a leaf', () => {
    expect(bulkTree(0)).toStrictEqual({ n: 0, root: ZERO_HASH, peaks: [], path: null })
    const value = randLeaf()
    const tree = bulkTree(5, { k: 4, value })
    expect(tree.n).toBe(5)
    expect(tree.path).not.toBeNull()
    const leaves = Array.from({ length: 5 }, (_, i) => (i === 4 ? value : ZERO_HASH))
    expect(bytesEqual(tree.root, rootOf(leaves))).toBe(true)
    expect(() => bulkTree(1, { k: 1, value })).toThrow('position')
  })

  it('reproduces the §14 worst-case table', () => {
    const rows = [
      { n: 1, popcount: 1, pledgeHashes: 2, worstPath: 0, refundHashes: 1 },
      { n: 10, popcount: 2, pledgeHashes: 4, worstPath: 4, refundHashes: 9 },
      { n: 100, popcount: 3, pledgeHashes: 6, worstPath: 8, refundHashes: 17 },
      { n: 1000, popcount: 6, pledgeHashes: 12, worstPath: 14, refundHashes: 29 },
      { n: 10000, popcount: 5, pledgeHashes: 10, worstPath: 17, refundHashes: 35 },
      { n: 65535, popcount: 16, pledgeHashes: 32, worstPath: 30, refundHashes: 61 },
      { n: 65536, popcount: 1, pledgeHashes: 2, worstPath: 16, refundHashes: 33 },
      { n: 100000, popcount: 6, pledgeHashes: 12, worstPath: 21, refundHashes: 43 },
      { n: 131071, popcount: 17, pledgeHashes: 34, worstPath: 32, refundHashes: 65 },
      { n: 131072, popcount: 1, pledgeHashes: 2, worstPath: 17, refundHashes: 35 },
      { n: 262143, popcount: 18, pledgeHashes: 36, worstPath: 34, refundHashes: 69 },
      { n: 524287, popcount: 19, pledgeHashes: 38, worstPath: 36, refundHashes: 73 },
    ]
    for (const row of rows) expect(worstCaseRow(row.n)).toStrictEqual(row)
  })
})

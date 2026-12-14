import { describe, expect, it } from 'vitest'
import {
  base32ToBytes,
  concatHashes,
  emptyTree,
  foldPeaks,
  frontierForPledge,
  leafFor,
  nullLeaf,
  treePathFor,
  treeRoot,
  zeroLeaf,
} from './index.js'

function hex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('hex')
}

describe('claim-tree guards', () => {
  it('rejects unknown positions', () => {
    const state = emptyTree()
    expect(() => treePathFor(state, 0)).toThrow(RangeError)
    expect(() => nullLeaf(state, 0, 1n)).toThrow(RangeError)
  })

  it('rejects malformed inputs', () => {
    expect(() => base32ToBytes('!')).toThrow('bad base32 character')
  })

  it('decodes unpadded base32', () => {
    expect(hex(base32ToBytes('MZXW6'))).toStrictEqual('666f6f')
  })

  it('rejects a transaction id that is not 32 bytes of hex', () => {
    const backer = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAY5HFKQ'
    expect(() => leafFor(backer, 1n, 'aa')).toThrow('txid must be 64 hex characters')
    expect(() => leafFor(backer, 1n, `${'00'.repeat(31)}zz`)).toThrow('txid must be 64 hex characters')
    expect(leafFor(backer, 1n, '00'.repeat(32))).toHaveLength(32)
  })

  it('folds no peaks to zero and concatenates hashes', () => {
    expect(hex(foldPeaks([]))).toStrictEqual(hex(zeroLeaf()))
    expect(concatHashes([]).length).toStrictEqual(0)
  })

  it('reuses a computed frontier for roots and frontier args', () => {
    const leaf = new Uint8Array(32).fill(7)
    const state = { leaves: [leaf], raised: 1n, frontier: [leaf] }

    expect(hex(treeRoot(state))).toStrictEqual(hex(leaf))
    expect(hex(frontierForPledge(state))).toStrictEqual(hex(leaf))
  })

  it('rebuilds a missing or mismatched frontier on demand', () => {
    const missing = { leaves: [], raised: 0n }
    expect(hex(treeRoot(missing))).toStrictEqual(hex(zeroLeaf()))
    expect(frontierForPledge(missing)).toHaveLength(0)

    const leaf = new Uint8Array(32).fill(9)
    const stale = { leaves: [leaf], raised: 1n, frontier: [] }
    expect(hex(treeRoot(stale))).toStrictEqual(hex(leaf))
    expect(hex(frontierForPledge(stale))).toStrictEqual(hex(leaf))
  })
})

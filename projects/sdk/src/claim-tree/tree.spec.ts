import { describe, expect, it } from 'vitest'
import { base32ToBytes, concatHashes, emptyTree, foldPeaks, frontierForPledge, nullLeaf, treePathFor, treeRoot, zeroLeaf } from './index.js'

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

  it('folds no peaks to zero and concatenates hashes', () => {
    expect(hex(foldPeaks([]))).toStrictEqual(hex(zeroLeaf()))
    expect(concatHashes([]).length).toStrictEqual(0)
  })

  it('reuses a computed frontier for roots and frontier args', () => {
    const peak = new Uint8Array(32).fill(7)
    const state = { leaves: [new Uint8Array(32).fill(1)], raised: 1n, frontier: [peak] }

    expect(hex(treeRoot(state))).toStrictEqual(hex(foldPeaks([peak])))
    expect(hex(frontierForPledge(state))).toStrictEqual(hex(peak))
  })

  it('rebuilds a missing frontier on demand', () => {
    const state = { leaves: [], raised: 0n }

    expect(hex(treeRoot(state))).toStrictEqual(hex(zeroLeaf()))
    expect(frontierForPledge(state)).toHaveLength(0)
  })
})

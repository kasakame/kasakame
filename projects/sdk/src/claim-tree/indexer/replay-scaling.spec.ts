import type * as NobleSha from '@noble/hashes/sha2.js'
import { hexToBytes } from 'algosdk'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { loadTree } from '../index.js'
import {
  BACKER_A,
  CAMPAIGN,
  SELECTOR,
  VAULT,
  VAULT_ID,
  blockMock,
  indexerMock,
  payment,
  pledgeCall,
  searchMock,
  setupIndexer,
  spendCall,
} from './test-fixtures.js'

const hashCalls = vi.hoisted(() => ({ count: 0 }))

vi.mock('@noble/hashes/sha2.js', async () => {
  const actual = await vi.importActual<typeof NobleSha>('@noble/hashes/sha2.js')
  return {
    ...actual,
    sha512_256: (input: Uint8Array) => {
      hashCalls.count += 1
      return actual.sha512_256(input)
    },
  }
})

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const GROUP = hexToBytes('a1')
const PLEDGES = 64
const SPENDS = 32

function txid(prefix: string, index: number): string {
  return `${prefix.repeat(50)}${ALPHABET.charAt(Math.floor(index / 32))}${ALPHABET.charAt(index % 32)}`
}

beforeEach(() => {
  hashCalls.count = 0
  setupIndexer()
})

describe('loadTree scaling', () => {
  it('hashes the tree in time linear in the pledge count, including spends', async () => {
    const block: unknown[] = []
    const calls: unknown[] = []
    for (let index = 0; index < PLEDGES; index += 1) {
      const pay = payment(txid('N', index), BACKER_A, VAULT, 1_000_000n + BigInt(index), GROUP)
      const call = pledgeCall(txid('M', index), BACKER_A, 100n, { group: GROUP })
      block.push(pay, call)
      calls.push(call)
    }
    let expectedRaised = 0n
    for (let index = 0; index < PLEDGES; index += 1) {
      expectedRaised += 1_000_000n + BigInt(index)
      if (index < SPENDS) {
        calls.push(spendCall(txid('R', index), BACKER_A, 101n, SELECTOR.cancel, BigInt(index)))
        expectedRaised -= 1_000_000n + BigInt(index)
      }
    }
    indexerMock.searchForTransactions.mockImplementation(
      searchMock(
        new Map([
          [CAMPAIGN, [calls]],
          [VAULT_ID, [[]]],
        ]),
      ),
    )
    indexerMock.lookupBlock.mockImplementation(blockMock(new Map([[100n, block]])))

    const tree = await loadTree(CAMPAIGN, VAULT_ID, VAULT)

    expect(tree.leaves).toHaveLength(PLEDGES)
    expect(tree.raised).toBe(expectedRaised)
    expect(tree.leaves[0]).toStrictEqual(new Uint8Array(32))
    expect(tree.leaves[SPENDS - 1]).toStrictEqual(new Uint8Array(32))
    expect(tree.leaves[SPENDS]).not.toStrictEqual(new Uint8Array(32))
    // 64 leaf hashes + 63 internal nodes + the root fold; O(S * N) replay would exceed this by an order of magnitude.
    expect(hashCalls.count).toBeLessThan(PLEDGES * 3)
  })
})

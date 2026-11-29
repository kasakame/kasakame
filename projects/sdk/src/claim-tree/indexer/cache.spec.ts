import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clearTreeCache, fetchPledges } from '../index.js'
import { TREE_CACHE_MAX_ENTRIES, cached } from './cache.js'
import { BACKER_A, CAMPAIGN, VAULT, blockMock, indexerMock, payment, pledgeCall, searchMock, setupIndexer } from './test-fixtures.js'

beforeEach(setupIndexer)

describe('tree cache', () => {
  const payA = payment('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', BACKER_A, VAULT, 3_000_000n)
  const callA = pledgeCall('MMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMM', BACKER_A, 100n)

  function mockSuccessfulReplay(): void {
    indexerMock.searchForTransactions.mockImplementation(searchMock(new Map([[CAMPAIGN, [[callA]]]])))
    indexerMock.lookupBlock.mockImplementation(blockMock(new Map([[100n, [payA, callA]]])))
  }

  it('reuses downloads across repeat reads', async () => {
    mockSuccessfulReplay()

    await fetchPledges(CAMPAIGN, VAULT)
    await fetchPledges(CAMPAIGN, VAULT)
    expect(indexerMock.searchForTransactions).toHaveBeenCalledTimes(1)
    expect(indexerMock.lookupBlock).toHaveBeenCalledTimes(1)
  })

  it('refetches after clearTreeCache', async () => {
    mockSuccessfulReplay()

    await fetchPledges(CAMPAIGN, VAULT)
    clearTreeCache()
    await fetchPledges(CAMPAIGN, VAULT)
    expect(indexerMock.searchForTransactions).toHaveBeenCalledTimes(2)
    expect(indexerMock.lookupBlock).toHaveBeenCalledTimes(2)
  })

  it('does not cache failures', async () => {
    mockSuccessfulReplay()
    indexerMock.searchForTransactions.mockImplementationOnce(() => ({
      applicationID: () => ({
        limit: () => ({
          do: () => Promise.reject(new Error('offline')),
        }),
      }),
    }))

    await expect(fetchPledges(CAMPAIGN, VAULT)).rejects.toThrow('offline')
    const pledges = await fetchPledges(CAMPAIGN, VAULT)
    expect(pledges).toHaveLength(1)
    expect(indexerMock.searchForTransactions).toHaveBeenCalledTimes(2)
  })

  it('bounds the memo and evicts the least recently used entry', () => {
    const memo = new Map<bigint, Promise<number>>()
    for (let i = 0; i <= TREE_CACHE_MAX_ENTRIES; i += 1) {
      void cached(memo, BigInt(i), () => Promise.resolve(i))
    }

    expect(memo.size).toBe(TREE_CACHE_MAX_ENTRIES)
    expect(memo.has(0n)).toBe(false)
    expect(memo.has(BigInt(TREE_CACHE_MAX_ENTRIES))).toBe(true)
  })

  it('promotes a hit so the shared vault entry stays', () => {
    const memo = new Map<bigint, Promise<number>>()
    void cached(memo, 0n, () => Promise.resolve(0))
    for (let i = 1; i < TREE_CACHE_MAX_ENTRIES; i += 1) {
      void cached(memo, BigInt(i), () => Promise.resolve(i))
    }
    void cached(memo, 0n, () => Promise.reject(new Error('must not reload')))
    void cached(memo, BigInt(TREE_CACHE_MAX_ENTRIES), () => Promise.resolve(TREE_CACHE_MAX_ENTRIES))

    expect(memo.has(0n)).toBe(true)
    expect(memo.has(1n)).toBe(false)
  })

  it('refetches a key evicted by the bound', async () => {
    const memo = new Map<bigint, Promise<number>>()
    const load = vi.fn<() => Promise<number>>(() => Promise.resolve(1))
    await cached(memo, 1n, load)
    for (let i = 2; i <= TREE_CACHE_MAX_ENTRIES + 1; i += 1) {
      void cached(memo, BigInt(i), () => Promise.resolve(i))
    }
    await cached(memo, 1n, load)

    expect(load).toHaveBeenCalledTimes(2)
  })
})

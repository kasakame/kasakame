import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SdkLogger } from '../../runtime/log.js'
import { setSdkLogger } from '../../runtime/log.js'
import { clearTreeCache, fetchPledges } from '../index.js'
import { TREE_CACHE_MAX_ENTRIES, cached } from './cache.js'
import { BACKER_A, CAMPAIGN, VAULT, blockMock, indexerMock, payment, pledgeCall, searchMock, setupIndexer } from './test-fixtures.js'

beforeEach(setupIndexer)

afterEach(() => {
  setSdkLogger(undefined)
})

describe('tree cache', () => {
  const payA = payment('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', BACKER_A, VAULT, 3_000_000n)
  const callA = pledgeCall('MMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMM', BACKER_A, 100n)

  function mockSuccessfulReplay(): void {
    indexerMock.searchForTransactions.mockImplementation(searchMock(new Map([[CAMPAIGN, [[callA]]]])))
    indexerMock.lookupBlock.mockImplementation(blockMock(new Map([[100n, [payA, callA]]])))
  }

  it('reuses downloads across repeat reads and logs the hits', async () => {
    const debug = vi.fn<SdkLogger['debug']>()
    setSdkLogger({
      debug,
      info: vi.fn<SdkLogger['info']>(),
      warn: vi.fn<SdkLogger['warn']>(),
      error: vi.fn<SdkLogger['error']>(),
    })
    mockSuccessfulReplay()

    await fetchPledges(CAMPAIGN, VAULT)
    await fetchPledges(CAMPAIGN, VAULT)
    expect(indexerMock.searchForTransactions).toHaveBeenCalledTimes(1)
    expect(indexerMock.lookupBlock).toHaveBeenCalledTimes(1)
    expect(debug).toHaveBeenCalledWith('tree.cache.hit', { kind: 'calls', key: '42' })
    expect(debug).toHaveBeenCalledWith('tree.cache.hit', { kind: 'block', key: '100' })
  })

  it('refetches after clearTreeCache and logs the cleared entries', async () => {
    const debug = vi.fn<SdkLogger['debug']>()
    setSdkLogger({
      debug,
      info: vi.fn<SdkLogger['info']>(),
      warn: vi.fn<SdkLogger['warn']>(),
      error: vi.fn<SdkLogger['error']>(),
    })
    mockSuccessfulReplay()

    await fetchPledges(CAMPAIGN, VAULT)
    clearTreeCache()
    await fetchPledges(CAMPAIGN, VAULT)
    expect(indexerMock.searchForTransactions).toHaveBeenCalledTimes(2)
    expect(indexerMock.lookupBlock).toHaveBeenCalledTimes(2)
    expect(debug).toHaveBeenCalledWith('tree.cache.evict', { kind: 'calls', key: '42', reason: 'cleared' })
    expect(debug).toHaveBeenCalledWith('tree.cache.evict', { kind: 'block', key: '100', reason: 'cleared' })
  })

  it('does not cache failures and logs the eviction', async () => {
    const debug = vi.fn<SdkLogger['debug']>()
    setSdkLogger({
      debug,
      info: vi.fn<SdkLogger['info']>(),
      warn: vi.fn<SdkLogger['warn']>(),
      error: vi.fn<SdkLogger['error']>(),
    })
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
    expect(debug).toHaveBeenCalledWith('tree.cache.evict', { kind: 'calls', key: '42', reason: 'load-failed' })
  })

  it('bounds the memo and evicts the least recently used entry', () => {
    const debug = vi.fn<SdkLogger['debug']>()
    setSdkLogger({
      debug,
      info: vi.fn<SdkLogger['info']>(),
      warn: vi.fn<SdkLogger['warn']>(),
      error: vi.fn<SdkLogger['error']>(),
    })
    const memo = new Map<bigint, Promise<number>>()
    for (let i = 0; i <= TREE_CACHE_MAX_ENTRIES; i += 1) {
      void cached(memo, BigInt(i), () => Promise.resolve(i), 'calls')
    }

    expect(memo.size).toBe(TREE_CACHE_MAX_ENTRIES)
    expect(memo.has(0n)).toBe(false)
    expect(memo.has(BigInt(TREE_CACHE_MAX_ENTRIES))).toBe(true)
    expect(debug).toHaveBeenCalledWith('tree.cache.evict', { kind: 'calls', key: '0', reason: 'evicted' })
  })

  it('promotes a hit so the shared vault entry stays', () => {
    const memo = new Map<bigint, Promise<number>>()
    void cached(memo, 0n, () => Promise.resolve(0), 'calls')
    for (let i = 1; i < TREE_CACHE_MAX_ENTRIES; i += 1) {
      void cached(memo, BigInt(i), () => Promise.resolve(i), 'calls')
    }
    void cached(memo, 0n, () => Promise.reject(new Error('must not reload')), 'calls')
    void cached(memo, BigInt(TREE_CACHE_MAX_ENTRIES), () => Promise.resolve(TREE_CACHE_MAX_ENTRIES), 'calls')

    expect(memo.has(0n)).toBe(true)
    expect(memo.has(1n)).toBe(false)
  })

  it('refetches a key evicted by the bound', async () => {
    const memo = new Map<bigint, Promise<number>>()
    const load = vi.fn<() => Promise<number>>(() => Promise.resolve(1))
    await cached(memo, 1n, load, 'calls')
    for (let i = 2; i <= TREE_CACHE_MAX_ENTRIES + 1; i += 1) {
      void cached(memo, BigInt(i), () => Promise.resolve(i), 'calls')
    }
    await cached(memo, 1n, load, 'calls')

    expect(load).toHaveBeenCalledTimes(2)
  })
})

import { hexToBytes } from 'algosdk'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setSdkLogger } from '../../runtime/log.js'
import { loggerMock } from '../../test/logger.js'
import { clearTreeCache, fetchPledges } from '../index.js'
import { TREE_CACHE_MAX_ENTRIES, loadOnce } from './cache.js'
import { BACKER_A, CAMPAIGN, VAULT, blockMock, indexerMock, payment, pledgeCall, searchMock, setupIndexer } from './test-fixtures.js'

beforeEach(setupIndexer)

function requiredReject(value: ((error: Error) => void) | undefined): (error: Error) => void {
  if (value === undefined) throw new Error('load was not called')
  return value
}

describe('tree cache', () => {
  const GROUP = hexToBytes('a1')
  const payA = payment('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', BACKER_A, VAULT, 3_000_000n, GROUP)
  const callA = pledgeCall('MMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMM', BACKER_A, 100n, { group: GROUP })

  function mockSuccessfulReplay(): void {
    indexerMock.searchForTransactions.mockImplementation(searchMock(new Map([[CAMPAIGN, [[callA]]]])))
    indexerMock.lookupBlock.mockImplementation(blockMock(new Map([[100n, [payA, callA]]])))
  }

  it('reuses downloads across repeat reads and logs the hits', async () => {
    const { debug } = loggerMock
    setSdkLogger(loggerMock)
    mockSuccessfulReplay()

    await fetchPledges(CAMPAIGN, VAULT)
    await fetchPledges(CAMPAIGN, VAULT)
    expect(indexerMock.searchForTransactions).toHaveBeenCalledTimes(1)
    expect(indexerMock.lookupBlock).toHaveBeenCalledTimes(1)
    expect(debug).toHaveBeenCalledWith('tree.cache.hit', { kind: 'pledges', key: `${CAMPAIGN.toString()}:${VAULT}` })
  })

  it('keys parsed pledges by campaign and vault address', async () => {
    mockSuccessfulReplay()
    await fetchPledges(CAMPAIGN, VAULT)

    // A different vault address misses the parsed-pledge memo and re-runs pairing against the new receiver.
    await expect(fetchPledges(CAMPAIGN, BACKER_A)).rejects.toThrow('has no paired payment')
    expect(indexerMock.searchForTransactions).toHaveBeenCalledTimes(1)
    expect(indexerMock.lookupBlock).toHaveBeenCalledTimes(1)
  })

  it('returns a fresh pledge array so callers cannot poison the memo', async () => {
    mockSuccessfulReplay()

    const first = await fetchPledges(CAMPAIGN, VAULT)
    first.length = 0
    const second = await fetchPledges(CAMPAIGN, VAULT)

    expect(second).toHaveLength(1)
  })

  it('reuses parsed pledges across more than 32 rounds', async () => {
    const rounds = Array.from({ length: 40 }, (_, index) => 100n + BigInt(index))
    const calls = rounds.map((round) =>
      pledgeCall('MMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMM', BACKER_A, round, { group: GROUP }),
    )
    const blocks = new Map<bigint, unknown[]>()
    for (const [index, round] of rounds.entries()) {
      blocks.set(round, [payA, calls[index]])
    }
    indexerMock.searchForTransactions.mockImplementation(searchMock(new Map([[CAMPAIGN, [calls]]])))
    indexerMock.lookupBlock.mockImplementation(blockMock(blocks))

    await fetchPledges(CAMPAIGN, VAULT)
    await fetchPledges(CAMPAIGN, VAULT)

    expect(indexerMock.searchForTransactions).toHaveBeenCalledTimes(1)
    expect(indexerMock.lookupBlock).toHaveBeenCalledTimes(rounds.length)
  })

  it('refetches after clearTreeCache and logs the cleared entries', async () => {
    const { debug } = loggerMock
    setSdkLogger(loggerMock)
    mockSuccessfulReplay()

    await fetchPledges(CAMPAIGN, VAULT)
    clearTreeCache()
    await fetchPledges(CAMPAIGN, VAULT)
    expect(indexerMock.searchForTransactions).toHaveBeenCalledTimes(2)
    expect(indexerMock.lookupBlock).toHaveBeenCalledTimes(2)
    expect(debug).toHaveBeenCalledWith('tree.cache.evict', { kind: 'pledges', key: `${CAMPAIGN.toString()}:${VAULT}`, reason: 'cleared' })
    expect(debug).toHaveBeenCalledWith('tree.cache.evict', { kind: 'calls', key: '42', reason: 'cleared' })
    expect(debug).toHaveBeenCalledWith('tree.cache.evict', { kind: 'block', key: '100', reason: 'cleared' })
  })

  it('does not cache failures and logs the eviction', async () => {
    const { debug } = loggerMock
    setSdkLogger(loggerMock)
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
    expect(debug).toHaveBeenCalledWith('tree.cache.evict', {
      kind: 'pledges',
      key: `${CAMPAIGN.toString()}:${VAULT}`,
      reason: 'load-failed',
    })
    expect(debug).toHaveBeenCalledWith('tree.cache.evict', { kind: 'calls', key: '42', reason: 'load-failed' })
  })

  it('bounds the memo and evicts the least recently used entry', () => {
    const { debug } = loggerMock
    setSdkLogger(loggerMock)
    const memo = new Map<bigint, Promise<number>>()
    for (let i = 0; i <= TREE_CACHE_MAX_ENTRIES; i += 1) {
      void loadOnce(memo, BigInt(i), () => Promise.resolve(i), 'calls')
    }

    expect(memo.size).toBe(TREE_CACHE_MAX_ENTRIES)
    expect(memo.has(0n)).toBe(false)
    expect(memo.has(BigInt(TREE_CACHE_MAX_ENTRIES))).toBe(true)
    expect(debug).toHaveBeenCalledWith('tree.cache.evict', { kind: 'calls', key: '0', reason: 'evicted' })
  })

  it('promotes a hit so the shared vault entry stays', () => {
    const memo = new Map<bigint, Promise<number>>()
    void loadOnce(memo, 0n, () => Promise.resolve(0), 'calls')
    for (let i = 1; i < TREE_CACHE_MAX_ENTRIES; i += 1) {
      void loadOnce(memo, BigInt(i), () => Promise.resolve(i), 'calls')
    }
    void loadOnce(memo, 0n, () => Promise.reject(new Error('must not reload')), 'calls')
    void loadOnce(memo, BigInt(TREE_CACHE_MAX_ENTRIES), () => Promise.resolve(TREE_CACHE_MAX_ENTRIES), 'calls')

    expect(memo.has(0n)).toBe(true)
    expect(memo.has(1n)).toBe(false)
  })

  it('refetches a key evicted by the bound', async () => {
    const memo = new Map<bigint, Promise<number>>()
    const load = vi.fn<() => Promise<number>>(() => Promise.resolve(1))
    await loadOnce(memo, 1n, load, 'calls')
    for (let i = 2; i <= TREE_CACHE_MAX_ENTRIES + 1; i += 1) {
      void loadOnce(memo, BigInt(i), () => Promise.resolve(i), 'calls')
    }
    await loadOnce(memo, 1n, load, 'calls')

    expect(load).toHaveBeenCalledTimes(2)
  })

  it('keeps a newer entry when an older load fails', async () => {
    const memo = new Map<bigint, Promise<number>>()
    let rejectOld: ((error: Error) => void) | undefined
    const old = loadOnce(
      memo,
      1n,
      () =>
        new Promise((_, reject) => {
          rejectOld = reject
        }),
      'calls',
    )
    const newer = Promise.resolve(2)
    memo.set(1n, newer)

    requiredReject(rejectOld)(new Error('offline'))

    await expect(old).rejects.toThrow('offline')
    await expect(memo.get(1n)).resolves.toBe(2)
  })
})

import { hexToBytes } from 'algosdk'
import { beforeEach, describe, expect, it } from 'vitest'
import { SdkError } from '../../errors.js'
import { setSdkLogger } from '../../runtime/log.js'
import { loggerMock } from '../../test/logger.js'
import { fetchMyLeaves, loadTree, treeFrontier } from '../index.js'
import {
  BACKER_A,
  BACKER_B,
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
  vaultRefundCall,
} from './test-fixtures.js'

beforeEach(setupIndexer)

const GROUP = hexToBytes('a1')

describe('fetchMyLeaves', () => {
  it('returns only the viewer’s live leaves and logs the count', async () => {
    const { debug } = loggerMock
    setSdkLogger(loggerMock)
    const payA = payment('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', BACKER_A, VAULT, 3_000_000n, GROUP)
    const callA = pledgeCall('MMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMM', BACKER_A, 100n, { group: GROUP })
    const payB = payment('BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB', BACKER_B, VAULT, 1_000_000n, GROUP)
    const callB = pledgeCall('NNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNN', BACKER_B, 100n, { group: GROUP })
    const cancel = spendCall('PPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPP', BACKER_A, 101n, SELECTOR.cancel, 0n)
    indexerMock.searchForTransactions.mockImplementation(
      searchMock(
        new Map([
          [CAMPAIGN, [[callA, callB, cancel]]],
          [VAULT_ID, [[]]],
        ]),
      ),
    )
    indexerMock.lookupBlock.mockImplementation(blockMock(new Map([[100n, [payA, callA, payB, callB]]])))

    const leaves = await fetchMyLeaves(CAMPAIGN, BACKER_A)
    expect(leaves).toStrictEqual([])
    const leavesB = await fetchMyLeaves(CAMPAIGN, BACKER_B)
    expect(leavesB.map((leaf) => [leaf.position, leaf.amount])).toStrictEqual([[1, 1_000_000n]])
    expect(debug).toHaveBeenCalledWith('leaves.read', expect.objectContaining({ campaignId: '42', address: BACKER_A, count: 0 }))
    expect(debug).toHaveBeenCalledWith('leaves.read', expect.objectContaining({ campaignId: '42', address: BACKER_B, count: 1 }))
  })

  it('skips the vault fallback when asked', async () => {
    const payA = payment('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', BACKER_A, VAULT, 3_000_000n, GROUP)
    const callA = pledgeCall('MMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMM', BACKER_A, 100n, { group: GROUP })
    const vaultRefund = vaultRefundCall('RRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRR', BACKER_A, 101n, CAMPAIGN, 0n)
    indexerMock.searchForTransactions.mockImplementation(
      searchMock(
        new Map([
          [CAMPAIGN, [[callA]]],
          [VAULT_ID, [[vaultRefund]]],
        ]),
      ),
    )
    indexerMock.lookupBlock.mockImplementation(blockMock(new Map([[100n, [payA, callA]]])))

    const leaves = await fetchMyLeaves(CAMPAIGN, BACKER_A, { vaultFallback: false })
    expect(leaves.map((leaf) => leaf.position)).toStrictEqual([0])
  })
})

describe('loadTree', () => {
  it('replays pledges in order then nulls spends and logs the summary', async () => {
    const { debug } = loggerMock
    setSdkLogger(loggerMock)
    const payA = payment('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', BACKER_A, VAULT, 3_000_000n, GROUP)
    const callA = pledgeCall('MMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMM', BACKER_A, 100n, { group: GROUP })
    const payB = payment('BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB', BACKER_B, VAULT, 1_000_000n, GROUP)
    const callB = pledgeCall('NNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNN', BACKER_B, 101n, { group: GROUP })
    const cancel = spendCall('PPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPP', BACKER_A, 102n, SELECTOR.cancel, 0n)
    indexerMock.searchForTransactions.mockImplementation(
      searchMock(
        new Map([
          [CAMPAIGN, [[callA], [callB, cancel]]],
          [VAULT_ID, [[]]],
        ]),
      ),
    )
    indexerMock.lookupBlock.mockImplementation(
      blockMock(
        new Map([
          [100n, [payA, callA]],
          [101n, [payB, callB]],
        ]),
      ),
    )

    const tree = await loadTree(CAMPAIGN, VAULT_ID, VAULT)
    expect(tree.leaves.length).toStrictEqual(2)
    expect(tree.raised).toStrictEqual(1_000_000n)
    expect(tree.frontier).toStrictEqual(treeFrontier({ leaves: tree.leaves, raised: tree.raised }))
    expect(debug).toHaveBeenCalledWith('indexer.replay', { campaignId: '42', pages: 3, blocks: 2 })
    const load = debug.mock.calls.find(([event]) => event === 'tree.load')?.[1]
    expect(load).toMatchObject({
      campaignId: '42',
      pledges: 2,
      spends: 1,
      n: 2,
      raised: '1000000',
      cacheHits: 1,
    })
    expect(load?.durationMs).toStrictEqual(expect.any(Number))
  })

  it('reuses cached campaign calls and blocks on a repeat replay', async () => {
    const payA = payment('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', BACKER_A, VAULT, 3_000_000n, GROUP)
    const callA = pledgeCall('MMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMM', BACKER_A, 100n, { group: GROUP })
    indexerMock.searchForTransactions.mockImplementation(
      searchMock(
        new Map([
          [CAMPAIGN, [[callA]]],
          [VAULT_ID, [[]]],
        ]),
      ),
    )
    indexerMock.lookupBlock.mockImplementation(blockMock(new Map([[100n, [payA, callA]]])))

    await loadTree(CAMPAIGN, VAULT_ID, VAULT)
    await loadTree(CAMPAIGN, VAULT_ID, VAULT)
    // The campaign history and its block come from the memo; only the uncached vault fallback is fetched again.
    expect(indexerMock.searchForTransactions).toHaveBeenCalledTimes(3)
    expect(indexerMock.lookupBlock).toHaveBeenCalledTimes(1)
  })

  it('rejects a spend for a position that was never pledged', async () => {
    const ghost = spendCall('GGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGG', BACKER_A, 100n, SELECTOR.cancel, 5n)
    indexerMock.searchForTransactions.mockImplementation(
      searchMock(
        new Map([
          [CAMPAIGN, [[ghost]]],
          [VAULT_ID, [[]]],
        ]),
      ),
    )

    const failure = await loadTree(CAMPAIGN, VAULT_ID, VAULT).catch((error: unknown) => error)

    expect(failure).toBeInstanceOf(SdkError)
    expect(failure).toMatchObject({ message: 'unknown position: 5', operation: 'loadTree', appId: CAMPAIGN })
    expect(failure).toHaveProperty('cause', expect.any(RangeError))
  })
})

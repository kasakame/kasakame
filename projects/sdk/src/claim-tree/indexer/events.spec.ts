import { hexToBytes } from 'algosdk'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setSdkLogger } from '../../runtime/log.js'
import { loggerMock } from '../../test/logger.js'
import { fetchPledges, fetchSpends } from '../index.js'
import {
  BACKER_A,
  BACKER_B,
  CAMPAIGN,
  SELECTOR,
  VAULT,
  VAULT_ID,
  appCall,
  blockMock,
  indexerMock,
  minRoundMock,
  payment,
  pledgeCall,
  searchMock,
  setupIndexer,
  spendCall,
  vaultRefundCall,
} from './test-fixtures.js'

beforeEach(setupIndexer)

describe('fetchPledges', () => {
  it('pairs each pledge with its grouped payment across rounds, in chain order', async () => {
    const groupA = hexToBytes('a1')
    const groupB = hexToBytes('b2')
    const groupC = hexToBytes('c3')
    const groupD = hexToBytes('d4')
    const payA = payment('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', BACKER_A, VAULT, 3_000_000n, groupA)
    const callA = pledgeCall('MMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMM', BACKER_A, 100n, { group: groupA })
    const payB = payment('BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB', BACKER_B, VAULT, 1_000_000n, groupB)
    const callB = pledgeCall('NNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNN', BACKER_B, 100n, { group: groupB })
    const payC = payment('CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC', BACKER_A, VAULT, 2_000_000n, groupC)
    const callC = pledgeCall('OOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOO', BACKER_A, 101n, { group: groupC })
    const payD = payment('DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD', BACKER_B, VAULT, 4_000_000n, groupD)
    const callD = pledgeCall('FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF', BACKER_B, 102n, { group: groupD })
    const noRoundCall = {
      id: 'GGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGGG',
      sender: BACKER_A,
      applicationTransaction: { applicationId: CAMPAIGN, onCompletion: 'noop', applicationArgs: [hexToBytes(SELECTOR.pledge)] },
    }
    const noAppCall = {
      id: 'HHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHH',
      sender: BACKER_A,
      confirmedRound: 100n,
    }
    indexerMock.searchForTransactions.mockImplementation(
      searchMock(
        new Map([
          [
            CAMPAIGN,
            [
              [callC, callD],
              [callA, callB, noRoundCall, noAppCall],
            ],
          ],
        ]),
      ),
    )
    indexerMock.lookupBlock.mockImplementation(
      blockMock(
        new Map([
          [100n, [payA, callA, payB, callB]],
          [101n, [payC, callC]],
          [102n, [payD, callD]],
        ]),
      ),
    )

    const pledges = await fetchPledges(CAMPAIGN, VAULT)
    expect(pledges.map((p) => [p.backer, p.amount, p.txidHex, p.round])).toStrictEqual([
      [BACKER_A, 3_000_000n, expect.any(String), 100n],
      [BACKER_B, 1_000_000n, expect.any(String), 100n],
      [BACKER_A, 2_000_000n, expect.any(String), 101n],
      [BACKER_B, 4_000_000n, expect.any(String), 102n],
    ])
    // TxIDs come from the paired payments (base32 → hex), not from the app calls.
    expect(pledges[0]?.txidHex).not.toStrictEqual(pledges[2]?.txidHex)
  })

  it('bounds concurrent block lookups', async () => {
    const calls: unknown[] = []
    const blocks = new Map<bigint, unknown[]>()
    for (let index = 0; index < 40; index++) {
      const round = 100n + BigInt(index)
      const group = new Uint8Array([index])
      const pay = payment('A'.repeat(52), BACKER_A, VAULT, 1_000_000n, group)
      const call = pledgeCall('B'.repeat(52), BACKER_A, round, { group })
      calls.push(call)
      blocks.set(round, [pay, call])
    }
    indexerMock.searchForTransactions.mockImplementation(searchMock(new Map([[CAMPAIGN, [calls]]])))
    let active = 0
    let peak = 0
    indexerMock.lookupBlock.mockImplementation((round: number | bigint) => ({
      do: async () => {
        active += 1
        peak = Math.max(peak, active)
        await Promise.resolve()
        active -= 1
        return { transactions: blocks.get(BigInt(round)) ?? [] }
      },
    }))

    const pledges = await fetchPledges(CAMPAIGN, VAULT)

    expect(pledges).toHaveLength(40)
    expect(peak).toBeGreaterThan(1)
    expect(peak).toBeLessThanOrEqual(16)
  })

  it('ignores non-pledge calls', async () => {
    const claim = appCall('ZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZZ', BACKER_A, 100n, [hexToBytes(SELECTOR.claim)])
    indexerMock.searchForTransactions.mockImplementation(searchMock(new Map([[CAMPAIGN, [[claim]]]])))
    indexerMock.lookupBlock.mockImplementation(blockMock(new Map([[100n, [claim]]])))

    expect(await fetchPledges(CAMPAIGN, VAULT)).toStrictEqual([])
  })

  it('ignores pledge calls that target another app or are not NoOp', async () => {
    const group = hexToBytes('a1')
    const pay = payment('A'.repeat(52), BACKER_A, VAULT, 1_000_000n, group)
    const legit = pledgeCall('M'.repeat(52), BACKER_A, 100n, { group })
    const foreignApp = pledgeCall('F'.repeat(52), BACKER_A, 100n, { appId: 999n })
    const clearState = pledgeCall('C'.repeat(52), BACKER_A, 100n, { onCompletion: 'clear' })
    indexerMock.searchForTransactions.mockImplementation(searchMock(new Map([[CAMPAIGN, [[foreignApp, clearState, legit]]]])))
    indexerMock.lookupBlock.mockImplementation(blockMock(new Map([[100n, [pay, legit]]])))

    const pledges = await fetchPledges(CAMPAIGN, VAULT)
    expect(pledges.map((p) => [p.backer, p.amount])).toStrictEqual([[BACKER_A, 1_000_000n]])
  })

  it('logs the replay page and block counts', async () => {
    const { debug } = loggerMock
    setSdkLogger(loggerMock)
    const group = hexToBytes('a1')
    const payA = payment('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', BACKER_A, VAULT, 3_000_000n, group)
    const callA = pledgeCall('MMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMM', BACKER_A, 100n, { group })
    indexerMock.searchForTransactions.mockImplementation(searchMock(new Map([[CAMPAIGN, [[callA]]]])))
    indexerMock.lookupBlock.mockImplementation(blockMock(new Map([[100n, [payA, callA]]])))

    await fetchPledges(CAMPAIGN, VAULT)
    expect(debug).toHaveBeenCalledWith('indexer.replay', { campaignId: '42', pages: 1, blocks: 1 })
    const readLog = debug.mock.calls.find(([event]) => event === 'pledges.read')?.[1]
    expect(readLog).toMatchObject({ campaignId: '42', count: 1 })
    expect(readLog?.durationMs).toStrictEqual(expect.any(Number))
  })

  it('throws when the transaction before a pledge is not its own grouped payment', async () => {
    const group = hexToBytes('a1')
    const callA = pledgeCall('MMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMM', BACKER_A, 100n, { group })
    indexerMock.searchForTransactions.mockImplementation(searchMock(new Map([[CAMPAIGN, [[callA]]]])))
    indexerMock.lookupBlock.mockImplementation(
      blockMock(new Map([[100n, [payment('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', BACKER_B, VAULT, 9n, group), callA]]])),
    )

    await expect(fetchPledges(CAMPAIGN, VAULT)).rejects.toThrow(/no paired payment/u)
  })

  const pledgeGroupCall = (group?: Uint8Array) => ({
    id: 'M'.repeat(52),
    sender: BACKER_A,
    confirmedRound: 100n,
    group,
    applicationTransaction: { applicationId: CAMPAIGN, onCompletion: 'noop', applicationArgs: [hexToBytes(SELECTOR.pledge)] },
  })
  const groupedPayment = {
    id: 'A'.repeat(52),
    sender: BACKER_A,
    group: hexToBytes('a1'),
    paymentTransaction: { amount: 1n, receiver: VAULT },
  }
  // Each row places the listed transactions before the pledge call; the call group overrides the pledge's own group.
  const unpaired: [string, Uint8Array | undefined, unknown[]][] = [
    ['no preceding transaction', groupedPayment.group, []],
    ['a payment without an id', groupedPayment.group, [{ ...groupedPayment, id: undefined }]],
    ['a payment from another sender', groupedPayment.group, [{ ...groupedPayment, sender: BACKER_B }]],
    ['a non-payment', groupedPayment.group, [{ ...groupedPayment, paymentTransaction: undefined }]],
    [
      'a payment to another receiver',
      groupedPayment.group,
      [{ ...groupedPayment, paymentTransaction: { amount: 1n, receiver: BACKER_B } }],
    ],
    ['a zero-amount payment', groupedPayment.group, [{ ...groupedPayment, paymentTransaction: { amount: 0n, receiver: VAULT } }]],
    ['a call outside any group', undefined, [groupedPayment]],
    ['a payment outside any group', groupedPayment.group, [{ ...groupedPayment, group: undefined }]],
    ['a payment from another group', groupedPayment.group, [{ ...groupedPayment, group: hexToBytes('b2') }]],
  ]
  it.each(unpaired)('rejects an unpaired pledge: %s', async (_label, callGroup, predecessors) => {
    const call = pledgeGroupCall(callGroup)
    indexerMock.searchForTransactions.mockImplementation(searchMock(new Map([[CAMPAIGN, [[call]]]])))
    indexerMock.lookupBlock.mockImplementation(blockMock(new Map([[100n, [...predecessors, call]]])))

    await expect(fetchPledges(CAMPAIGN, VAULT)).rejects.toThrow(/no paired payment/u)
  })

  it('throws for id-less calls missing from their round block', async () => {
    const noId = (sender: string) => ({
      sender,
      confirmedRound: 100n,
      applicationTransaction: { applicationId: CAMPAIGN, onCompletion: 'noop', applicationArgs: [hexToBytes(SELECTOR.pledge)] },
    })
    indexerMock.searchForTransactions.mockImplementation(searchMock(new Map([[CAMPAIGN, [[noId(BACKER_A), noId(BACKER_B)]]]])))
    indexerMock.lookupBlock.mockImplementation(blockMock(new Map([[100n, []]])))

    await expect(fetchPledges(CAMPAIGN, VAULT)).rejects.toThrow(/not found in its round block/u)
  })

  it('sorts later rounds arriving first back into chain order', async () => {
    const groupA = hexToBytes('a1')
    const groupB = hexToBytes('b2')
    const payB = payment('BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB', BACKER_B, VAULT, 1_000_000n, groupB)
    const callB = pledgeCall('NNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNN', BACKER_B, 102n, { group: groupB })
    const payA = payment('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', BACKER_A, VAULT, 3_000_000n, groupA)
    const callA = pledgeCall('MMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMM', BACKER_A, 100n, { group: groupA })
    indexerMock.searchForTransactions.mockImplementation(searchMock(new Map([[CAMPAIGN, [[callB], [callA]]]])))
    indexerMock.lookupBlock.mockImplementation(
      blockMock(
        new Map([
          [102n, [payB, callB]],
          [100n, [payA, callA]],
        ]),
      ),
    )

    const pledges = await fetchPledges(CAMPAIGN, VAULT)
    expect(pledges.map((p) => [p.backer, p.round])).toStrictEqual([
      [BACKER_A, 100n],
      [BACKER_B, 102n],
    ])
  })

  it('keeps chain order when block indexes decrease across rounds', async () => {
    const groupA = hexToBytes('a1')
    const groupB = hexToBytes('b2')
    const payA = payment('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', BACKER_A, VAULT, 3_000_000n, groupA)
    const callA = pledgeCall('MMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMM', BACKER_A, 100n, { group: groupA })
    const fillers = Array.from({ length: 9 }, (_, index) =>
      appCall(`FILLER${index.toString()}`, BACKER_B, 100n, [hexToBytes(SELECTOR.claim)]),
    )
    const payB = payment('BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB', BACKER_B, VAULT, 1_000_000n, groupB)
    const callB = pledgeCall('NNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNN', BACKER_B, 101n, { group: groupB })
    indexerMock.searchForTransactions.mockImplementation(searchMock(new Map([[CAMPAIGN, [[callB], [callA]]]])))
    indexerMock.lookupBlock.mockImplementation(
      blockMock(
        new Map([
          [100n, [...fillers, payA, callA]],
          [101n, [payB, callB]],
        ]),
      ),
    )

    const pledges = await fetchPledges(CAMPAIGN, VAULT)
    expect(pledges.map((p) => [p.backer, p.round])).toStrictEqual([
      [BACKER_A, 100n],
      [BACKER_B, 101n],
    ])
  })

  it('throws when a call has no id to locate with', async () => {
    const group = hexToBytes('a1')
    const callA = pledgeCall('MMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMM', BACKER_A, 100n, { group })
    const payA = payment('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', BACKER_A, VAULT, 3_000_000n, group)
    const noIdCall = {
      sender: BACKER_A,
      confirmedRound: 100n,
      applicationTransaction: { applicationId: CAMPAIGN, onCompletion: 'noop', applicationArgs: [hexToBytes(SELECTOR.pledge)] },
    }
    indexerMock.searchForTransactions.mockImplementation(searchMock(new Map([[CAMPAIGN, [[callA, noIdCall]]]])))
    indexerMock.lookupBlock.mockImplementation(blockMock(new Map([[100n, [payA, callA]]])))

    await expect(fetchPledges(CAMPAIGN, VAULT)).rejects.toThrow(/not found in its round block/u)
  })

  it('throws when a pledge call is missing from its round block', async () => {
    const callA = pledgeCall('MMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMM', BACKER_A, 100n)
    indexerMock.searchForTransactions.mockImplementation(searchMock(new Map([[CAMPAIGN, [[callA]]]])))
    // Block response without a transactions key (torn read): treated as empty, so the call is missing.
    indexerMock.lookupBlock.mockImplementation(() => ({
      do: () => Promise.resolve({}),
    }))

    await expect(fetchPledges(CAMPAIGN, VAULT)).rejects.toThrow(/not found in its round block/u)
  })

  it('retries transient block lookup failures during pledge replay', async () => {
    vi.useFakeTimers()
    try {
      const group = hexToBytes('a1')
      const pay = payment('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', BACKER_A, VAULT, 3_000_000n, group)
      const call = pledgeCall('MMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMM', BACKER_A, 100n, { group })
      indexerMock.searchForTransactions.mockImplementation(searchMock(new Map([[CAMPAIGN, [[call]]]])))
      let attempts = 0
      indexerMock.lookupBlock.mockImplementation(() => ({
        do: () => {
          attempts += 1
          if (attempts === 1) return Promise.reject(Object.assign(new Error('service unavailable'), { status: 503 }))
          return Promise.resolve({ transactions: [pay, call] })
        },
      }))

      const promise = fetchPledges(CAMPAIGN, VAULT)
      await vi.runAllTimersAsync()
      const pledges = await promise

      expect(attempts).toBe(2)
      expect(pledges).toHaveLength(1)
      expect(pledges[0]?.amount).toBe(3_000_000n)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('fetchSpends', () => {
  it('collects campaign and vault spends for this campaign only', async () => {
    const cancel = spendCall('PPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPP', BACKER_A, 100n, SELECTOR.cancel, 2n)
    const refund = spendCall('QQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQ', BACKER_B, 101n, SELECTOR.refund, 0n)
    const vaultOurs = vaultRefundCall('RRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRR', BACKER_A, 102n, CAMPAIGN, 1n)
    const vaultTheirs = vaultRefundCall('SSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSS', BACKER_A, 102n, 999n, 5n)
    const credit = appCall('TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT', BACKER_A, 100n, [hexToBytes(SELECTOR.credit)], {
      appId: VAULT_ID,
    })
    indexerMock.searchForTransactions.mockImplementation(
      searchMock(
        new Map([
          [CAMPAIGN, [[cancel, refund]]],
          [VAULT_ID, [[vaultOurs, vaultTheirs, credit]]],
        ]),
      ),
    )

    expect(await fetchSpends(CAMPAIGN, VAULT_ID)).toStrictEqual([{ position: 2 }, { position: 0 }, { position: 1 }])
  })

  it('ignores spend calls that target another app or are not NoOp', async () => {
    const foreignCancel = spendCall('P'.repeat(52), BACKER_A, 100n, SELECTOR.cancel, 2n, { appId: 999n })
    const clearRefund = spendCall('Q'.repeat(52), BACKER_A, 100n, SELECTOR.refund, 0n, { onCompletion: 'clear' })
    const foreignVaultRefund = vaultRefundCall('R'.repeat(52), BACKER_A, 102n, CAMPAIGN, 1n, { appId: 999n })
    const clearVaultRefund = vaultRefundCall('S'.repeat(52), BACKER_A, 102n, CAMPAIGN, 4n, { onCompletion: 'clear' })
    const noArgs = {
      id: 'T'.repeat(52),
      sender: BACKER_A,
      confirmedRound: 100n,
      applicationTransaction: { applicationId: CAMPAIGN, onCompletion: 'noop' },
    }
    const shortArgs = appCall('U'.repeat(52), BACKER_A, 100n, [new Uint8Array([1, 2])])
    indexerMock.searchForTransactions.mockImplementation(
      searchMock(new Map([[CAMPAIGN, [[foreignCancel, clearRefund, foreignVaultRefund, clearVaultRefund, noArgs, shortArgs]]]])),
    )

    expect(await fetchSpends(CAMPAIGN, VAULT_ID)).toStrictEqual([])
  })

  it('ignores foreign-app vault refund calls, including the short-args attack', async () => {
    const attack = {
      id: 'A'.repeat(52),
      sender: BACKER_A,
      confirmedRound: 100n,
      applicationTransaction: { applicationId: 999n, onCompletion: 'noop', applicationArgs: [hexToBytes(SELECTOR.vaultRefund)] },
    }
    const cancel = spendCall('P'.repeat(52), BACKER_A, 100n, SELECTOR.cancel, 2n)
    const fromVault = vaultRefundCall('R'.repeat(52), BACKER_A, 105n, CAMPAIGN, 1n)
    indexerMock.searchForTransactions.mockImplementation(
      searchMock(
        new Map([
          [CAMPAIGN, [[cancel]]],
          [VAULT_ID, [[attack, fromVault]]],
        ]),
      ),
    )

    expect(await fetchSpends(CAMPAIGN, VAULT_ID)).toStrictEqual([{ position: 2 }, { position: 1 }])
  })

  it('throws and logs when a matched spend has no position', async () => {
    const { warn } = loggerMock
    setSdkLogger(loggerMock)
    const shortCancel = appCall('IIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIII', BACKER_A, 100n, [hexToBytes(SELECTOR.cancel)])
    indexerMock.searchForTransactions.mockImplementation(searchMock(new Map([[CAMPAIGN, [[shortCancel]]]])))

    await expect(fetchSpends(CAMPAIGN, VAULT_ID)).rejects.toThrow(/short args/u)
    expect(warn).toHaveBeenCalledWith('replay.invalid', { campaignId: '42', selector: SELECTOR.cancel, reason: 'short-args' })
  })

  it('throws and logs when a matched position is not eight bytes', async () => {
    const { warn } = loggerMock
    setSdkLogger(loggerMock)
    const shortRefund = appCall('IIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIII', BACKER_A, 100n, [
      hexToBytes(SELECTOR.refund),
      new Uint8Array([1, 2, 3, 4]),
    ])
    indexerMock.searchForTransactions.mockImplementation(searchMock(new Map([[CAMPAIGN, [[shortRefund]]]])))

    await expect(fetchSpends(CAMPAIGN, VAULT_ID)).rejects.toThrow(/bad uint64 length/u)
    expect(warn).toHaveBeenCalledWith('replay.invalid', { campaignId: '42', selector: SELECTOR.refund, reason: 'short-args' })
  })

  it('throws and logs when a matched vault refund has no position', async () => {
    const { warn } = loggerMock
    setSdkLogger(loggerMock)
    const shortVault = appCall(
      'JJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJ',
      BACKER_A,
      102n,
      [hexToBytes(SELECTOR.vaultRefund), new Uint8Array([0, 0, 0, 0, 0, 0, 0, 42])],
      { appId: VAULT_ID },
    )
    indexerMock.searchForTransactions.mockImplementation(searchMock(new Map([[CAMPAIGN, [[shortVault]]]])))

    await expect(fetchSpends(CAMPAIGN, VAULT_ID)).rejects.toThrow(/short args/u)
    expect(warn).toHaveBeenCalledWith('replay.invalid', {
      campaignId: '42',
      selector: SELECTOR.vaultRefund,
      reason: 'short-args',
    })
  })

  it('logs the replay page counts including the vault fallback', async () => {
    const { debug } = loggerMock
    setSdkLogger(loggerMock)
    const cancel = spendCall('PPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPP', BACKER_A, 100n, SELECTOR.cancel, 2n)
    const fromVault = vaultRefundCall('RRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRR', BACKER_A, 105n, CAMPAIGN, 1n)
    indexerMock.searchForTransactions.mockImplementation(
      searchMock(
        new Map([
          [CAMPAIGN, [[cancel]]],
          [VAULT_ID, [[fromVault]]],
        ]),
      ),
    )

    await fetchSpends(CAMPAIGN, VAULT_ID)
    expect(debug).toHaveBeenCalledWith('indexer.replay', { campaignId: '42', pages: 2, blocks: 0 })
    const readLog = debug.mock.calls.find(([event]) => event === 'spends.read')?.[1]
    expect(readLog).toMatchObject({ campaignId: '42', count: 2 })
    expect(readLog?.durationMs).toStrictEqual(expect.any(Number))
  })

  it('finds a vault refund from the campaign query without the vault fallback', async () => {
    const fromCampaign = vaultRefundCall('R'.repeat(52), BACKER_A, 102n, CAMPAIGN, 1n)
    const fromOtherCampaign = vaultRefundCall('T'.repeat(52), BACKER_A, 102n, 999n, 5n)
    const fromVault = vaultRefundCall('S'.repeat(52), BACKER_A, 103n, CAMPAIGN, 9n)
    indexerMock.searchForTransactions.mockImplementation(
      searchMock(
        new Map([
          [CAMPAIGN, [[fromCampaign, fromOtherCampaign]]],
          [VAULT_ID, [[fromVault]]],
        ]),
      ),
    )

    expect(await fetchSpends(CAMPAIGN, VAULT_ID, { vaultFallback: false })).toStrictEqual([{ position: 1 }])
    expect(minRoundMock).not.toHaveBeenCalled()
  })

  it('bounds the vault fallback at the campaign’s first confirmed round', async () => {
    const late = spendCall('P'.repeat(52), BACKER_A, 120n, SELECTOR.cancel, 2n)
    const early = spendCall('Q'.repeat(52), BACKER_B, 104n, SELECTOR.refund, 0n)
    const fromVault = vaultRefundCall('R'.repeat(52), BACKER_A, 105n, CAMPAIGN, 1n)
    indexerMock.searchForTransactions.mockImplementation(
      searchMock(
        new Map([
          [CAMPAIGN, [[late, early]]],
          [VAULT_ID, [[fromVault]]],
        ]),
      ),
    )

    expect(await fetchSpends(CAMPAIGN, VAULT_ID)).toStrictEqual([{ position: 2 }, { position: 0 }, { position: 1 }])
    expect(minRoundMock).toHaveBeenCalledWith(104n)
  })

  it('dedupes a vault refund seen in both queries', async () => {
    const refund = vaultRefundCall('R'.repeat(52), BACKER_A, 102n, CAMPAIGN, 1n)
    indexerMock.searchForTransactions.mockImplementation(
      searchMock(
        new Map([
          [CAMPAIGN, [[refund]]],
          [VAULT_ID, [[refund]]],
        ]),
      ),
    )

    expect(await fetchSpends(CAMPAIGN, VAULT_ID)).toStrictEqual([{ position: 1 }])
  })

  it('skips the vault fallback when the campaign has no confirmed calls', async () => {
    const noRound = {
      sender: BACKER_A,
      applicationTransaction: { applicationId: CAMPAIGN, onCompletion: 'noop', applicationArgs: [hexToBytes(SELECTOR.claim)] },
    }
    const fromVault = vaultRefundCall('R'.repeat(52), BACKER_A, 102n, CAMPAIGN, 1n)
    indexerMock.searchForTransactions.mockImplementation(
      searchMock(
        new Map([
          [CAMPAIGN, [[noRound]]],
          [VAULT_ID, [[fromVault]]],
        ]),
      ),
    )

    expect(await fetchSpends(CAMPAIGN, VAULT_ID)).toStrictEqual([])
    expect(minRoundMock).not.toHaveBeenCalled()
  })
})

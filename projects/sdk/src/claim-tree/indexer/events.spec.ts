import { hexToBytes } from 'algosdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SdkLogger } from '../../runtime/log.js'
import { setSdkLogger } from '../../runtime/log.js'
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

afterEach(() => {
  setSdkLogger(undefined)
})

describe('fetchPledges', () => {
  it('pairs each pledge with its group payment across rounds, in chain order', async () => {
    // Block 100 exercises every scan-skip branch before the match: wrong sender, app call, wrong receiver, zero amount, and a full match without id.
    const decoySender = payment('BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB', BACKER_B, VAULT, 9n)
    const decoyApp = appCall('TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT', BACKER_A, 100n, [hexToBytes(SELECTOR.claim)])
    const decoyReceiver = {
      id: 'UUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUU',
      sender: BACKER_A,
      paymentTransaction: { amount: 9n, receiver: BACKER_B },
    }
    const decoyZero = {
      id: 'VVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVVV',
      sender: BACKER_A,
      paymentTransaction: { amount: 0n, receiver: VAULT },
    }
    const decoyNoId = { sender: BACKER_A, paymentTransaction: { amount: 9n, receiver: VAULT } }
    const payA = payment('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', BACKER_A, VAULT, 3_000_000n)
    const callA = pledgeCall('MMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMM', BACKER_A, 100n)
    const payB = payment('BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB', BACKER_B, VAULT, 1_000_000n)
    const callB = pledgeCall('NNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNN', BACKER_B, 100n)
    const payC = payment('CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC', BACKER_A, VAULT, 2_000_000n)
    const callC = pledgeCall('OOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOOO', BACKER_A, 101n)
    const payD = payment('DDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD', BACKER_B, VAULT, 4_000_000n)
    const callD = pledgeCall('FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF', BACKER_B, 102n)
    const noRoundCall = {
      sender: BACKER_A,
      applicationTransaction: { applicationArgs: [hexToBytes(SELECTOR.pledge)] },
    }
    const noArgsCall = {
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
              [callA, callB, noRoundCall, noArgsCall],
            ],
          ],
        ]),
      ),
    )
    indexerMock.lookupBlock.mockImplementation(
      blockMock(
        new Map([
          // Scan skips backwards from callA: id-less match, zero amount, wrong receiver, app call, wrong sender - the interleaving only exercises the skip branches.
          [100n, [payA, decoySender, decoyApp, decoyReceiver, decoyZero, decoyNoId, callA, payB, callB]],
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
      const pay = payment('A'.repeat(52), BACKER_A, VAULT, 1_000_000n)
      const call = pledgeCall('B'.repeat(52), BACKER_A, round)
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

  it('logs the replay page and block counts', async () => {
    const debug = vi.fn<SdkLogger['debug']>()
    setSdkLogger({
      debug,
      info: vi.fn<SdkLogger['info']>(),
      warn: vi.fn<SdkLogger['warn']>(),
      error: vi.fn<SdkLogger['error']>(),
    })
    const payA = payment('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', BACKER_A, VAULT, 3_000_000n)
    const callA = pledgeCall('MMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMM', BACKER_A, 100n)
    indexerMock.searchForTransactions.mockImplementation(searchMock(new Map([[CAMPAIGN, [[callA]]]])))
    indexerMock.lookupBlock.mockImplementation(blockMock(new Map([[100n, [payA, callA]]])))

    await fetchPledges(CAMPAIGN, VAULT)
    expect(debug).toHaveBeenCalledWith('indexer.replay', { campaignId: '42', pages: 1, blocks: 1 })
  })

  it('throws when a pledge has no pairable payment', async () => {
    const callA = pledgeCall('MMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMM', BACKER_A, 100n)
    indexerMock.searchForTransactions.mockImplementation(searchMock(new Map([[CAMPAIGN, [[callA]]]])))
    indexerMock.lookupBlock.mockImplementation(
      blockMock(new Map([[100n, [{ sender: BACKER_B, paymentTransaction: { amount: 9n, receiver: VAULT } }, callA]]])),
    )

    await expect(fetchPledges(CAMPAIGN, VAULT)).rejects.toThrow(/no paired payment/u)
  })

  it('throws for id-less calls missing from their round block', async () => {
    const noId = (sender: string) => ({
      sender,
      confirmedRound: 100n,
      applicationTransaction: { applicationArgs: [hexToBytes(SELECTOR.pledge)] },
    })
    indexerMock.searchForTransactions.mockImplementation(searchMock(new Map([[CAMPAIGN, [[noId(BACKER_A), noId(BACKER_B)]]]])))
    indexerMock.lookupBlock.mockImplementation(blockMock(new Map([[100n, []]])))

    await expect(fetchPledges(CAMPAIGN, VAULT)).rejects.toThrow(/not found in its round block/u)
  })

  it('sorts later rounds arriving first back into chain order', async () => {
    const payB = payment('BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB', BACKER_B, VAULT, 1_000_000n)
    const callB = pledgeCall('NNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNN', BACKER_B, 102n)
    const payA = payment('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', BACKER_A, VAULT, 3_000_000n)
    const callA = pledgeCall('MMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMM', BACKER_A, 100n)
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
    const payA = payment('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', BACKER_A, VAULT, 3_000_000n)
    const callA = pledgeCall('MMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMM', BACKER_A, 100n)
    const fillers = Array.from({ length: 9 }, (_, index) =>
      appCall(`FILLER${index.toString()}`, BACKER_B, 100n, [hexToBytes(SELECTOR.claim)]),
    )
    const payB = payment('BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB', BACKER_B, VAULT, 1_000_000n)
    const callB = pledgeCall('NNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNNN', BACKER_B, 101n)
    indexerMock.searchForTransactions.mockImplementation(searchMock(new Map([[CAMPAIGN, [[callB], [callA]]]])))
    indexerMock.lookupBlock.mockImplementation(
      blockMock(
        new Map([
          [100n, [payA, ...fillers, callA]],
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
    const callA = pledgeCall('MMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMMM', BACKER_A, 100n)
    const payA = payment('AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', BACKER_A, VAULT, 3_000_000n)
    const noIdCall = {
      sender: BACKER_A,
      confirmedRound: 100n,
      applicationTransaction: { applicationArgs: [hexToBytes(SELECTOR.pledge)] },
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
})

describe('fetchSpends', () => {
  it('collects campaign and vault spends for this campaign only', async () => {
    const cancel = spendCall('PPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPPP', BACKER_A, 100n, SELECTOR.cancel, 2n)
    const refund = spendCall('QQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQ', BACKER_B, 101n, SELECTOR.refund, 0n)
    const vaultOurs = vaultRefundCall('RRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRR', BACKER_A, 102n, CAMPAIGN, 1n)
    const vaultTheirs = vaultRefundCall('SSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSSS', BACKER_A, 102n, 999n, 5n)
    const credit = appCall('TTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTTT', BACKER_A, 100n, [hexToBytes(SELECTOR.credit)])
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

  it('throws and logs when a matched spend has no position', async () => {
    const warn = vi.fn<SdkLogger['warn']>()
    setSdkLogger({
      debug: vi.fn<SdkLogger['debug']>(),
      info: vi.fn<SdkLogger['info']>(),
      warn,
      error: vi.fn<SdkLogger['error']>(),
    })
    const shortCancel = appCall('IIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIII', BACKER_A, 100n, [hexToBytes(SELECTOR.cancel)])
    indexerMock.searchForTransactions.mockImplementation(searchMock(new Map([[CAMPAIGN, [[shortCancel]]]])))

    await expect(fetchSpends(CAMPAIGN, VAULT_ID)).rejects.toThrow(/short args/u)
    expect(warn).toHaveBeenCalledWith('replay.invalid', { campaignId: '42', selector: SELECTOR.cancel, reason: 'short-args' })
  })

  it('throws and logs when a matched position is not eight bytes', async () => {
    const warn = vi.fn<SdkLogger['warn']>()
    setSdkLogger({
      debug: vi.fn<SdkLogger['debug']>(),
      info: vi.fn<SdkLogger['info']>(),
      warn,
      error: vi.fn<SdkLogger['error']>(),
    })
    const shortRefund = appCall('IIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIIII', BACKER_A, 100n, [
      hexToBytes(SELECTOR.refund),
      new Uint8Array([1, 2, 3, 4]),
    ])
    indexerMock.searchForTransactions.mockImplementation(searchMock(new Map([[CAMPAIGN, [[shortRefund]]]])))

    await expect(fetchSpends(CAMPAIGN, VAULT_ID)).rejects.toThrow(/bad uint64 length/u)
    expect(warn).toHaveBeenCalledWith('replay.invalid', { campaignId: '42', selector: SELECTOR.refund, reason: 'short-args' })
  })

  it('throws and logs when a matched vault refund has no position', async () => {
    const warn = vi.fn<SdkLogger['warn']>()
    setSdkLogger({
      debug: vi.fn<SdkLogger['debug']>(),
      info: vi.fn<SdkLogger['info']>(),
      warn,
      error: vi.fn<SdkLogger['error']>(),
    })
    const shortVault = appCall('JJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJJ', BACKER_A, 102n, [
      hexToBytes(SELECTOR.vaultRefund),
      new Uint8Array([0, 0, 0, 0, 0, 0, 0, 42]),
    ])
    indexerMock.searchForTransactions.mockImplementation(searchMock(new Map([[CAMPAIGN, [[shortVault]]]])))

    await expect(fetchSpends(CAMPAIGN, VAULT_ID)).rejects.toThrow(/short args/u)
    expect(warn).toHaveBeenCalledWith('replay.invalid', {
      campaignId: '42',
      selector: SELECTOR.vaultRefund,
      reason: 'short-args',
    })
  })

  it('logs the replay page counts including the vault fallback', async () => {
    const debug = vi.fn<SdkLogger['debug']>()
    setSdkLogger({
      debug,
      info: vi.fn<SdkLogger['info']>(),
      warn: vi.fn<SdkLogger['warn']>(),
      error: vi.fn<SdkLogger['error']>(),
    })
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
    const noRound = { sender: BACKER_A, applicationTransaction: { applicationArgs: [hexToBytes(SELECTOR.claim)] } }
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

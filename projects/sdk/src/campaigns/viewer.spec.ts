import { encodeAddress, getApplicationAddress, hexToBytes } from 'algosdk'
import { describe, expect, it } from 'vitest'
import { u64be } from '../chain/bytes.js'
import { SELECTOR_CANCEL, SELECTOR_PLEDGE, SELECTOR_VAULT_CREDIT, SELECTOR_VAULT_REFUND } from '../chain/selectors.js'
import { clearTreeCache, fetchMyLeaves } from '../claim-tree/index.js'
import { setSdkLogger } from '../runtime/log.js'
import type { TransactionPage, TransactionQuery } from '../test/chain.js'
import { fakeAlgorand, transactionSearch } from '../test/chain.js'
import { loggerMock } from '../test/logger.js'
import { configureTestSdk } from '../test/sdk.js'
import { fetchMyPledgeTotal, fetchMyPledges } from './index.js'

const VIEWER = encodeAddress(new Uint8Array(32).fill(1))
const OTHER_BACKER = encodeAddress(new Uint8Array(32).fill(2))
const VAULT_ID = 2002n
const VAULT = getApplicationAddress(VAULT_ID).toString()
const OPEN_ID = 42n
const FUNDED_ID = 43n
const FAILED_ID = 44n
const DELETED_ID = 45n
const CANCELLED_ID = 46n
const UNRELATED_ID = 999n

const TXID_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

interface FakeTxn {
  id?: string
  sender?: string
  confirmedRound?: bigint
  group?: Uint8Array
  applicationTransaction?: {
    applicationId?: bigint
    onCompletion?: string
    applicationArgs?: Uint8Array[]
  }
  paymentTransaction?: { amount: bigint; receiver: string }
}

interface World {
  queries: TransactionQuery[]
}

function txid(prefix: string, index: number): string {
  return `${prefix.repeat(50)}${TXID_ALPHABET.charAt(Math.floor(index / 32) % 32)}${TXID_ALPHABET.charAt(index % 32)}`
}

function appCall(
  id: string,
  sender: string,
  round: bigint,
  appId: bigint,
  selector: string,
  args: Uint8Array[] = [],
  options: { onCompletion?: string; group?: Uint8Array } = {},
): FakeTxn {
  return {
    id,
    sender,
    confirmedRound: round,
    ...(options.group === undefined ? {} : { group: options.group }),
    applicationTransaction: {
      applicationId: appId,
      onCompletion: options.onCompletion ?? 'noop',
      applicationArgs: [hexToBytes(selector), ...args],
    },
  }
}

function payment(id: string, sender: string, amount: bigint, group: Uint8Array): FakeTxn {
  return { id, sender, group, paymentTransaction: { amount, receiver: VAULT } }
}

function creditCall(id: string, sender: string, round: bigint, campaignId: bigint, amount: bigint): FakeTxn {
  return appCall(id, sender, round, VAULT_ID, SELECTOR_VAULT_CREDIT, [u64be(campaignId), u64be(amount)])
}

function refundCall(id: string, sender: string, round: bigint, campaignId: bigint, position: bigint): FakeTxn {
  return appCall(id, sender, round, VAULT_ID, SELECTOR_VAULT_REFUND, [
    u64be(campaignId),
    u64be(position),
    u64be(1n),
    new Uint8Array(32),
    new Uint8Array(),
  ])
}

function cancelCall(id: string, sender: string, round: bigint, campaignId: bigint, position: bigint): FakeTxn {
  return appCall(id, sender, round, campaignId, SELECTOR_CANCEL, [u64be(position), u64be(1n), new Uint8Array(32), new Uint8Array()])
}

function setupWorld(): World {
  let seq = 0
  const nextTxid = (): string => {
    seq += 1
    return txid('A', seq)
  }
  let nextRound = 100n
  const blocks = new Map<bigint, FakeTxn[]>()
  const campaignCalls = new Map<bigint, FakeTxn[]>()
  const vaultCalls: FakeTxn[] = []
  const addPledge = (campaignId: bigint, backer: string, amount: bigint): { credit: FakeTxn } => {
    const round = nextRound
    nextRound += 1n
    const group = new Uint8Array([Number(round % 256n)])
    const pay = payment(nextTxid(), backer, amount, group)
    const call = appCall(nextTxid(), backer, round, campaignId, SELECTOR_PLEDGE, [new Uint8Array()], { group })
    const credit = creditCall(nextTxid(), backer, round, campaignId, amount)
    blocks.set(round, [pay, call])
    campaignCalls.set(campaignId, [...(campaignCalls.get(campaignId) ?? []), call])
    vaultCalls.push(credit)
    return { credit }
  }

  const open = addPledge(OPEN_ID, VIEWER, 1_000_000n)
  addPledge(OPEN_ID, OTHER_BACKER, 9_000_000n)
  const funded = addPledge(FUNDED_ID, VIEWER, 2_000_000n)
  addPledge(FUNDED_ID, VIEWER, 500_000n)
  const failed = addPledge(FAILED_ID, VIEWER, 3_000_000n)
  addPledge(FAILED_ID, VIEWER, 400_000n)
  const failedRefund = refundCall(nextTxid(), VIEWER, nextRound, FAILED_ID, 0n)
  nextRound += 1n
  vaultCalls.push(failedRefund)
  const deleted = addPledge(DELETED_ID, VIEWER, 6_000_000n)
  const cancelled = addPledge(CANCELLED_ID, VIEWER, 700_000n)
  campaignCalls.set(CANCELLED_ID, [...(campaignCalls.get(CANCELLED_ID) ?? []), cancelCall(nextTxid(), VIEWER, nextRound, CANCELLED_ID, 0n)])
  nextRound += 1n
  addPledge(UNRELATED_ID, OTHER_BACKER, 5_000_000n)

  const foreignReference = appCall(nextTxid(), VIEWER, nextRound, OPEN_ID, SELECTOR_CANCEL, [u64be(0n)])
  const page1: FakeTxn[] = [open.credit, funded.credit, failed.credit, cancelled.credit, foreignReference]
  const page2: FakeTxn[] = [deleted.credit, funded.credit, failedRefund]

  const queries: TransactionQuery[] = []
  const responder = (query: TransactionQuery): TransactionPage => {
    if (query.address !== undefined) {
      return query.nextToken === undefined ? { transactions: page1, nextToken: 'page-2' } : { transactions: page2 }
    }
    if (query.applicationID === VAULT_ID) {
      const { minRound } = query
      return { transactions: vaultCalls.filter((call) => (call.confirmedRound ?? 0n) >= (minRound ?? 0n)) }
    }
    return { transactions: campaignCalls.get(query.applicationID ?? 0n) ?? [] }
  }

  configureTestSdk({
    algorand: fakeAlgorand({
      indexer: {
        searchForTransactions: () => transactionSearch(responder, queries),
        lookupBlock: (round: bigint) => ({ do: () => Promise.resolve({ transactions: blocks.get(round) ?? [] }) }),
      },
    }),
    vaultAppId: VAULT_ID,
  })
  clearTreeCache()
  return { queries }
}

describe('fetchMyPledges', () => {
  it('discovers viewer campaigns across history pages and matches per-campaign reads', async () => {
    const world = setupWorld()

    const pledges = await fetchMyPledges(VIEWER)

    expect([...pledges.keys()]).toStrictEqual([OPEN_ID, FUNDED_ID, FAILED_ID, DELETED_ID, CANCELLED_ID])
    expect(pledges.get(OPEN_ID)?.map((leaf) => [leaf.position, leaf.amount])).toStrictEqual([[0, 1_000_000n]])
    expect(pledges.get(FUNDED_ID)?.map((leaf) => [leaf.position, leaf.amount])).toStrictEqual([
      [0, 2_000_000n],
      [1, 500_000n],
    ])
    expect(pledges.get(FAILED_ID)?.map((leaf) => [leaf.position, leaf.amount])).toStrictEqual([[1, 400_000n]])
    expect(pledges.get(DELETED_ID)?.map((leaf) => [leaf.position, leaf.amount])).toStrictEqual([[0, 6_000_000n]])
    expect(pledges.get(CANCELLED_ID)).toStrictEqual([])
    expect(pledges.has(UNRELATED_ID)).toBe(false)

    expect(world.queries.filter((query) => query.address !== undefined)).toStrictEqual([
      { address: VIEWER, addressRole: 'sender', applicationID: VAULT_ID, limit: 1000 },
      { address: VIEWER, addressRole: 'sender', applicationID: VAULT_ID, limit: 1000, nextToken: 'page-2' },
    ])
    const replayQueries = world.queries.filter((query) => query.address === undefined && query.applicationID !== VAULT_ID)
    expect(replayQueries.map((query) => query.applicationID)).toStrictEqual([...pledges.keys()])
    expect(world.queries.some((query) => query.applicationID === UNRELATED_ID)).toBe(false)

    for (const [campaignId, leaves] of pledges) {
      expect(leaves).toStrictEqual(await fetchMyLeaves(campaignId, VIEWER))
      const total = leaves.reduce((sum, leaf) => sum + leaf.amount, 0n)
      expect(total).toStrictEqual(await fetchMyPledgeTotal(campaignId, VIEWER))
    }
  })

  it('logs the discovery summary', async () => {
    const { debug } = loggerMock
    setupWorld()
    setSdkLogger(loggerMock)

    await fetchMyPledges(VIEWER)

    const log = debug.mock.calls.find(([event]) => event === 'my-pledges.read')?.[1]
    expect(log).toMatchObject({ address: VIEWER, campaigns: 5, count: 5 })
    expect(log?.durationMs).toStrictEqual(expect.any(Number))
  })

  it('forwards vault fallback control to each campaign replay', async () => {
    const world = setupWorld()

    const pledges = await fetchMyPledges(VIEWER, { vaultFallback: false })

    expect(pledges.get(FAILED_ID)?.map((leaf) => [leaf.position, leaf.amount])).toStrictEqual([
      [0, 3_000_000n],
      [1, 400_000n],
    ])
    expect(pledges.get(FAILED_ID)).toStrictEqual(await fetchMyLeaves(FAILED_ID, VIEWER, { vaultFallback: false }))
    expect(world.queries.filter((query) => query.applicationID === VAULT_ID && query.minRound !== undefined)).toStrictEqual([])
  })

  it('returns an empty map when the viewer has no vault history', async () => {
    const queries: TransactionQuery[] = []
    configureTestSdk({
      algorand: fakeAlgorand({
        indexer: { searchForTransactions: () => transactionSearch(() => ({ transactions: [] }), queries) },
      }),
      vaultAppId: VAULT_ID,
    })
    clearTreeCache()

    const pledges = await fetchMyPledges(VIEWER)

    expect(pledges.size).toBe(0)
    expect(queries).toHaveLength(1)
  })

  it('ignores unrelated or malformed vault calls', async () => {
    const queries: TransactionQuery[] = []
    const transactions: FakeTxn[] = [
      { id: txid('A', 1), sender: VIEWER, confirmedRound: 10n },
      appCall(txid('A', 2), VIEWER, 10n, UNRELATED_ID, SELECTOR_VAULT_CREDIT, [u64be(OPEN_ID), u64be(1n)]),
      appCall(txid('A', 3), VIEWER, 10n, VAULT_ID, SELECTOR_VAULT_CREDIT, [u64be(OPEN_ID), u64be(1n)], { onCompletion: 'clear' }),
      appCall(txid('A', 4), VIEWER, 10n, VAULT_ID, 'deadbeef', [u64be(OPEN_ID), u64be(1n)]),
      appCall(txid('A', 5), VIEWER, 10n, VAULT_ID, SELECTOR_VAULT_CREDIT),
      appCall(txid('A', 6), VIEWER, 10n, VAULT_ID, SELECTOR_VAULT_CREDIT, [new Uint8Array([1])]),
    ]
    configureTestSdk({
      algorand: fakeAlgorand({
        indexer: {
          searchForTransactions: () => transactionSearch(() => ({ transactions }), queries),
          lookupBlock: () => ({ do: () => Promise.resolve({ transactions: [] }) }),
        },
      }),
      vaultAppId: VAULT_ID,
    })
    clearTreeCache()

    const pledges = await fetchMyPledges(VIEWER)

    expect(pledges.size).toBe(0)
    expect(queries).toHaveLength(1)
    expect(queries[0]).toMatchObject({ address: VIEWER, addressRole: 'sender', applicationID: VAULT_ID, limit: 1000 })
  })
})

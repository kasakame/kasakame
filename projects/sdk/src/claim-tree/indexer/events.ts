import type algosdk from 'algosdk'
import { bytesToHex } from 'algosdk'
import { u64beDecode } from '../../chain/bytes.js'
import { eachPage } from '../../chain/pages.js'
import { read, startRead } from '../../chain/reads.js'
import { SELECTOR_CANCEL, SELECTOR_PLEDGE, SELECTOR_REFUND, SELECTOR_VAULT_REFUND } from '../../chain/selectors.js'
import { EVENTS } from '../../events.js'
import { FETCH_PLEDGES, FETCH_SPENDS } from '../../operations.js'
import { getSdkConfig } from '../../runtime/config.js'
import { logEvent } from '../../runtime/log.js'
import { base32ToBytes } from '../proof.js'
import type { PledgeRecord } from '../tree.js'
import type { ReplayStats } from './cache.js'
import { BLOCK_LOOKUP_CHUNK, appCallCache, blockCache, emptyReplayStats, loadOnce, pledgeCache } from './cache.js'

const SELECTOR_BYTES = 4
const INDEXER_PAGE_LIMIT = 1000

/** A confirmed pledge call with its paired payment, in chain order. */
export interface PledgeEvent extends PledgeRecord {
  /** Confirmed round of the pledge group. */
  round: bigint
}

/** A confirmed spend (cancel, campaign refund, or vault refund): only the position matters for replay. */
export interface SpendEvent {
  /** Nulled position. */
  position: number
}

/** Options for spend replay. */
export interface SpendOptions {
  /** Scan the vault from the campaign's first round for refunds that predate the campaign foreign-app reference; defaults to true. */
  vaultFallback?: boolean
}

/**
 * Method selector (first 4 bytes, hex) of an app call's args.
 *
 * @param args Application args, selector first.
 * @returns The selector hex, or undefined when absent.
 */
function selectorOf(args: Uint8Array[] | undefined): string | undefined {
  const first = args?.[0]
  if (!first || first.length < SELECTOR_BYTES) return undefined
  return bytesToHex(first.subarray(0, SELECTOR_BYTES))
}

/**
 * Whether a call targets the given app with NoOp completion; the indexer also returns foreign-app references.
 *
 * @param call Indexer transaction.
 * @param appId App the call must target.
 * @returns True for a NoOp call to that app.
 */
function isNoOpCallTo(call: algosdk.indexerModels.Transaction, appId: bigint): boolean {
  const appCall = call.applicationTransaction
  return appCall?.applicationId === appId && appCall.onCompletion === 'noop'
}

/**
 * Decode a spend call's uint64 arg, logging `replay.invalid` and throwing when it is missing or malformed.
 *
 * @param campaignId Campaign application id.
 * @param selector Spend method selector.
 * @param raw Encoded arg.
 * @returns The decoded value.
 */
function replayUint64(campaignId: bigint, selector: string, raw: Uint8Array | undefined): bigint {
  if (raw === undefined) {
    logEvent(EVENTS.replayInvalid, { campaignId: campaignId.toString(), selector, reason: 'short-args' })
    throw new Error('spend call has short args')
  }
  try {
    return u64beDecode(raw)
  } catch (error) {
    logEvent(EVENTS.replayInvalid, { campaignId: campaignId.toString(), selector, reason: 'short-args' })
    throw error
  }
}

/**
 * All confirmed app calls to one app, paginated.
 *
 * @param appId Application id.
 * @param stats Replay counters.
 * @param minRound Optional first round; the bounded query is not memoized because the cache key is the app id.
 * @returns Every matching transaction.
 */
async function searchAppCalls(appId: bigint, stats: ReplayStats, minRound?: bigint): Promise<algosdk.indexerModels.Transaction[]> {
  const load = async (): Promise<algosdk.indexerModels.Transaction[]> => {
    const { indexer } = getSdkConfig().algorand.client
    const calls: algosdk.indexerModels.Transaction[] = []
    await eachPage(
      async (nextToken) => {
        let query = indexer.searchForTransactions().applicationID(appId).limit(INDEXER_PAGE_LIMIT)
        if (minRound !== undefined) query = query.minRound(minRound)
        if (nextToken !== undefined) query = query.nextToken(nextToken)
        const { transactions, nextToken: token } = await query.do()
        stats.pages += 1
        return { items: transactions, nextToken: token }
      },
      (transactions) => {
        calls.push(...transactions)
      },
    )
    return calls
  }
  if (minRound !== undefined) return load()
  return loadOnce(appCallCache, appId, load, 'calls', stats)
}

/**
 * The position of a vault refund that names this campaign, or undefined for another app or a short call.
 *
 * @param args Application args (selector, app id, position).
 * @param campaignId Campaign application id.
 * @returns The nulled position, or undefined.
 */
function vaultRefundPosition(args: Uint8Array[] | undefined, campaignId: bigint): number | undefined {
  if (replayUint64(campaignId, SELECTOR_VAULT_REFUND, args?.[1]) !== campaignId) return undefined
  return Number(replayUint64(campaignId, SELECTOR_VAULT_REFUND, args?.[2]))
}

/**
 * The earliest confirmed round among calls.
 *
 * @param calls Confirmed calls.
 * @returns The earliest round, or undefined when none is confirmed.
 */
function earliestRound(calls: algosdk.indexerModels.Transaction[]): bigint | undefined {
  let earliest: bigint | undefined
  for (const call of calls) {
    if (call.confirmedRound === undefined) continue
    if (earliest === undefined || call.confirmedRound < earliest) earliest = call.confirmedRound
  }
  return earliest
}

/** Confirmed round paired with its calls. */
type RoundCalls = [bigint, algosdk.indexerModels.Transaction[]]

/** A round's pledge calls with the round's block. */
interface RoundBlock {
  /** Confirmed round. */
  round: bigint
  /** Pledge calls in the round. */
  roundCalls: algosdk.indexerModels.Transaction[]
  /** The round's block. */
  block: { transactions?: algosdk.indexerModels.Transaction[] }
}

/**
 * Group calls by confirmed round, oldest first; unconfirmed calls are skipped.
 *
 * @param calls Confirmed pledge calls.
 * @returns Round/call pairs in round order.
 */
function callsByRound(calls: algosdk.indexerModels.Transaction[]): RoundCalls[] {
  const byRound = new Map<bigint, algosdk.indexerModels.Transaction[]>()
  for (const call of calls) {
    if (call.confirmedRound === undefined) continue
    const list = byRound.get(call.confirmedRound) ?? []
    list.push(call)
    byRound.set(call.confirmedRound, list)
  }
  return [...byRound.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))
}

/**
 * Load the block for each round, in chunks, preserving round order.
 *
 * @param rounds Round/call pairs.
 * @param indexer Indexer client.
 * @param stats Replay counters.
 * @returns Rounds with their blocks.
 */
async function blocksFor(rounds: RoundCalls[], indexer: algosdk.Indexer, stats: ReplayStats): Promise<RoundBlock[]> {
  const withBlocks: RoundBlock[] = []
  for (let index = 0; index < rounds.length; index += BLOCK_LOOKUP_CHUNK) {
    const chunk = rounds.slice(index, index + BLOCK_LOOKUP_CHUNK)
    withBlocks.push(
      ...(await Promise.all(
        chunk.map(async ([round, roundCalls]) => ({
          round,
          roundCalls,
          block: await loadOnce(
            blockCache,
            round,
            () => {
              stats.blocks += 1
              return indexer.lookupBlock(round).do()
            },
            'block',
            stats,
          ),
        })),
      )),
    )
  }
  return withBlocks
}

/**
 * The pledge's paired payment: the transaction immediately before the call in the same group, from the same sender, to the vault.
 *
 * @param txns Block transactions.
 * @param callIndex Pledge call position in the block.
 * @param call Pledge call.
 * @param vaultAddress Vault app address.
 * @returns The payment id and amount, or undefined.
 */
function pairedPayment(
  txns: algosdk.indexerModels.Transaction[],
  callIndex: number,
  call: algosdk.indexerModels.Transaction,
  vaultAddress: string,
): { id: string; amount: bigint } | undefined {
  const candidate = txns[callIndex - 1]
  if (candidate?.id === undefined) return undefined
  if (candidate.sender !== call.sender) return undefined
  const payFields = candidate.paymentTransaction
  if (payFields?.receiver !== vaultAddress || payFields.amount <= 0n) return undefined
  if (call.group === undefined || candidate.group === undefined) return undefined
  if (bytesToHex(candidate.group) !== bytesToHex(call.group)) return undefined
  return { id: candidate.id, amount: payFields.amount }
}

/**
 * Pledge events for one round's calls, in block order.
 *
 * @param roundBlock Round, its pledge calls, and its block.
 * @param vaultAddress Vault app address.
 * @returns Pledge events for the round.
 */
function roundPledges(roundBlock: RoundBlock, vaultAddress: string): PledgeEvent[] {
  const { round, roundCalls, block } = roundBlock
  const txns = block.transactions ?? []
  const positionOf = new Map<string, number>()
  for (const [index, txn] of txns.entries()) {
    if (txn.id !== undefined) positionOf.set(txn.id, index)
  }
  const ordered = [...roundCalls].sort((a, b) => (positionOf.get(a.id ?? '') ?? 0) - (positionOf.get(b.id ?? '') ?? 0))
  const pledges: PledgeEvent[] = []
  for (const call of ordered) {
    const callIndex = positionOf.get(call.id ?? '')
    // A confirmed call is always in its round's block; absence means a torn indexer read - fail loudly rather than shift later positions.
    if (callIndex === undefined) {
      throw new Error(`pledge call ${call.id ?? 'unknown'} not found in its round block`)
    }
    const payment = pairedPayment(txns, callIndex, call, vaultAddress)
    if (payment === undefined) {
      // An id-less call always fails the block-index check above, so the fallback never fires.
      /* v8 ignore next */
      throw new Error(`pledge call ${call.id ?? 'unknown'} has no paired payment in round ${round.toString()}`)
    }
    pledges.push({ backer: call.sender, amount: payment.amount, txidHex: bytesToHex(base32ToBytes(payment.id)), round })
  }
  return pledges
}

/**
 * Fetch confirmed pledge calls for a campaign, oldest first; each pairs with the nearest preceding caller payment to the vault, and a missing payment throws.
 *
 * @param campaignId Campaign application id.
 * @param vaultAddress Vault app address (the payment receiver).
 * @returns Pledge events in append (position) order.
 */
export async function fetchPledges(campaignId: bigint, vaultAddress: string): Promise<PledgeEvent[]> {
  const readLog = startRead(FETCH_PLEDGES)
  const pledges = await read({ operation: FETCH_PLEDGES, appId: campaignId }, async () => {
    const stats = emptyReplayStats()
    const loaded = await loadPledges(campaignId, vaultAddress, stats)
    logEvent(EVENTS.indexerReplay, { campaignId: campaignId.toString(), pages: stats.pages, blocks: stats.blocks })
    return loaded
  })
  readLog.success({
    campaignId: campaignId.toString(),
    count: pledges.length,
  })
  // Return copies so a caller mutating the list cannot poison the memo.
  return pledges.map((pledge) => ({ ...pledge }))
}

/**
 * Load the pledge events without classification; the public read wraps this call.
 *
 * @param campaignId Campaign application id.
 * @param vaultAddress Vault app address (the payment receiver).
 * @param stats Replay counters.
 * @returns Pledge events in append (position) order.
 */
export function loadPledges(campaignId: bigint, vaultAddress: string, stats: ReplayStats = emptyReplayStats()): Promise<PledgeEvent[]> {
  return loadOnce(
    pledgeCache,
    `${campaignId.toString()}:${vaultAddress}`,
    () => loadPledgesUncached(campaignId, vaultAddress, stats),
    'pledges',
    stats,
  )
}

async function loadPledgesUncached(campaignId: bigint, vaultAddress: string, stats: ReplayStats): Promise<PledgeEvent[]> {
  const { indexer } = getSdkConfig().algorand.client
  const calls = (await searchAppCalls(campaignId, stats)).filter(
    (t) => isNoOpCallTo(t, campaignId) && selectorOf(t.applicationTransaction?.applicationArgs) === SELECTOR_PLEDGE,
  )
  const rounds = await blocksFor(callsByRound(calls), indexer, stats)
  return rounds.flatMap((roundBlock) => roundPledges(roundBlock, vaultAddress))
}

/**
 * Positions spent by a campaign's own calls, including vault refunds that declare the campaign.
 *
 * @param calls Campaign app calls.
 * @param campaignId Campaign application id.
 * @param vaultId Vault application id.
 * @returns Spent positions keyed by position.
 */
function campaignSpendPositions(calls: algosdk.indexerModels.Transaction[], campaignId: bigint, vaultId: bigint): Map<number, SpendEvent> {
  const positions = new Map<number, SpendEvent>()
  for (const call of calls) {
    const args = call.applicationTransaction?.applicationArgs
    const selector = selectorOf(args)
    if (selector === SELECTOR_CANCEL || selector === SELECTOR_REFUND) {
      if (!isNoOpCallTo(call, campaignId)) continue
      const position = Number(replayUint64(campaignId, selector, args?.[1]))
      positions.set(position, { position })
    } else if (selector === SELECTOR_VAULT_REFUND) {
      if (!isNoOpCallTo(call, vaultId)) continue
      const position = vaultRefundPosition(args, campaignId)
      if (position !== undefined) positions.set(position, { position })
    }
  }
  return positions
}

/**
 * Add this campaign's vault refunds to the spent set.
 *
 * @param calls Vault app calls.
 * @param campaignId Campaign application id.
 * @param vaultId Vault application id.
 * @param positions Spent positions to add to.
 */
function addVaultRefunds(
  calls: algosdk.indexerModels.Transaction[],
  campaignId: bigint,
  vaultId: bigint,
  positions: Map<number, SpendEvent>,
): void {
  for (const call of calls) {
    if (!isNoOpCallTo(call, vaultId)) continue
    const args = call.applicationTransaction?.applicationArgs
    if (selectorOf(args) !== SELECTOR_VAULT_REFUND) continue
    const position = vaultRefundPosition(args, campaignId)
    if (position !== undefined) positions.set(position, { position })
  }
}

/**
 * Fetch confirmed spends (campaign cancels/refunds plus vault refunds); only positions matter for replay, so no block reads are needed.
 *
 * @param campaignId Campaign application id.
 * @param vaultId Vault application id.
 * @param options Vault fallback control.
 * @returns Spent positions.
 */
export async function fetchSpends(campaignId: bigint, vaultId: bigint, options: SpendOptions = {}): Promise<SpendEvent[]> {
  const readLog = startRead(FETCH_SPENDS)
  const spends = await read({ operation: FETCH_SPENDS, appId: campaignId }, async () => {
    const stats = emptyReplayStats()
    const loaded = await loadSpends(campaignId, vaultId, options, stats)
    logEvent(EVENTS.indexerReplay, { campaignId: campaignId.toString(), pages: stats.pages, blocks: stats.blocks })
    return loaded
  })
  readLog.success({
    campaignId: campaignId.toString(),
    count: spends.length,
  })
  return spends
}

/**
 * Load the spend events without classification; the public read wraps this call.
 *
 * @param campaignId Campaign application id.
 * @param vaultId Vault application id.
 * @param options Vault fallback control.
 * @param stats Replay counters.
 * @returns Spent positions.
 */
export async function loadSpends(
  campaignId: bigint,
  vaultId: bigint,
  options: SpendOptions = {},
  stats: ReplayStats = emptyReplayStats(),
): Promise<SpendEvent[]> {
  const campaignCalls = await searchAppCalls(campaignId, stats)
  const positions = campaignSpendPositions(campaignCalls, campaignId, vaultId)
  if (options.vaultFallback !== false) {
    const minRound = earliestRound(campaignCalls)
    if (minRound !== undefined) addVaultRefunds(await searchAppCalls(vaultId, stats, minRound), campaignId, vaultId, positions)
  }
  return [...positions.values()]
}

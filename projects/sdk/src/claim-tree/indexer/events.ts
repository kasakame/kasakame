import type algosdk from 'algosdk'
import { bytesToHex } from 'algosdk'
import { getSdkConfig } from '../../runtime/config.js'
import { readWithClassification } from '../../transactions/read.js'
import { base32ToBytes } from '../proof.js'
import { SELECTOR_CANCEL, SELECTOR_PLEDGE, SELECTOR_REFUND, SELECTOR_VAULT_REFUND } from '../selectors.js'
import type { PledgeRecord } from '../tree.js'
import { u64beDecode } from '../tree.js'
import { BLOCK_LOOKUP_CHUNK, appCallCache, blockCache, cached } from './cache.js'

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
 * All confirmed app calls to one app, paginated.
 *
 * @param appId Application id.
 * @param minRound Optional first round; the bounded query is not memoized because the cache key is the app id.
 * @returns Every matching transaction.
 */
async function searchAppCalls(appId: bigint, minRound?: bigint): Promise<algosdk.indexerModels.Transaction[]> {
  const load = async (): Promise<algosdk.indexerModels.Transaction[]> => {
    const { indexer } = getSdkConfig().algorand.client
    const calls: algosdk.indexerModels.Transaction[] = []
    let nextToken: string | undefined
    do {
      let query = indexer.searchForTransactions().applicationID(appId).limit(INDEXER_PAGE_LIMIT)
      if (minRound !== undefined) query = query.minRound(minRound)
      if (nextToken !== undefined) query = query.nextToken(nextToken)
      const { transactions, nextToken: token } = await query.do()
      calls.push(...transactions)
      nextToken = token
    } while (nextToken !== undefined)
    return calls
  }
  if (minRound !== undefined) return load()
  return cached(appCallCache, appId, load)
}

/**
 * The position of a vault refund that names this campaign, or undefined for another app or a short call.
 *
 * @param args Application args (selector, app id, position).
 * @param campaignId Campaign application id.
 * @returns The nulled position, or undefined.
 */
function vaultRefundPosition(args: Uint8Array[] | undefined, campaignId: bigint): number | undefined {
  const rawApp = args?.[1]
  const rawK = args?.[2]
  if (rawApp === undefined || rawK === undefined) return undefined
  if (u64beDecode(rawApp) !== campaignId) return undefined
  return Number(u64beDecode(rawK))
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
 * @returns Rounds with their blocks.
 */
async function blocksFor(rounds: RoundCalls[], indexer: algosdk.Indexer): Promise<RoundBlock[]> {
  const withBlocks: RoundBlock[] = []
  for (let index = 0; index < rounds.length; index += BLOCK_LOOKUP_CHUNK) {
    const chunk = rounds.slice(index, index + BLOCK_LOOKUP_CHUNK)
    withBlocks.push(
      ...(await Promise.all(
        chunk.map(async ([round, roundCalls]) => ({
          round,
          roundCalls,
          block: await cached(blockCache, round, () => indexer.lookupBlock(round).do()),
        })),
      )),
    )
  }
  return withBlocks
}

/**
 * The pledge's paired payment: nearest preceding transfer from the same sender to the vault.
 *
 * @param txns Block transactions.
 * @param callIndex Pledge call position in the block.
 * @param sender Pledge sender.
 * @param vaultAddress Vault app address.
 * @returns The payment id and amount, or undefined.
 */
function pairedPayment(
  txns: algosdk.indexerModels.Transaction[],
  callIndex: number,
  sender: string,
  vaultAddress: string,
): { id: string; amount: bigint } | undefined {
  for (const candidate of txns.slice(0, callIndex).reverse()) {
    if (candidate.sender !== sender) continue
    const payFields = candidate.paymentTransaction
    if (payFields === undefined) continue
    if (payFields.receiver !== vaultAddress) continue
    if (payFields.amount <= 0n) continue
    if (candidate.id === undefined) continue
    return { id: candidate.id, amount: payFields.amount }
  }
  return undefined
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
    const payment = pairedPayment(txns, callIndex, call.sender, vaultAddress)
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
export function fetchPledges(campaignId: bigint, vaultAddress: string): Promise<PledgeEvent[]> {
  return readWithClassification({ operation: 'fetchPledges', appId: campaignId }, () => loadPledges(campaignId, vaultAddress))
}

/**
 * Load the pledge events without classification; the public read wraps this call.
 *
 * @param campaignId Campaign application id.
 * @param vaultAddress Vault app address (the payment receiver).
 * @returns Pledge events in append (position) order.
 */
export async function loadPledges(campaignId: bigint, vaultAddress: string): Promise<PledgeEvent[]> {
  const { indexer } = getSdkConfig().algorand.client
  const calls = (await searchAppCalls(campaignId)).filter((t) => selectorOf(t.applicationTransaction?.applicationArgs) === SELECTOR_PLEDGE)
  const rounds = await blocksFor(callsByRound(calls), indexer)
  return rounds.flatMap((roundBlock) => roundPledges(roundBlock, vaultAddress))
}

/**
 * Positions spent by a campaign's own calls, including vault refunds that declare the campaign.
 *
 * @param calls Campaign app calls.
 * @param campaignId Campaign application id.
 * @returns Spent positions keyed by position.
 */
function campaignSpendPositions(calls: algosdk.indexerModels.Transaction[], campaignId: bigint): Map<number, SpendEvent> {
  const positions = new Map<number, SpendEvent>()
  for (const call of calls) {
    const args = call.applicationTransaction?.applicationArgs
    const selector = selectorOf(args)
    if (selector === SELECTOR_CANCEL || selector === SELECTOR_REFUND) {
      const rawK = args?.[1]
      if (rawK === undefined) continue
      const position = Number(u64beDecode(rawK))
      positions.set(position, { position })
    } else if (selector === SELECTOR_VAULT_REFUND) {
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
 * @param positions Spent positions to add to.
 */
function addVaultRefunds(calls: algosdk.indexerModels.Transaction[], campaignId: bigint, positions: Map<number, SpendEvent>): void {
  for (const call of calls) {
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
export function fetchSpends(campaignId: bigint, vaultId: bigint, options: SpendOptions = {}): Promise<SpendEvent[]> {
  return readWithClassification({ operation: 'fetchSpends', appId: campaignId }, () => loadSpends(campaignId, vaultId, options))
}

/**
 * Load the spend events without classification; the public read wraps this call.
 *
 * @param campaignId Campaign application id.
 * @param vaultId Vault application id.
 * @param options Vault fallback control.
 * @returns Spent positions.
 */
export async function loadSpends(campaignId: bigint, vaultId: bigint, options: SpendOptions = {}): Promise<SpendEvent[]> {
  const campaignCalls = await searchAppCalls(campaignId)
  const positions = campaignSpendPositions(campaignCalls, campaignId)
  if (options.vaultFallback !== false) {
    const minRound = earliestRound(campaignCalls)
    if (minRound !== undefined) addVaultRefunds(await searchAppCalls(vaultId, minRound), campaignId, positions)
  }
  return [...positions.values()]
}

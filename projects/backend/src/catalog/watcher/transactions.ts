import { throwIfAborted } from './campaign.ts'
import type { IndexerTransaction, LifecycleEvent, NormalizedLifecycleEvent } from './events.ts'
import { classifyTransaction } from './events.ts'
import { loadNonTerminalCampaignIds } from './store.ts'
import type { CatalogWatcherDeps } from './types.ts'

interface CollectedTransaction {
  transaction: IndexerTransaction
  round: bigint
  timestamp: bigint
  order: number
  txId: string
}

interface TransactionCollection {
  collected: CollectedTransaction[]
  timestampCache: Map<bigint, bigint>
}

interface RoundBounds {
  startRound: bigint
  endRound: bigint
}

async function resolveTransactionTimestamp(
  deps: CatalogWatcherDeps,
  transaction: IndexerTransaction,
  round: bigint,
  cache: Map<bigint, bigint>,
): Promise<bigint> {
  if (transaction.roundTime !== undefined) return BigInt(transaction.roundTime)
  const cached = cache.get(round)
  if (cached !== undefined) return cached
  const timestamp = await deps.chain.getBlockTimestamp(round, deps.counts)
  cache.set(round, timestamp)
  return timestamp
}

async function collectTransactions(
  deps: CatalogWatcherDeps,
  appIds: readonly bigint[],
  bounds: RoundBounds,
  collection: TransactionCollection,
): Promise<void> {
  for (const appId of appIds) {
    throwIfAborted(deps.signal)
    const transactions = await deps.chain.fetchAppTransactions(appId, bounds.startRound, bounds.endRound, deps.counts)
    for (const transaction of transactions) {
      const round = transaction.confirmedRound
      if (round === undefined) throw new Error('catalog watcher transaction has no confirmed round')
      const order = transaction.intraRoundOffset ?? 0
      const timestamp = await resolveTransactionTimestamp(deps, transaction, round, collection.timestampCache)
      collection.collected.push({
        transaction,
        round,
        timestamp,
        order,
        txId: transaction.id ?? `round-${round.toString()}-${collection.collected.length.toString()}`,
      })
    }
  }
}

function sortedTransactions(entries: CollectedTransaction[]): CollectedTransaction[] {
  return [...entries].sort((left, right) => Number(left.round - right.round) || left.order - right.order)
}

function classifyTransactions(entries: readonly CollectedTransaction[], deps: CatalogWatcherDeps): LifecycleEvent[] {
  const events: LifecycleEvent[] = []
  const deployment = { vaultAppId: deps.vaultAppId, registryAppId: deps.registryAppId }
  for (const entry of entries) {
    const event = classifyTransaction(entry.transaction, entry.round, entry.timestamp, entry.txId, deployment)
    if (event !== undefined) events.push(event)
  }
  return events
}

function normalizeLifecycle(events: readonly LifecycleEvent[]): NormalizedLifecycleEvent[] {
  return events.map((event) => (event.type === 'registered' ? { ...event, type: 'created' } : event))
}

/**
 * Query and classify lifecycle transactions for the deployment and its non-terminal campaigns.
 *
 * @param deps Postgres pool, chain reader, and deployment ids.
 * @param startRound First round to include.
 * @param endRound Last round to include.
 * @returns Normalized lifecycle events ordered by round and intra-round offset.
 */
async function collectLifecycleEvents(deps: CatalogWatcherDeps, startRound: bigint, endRound: bigint): Promise<NormalizedLifecycleEvent[]> {
  const activeIds = await loadNonTerminalCampaignIds(deps.pool)
  const primaryIds = [deps.registryAppId, deps.vaultAppId, ...activeIds.map((id) => BigInt(id))]
  const collection: TransactionCollection = { collected: [], timestampCache: new Map() }
  const bounds = { startRound, endRound }
  await collectTransactions(deps, primaryIds, bounds, collection)
  const primaryEvents = classifyTransactions(sortedTransactions(collection.collected), deps)
  const queried = new Set(primaryIds)
  const newIds = new Set<bigint>()
  for (const event of primaryEvents) {
    if (event.type === 'registered' && !queried.has(event.appId)) newIds.add(event.appId)
  }
  if (newIds.size === 0) return normalizeLifecycle(primaryEvents)
  await collectTransactions(deps, [...newIds], bounds, collection)
  return normalizeLifecycle(classifyTransactions(sortedTransactions(collection.collected), deps))
}

export { collectLifecycleEvents }

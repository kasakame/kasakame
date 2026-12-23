import { clearTreeCache } from '@kasakame/sdk'
import type { PoolClient } from 'pg'
import { withTransaction } from '../../db.ts'
import type { CatalogOutcome } from '../schemas.ts'
import type { CampaignUpdate, RefreshOptions } from './campaign.ts'
import { buildCampaignUpdate, isCapSaturated, logCampaignRefreshed, throwIfAborted } from './campaign.ts'
import type { WatcherRequestCounts } from './counts.ts'
import { createWatcherRequestCounts } from './counts.ts'
import type { NormalizedLifecycleEvent } from './events.ts'
import type { CatalogEventInput, CatalogRow } from './store.ts'
import {
  deleteCatalogEvent,
  getCheckpoint,
  insertCatalogEvent,
  loadCampaignsNeedingRefresh,
  loadCatalogRows,
  markCatalogSynced,
  replaceCampaignCids,
  saveCheckpoint,
  upsertCatalogRow,
  withWatcherLock,
} from './store.ts'
import { collectLifecycleEvents } from './transactions.ts'
import type { CatalogWatcherDeps, WatcherStepResult } from './types.ts'

interface PlannedUpdate extends CampaignUpdate {
  existing: CatalogRow | undefined
  lifecycle: readonly NormalizedLifecycleEvent[]
}

type WatcherStepDeps = CatalogWatcherDeps & { counts: WatcherRequestCounts }

function stepProgress(checkpointRound: bigint, indexerRound: bigint) {
  return { checkpointRound: checkpointRound.toString(), indexerRound: indexerRound.toString(), lockSkipped: false }
}

function transitionPayload(row: CatalogRow): Record<string, string> {
  return {
    creator: row.creator,
    title: row.title,
    goal: row.goal.toString(),
    raised: row.raised.toString(),
    deadline: row.deadline.toString(),
    status: row.outcome === null ? row.status : 'ended',
    outcome: row.outcome ?? 'none',
  }
}

interface OutcomeEventOverrides {
  forceFunded: boolean
  forceFailed: boolean
}

function outcomeEvents(
  row: CatalogRow,
  previousOutcome: CatalogOutcome | null,
  payload: Record<string, string>,
  overrides: OutcomeEventOverrides,
): CatalogEventInput[] {
  const events: CatalogEventInput[] = []
  if (
    (row.outcome === 'funded' || row.outcome === 'claimed') &&
    (overrides.forceFunded || (previousOutcome !== 'funded' && previousOutcome !== 'claimed'))
  ) {
    events.push({ key: `${row.appId}:funded`, appId: row.appId, type: 'funded', payload })
    events.push({ key: `${row.appId}:claimable`, appId: row.appId, type: 'claimable', payload })
  }
  if (row.outcome === 'failed' && (overrides.forceFailed || (previousOutcome !== 'failed' && previousOutcome !== 'aborted'))) {
    events.push({ key: `${row.appId}:failed`, appId: row.appId, type: 'failed', payload })
  }
  return events
}

function abortedEvent(
  row: CatalogRow,
  previousOutcome: CatalogOutcome | null,
  lifecycle: readonly NormalizedLifecycleEvent[],
  payload: Record<string, string>,
): CatalogEventInput | undefined {
  if (row.outcome !== 'aborted') return undefined
  const abortEvent = lifecycle.find((event) => event.type === 'aborted')
  if (previousOutcome === 'aborted' && abortEvent === undefined) return undefined
  const abortPayload = abortEvent === undefined ? payload : { ...payload, round: abortEvent.round.toString(), txId: abortEvent.txId }
  return { key: `${row.appId}:aborted`, appId: row.appId, type: 'aborted', payload: abortPayload }
}

interface ReplayContext {
  previous: CatalogRow | undefined
  lifecycle: readonly NormalizedLifecycleEvent[]
  snapshotTimestamp: bigint
  pledgeCount: number
}

function refundFailureAfterSnapshot(replay: ReplayContext): boolean {
  const { previous, lifecycle, snapshotTimestamp, pledgeCount } = replay
  if (previous === undefined || previous.status === 'deleted') return false
  if (previous.deadline <= snapshotTimestamp || isCapSaturated(pledgeCount)) return false
  return lifecycle.some((event) => event.type === 'refunded')
}

function derivedEvents(row: CatalogRow, replay: ReplayContext): CatalogEventInput[] {
  const { previous, lifecycle } = replay
  const previousOutcome = previous?.outcome ?? null
  const payload = transitionPayload(row)
  // Replayed transactions can follow a bootstrap snapshot that already folded their state.
  const forceFunded = previousOutcome === 'claimed' && lifecycle.some((event) => event.type === 'claimed')
  const forceFailed =
    lifecycle.some((event) => event.type === 'pledged') ||
    (previous?.status === 'deleted' && lifecycle.some((event) => event.type === 'deleted')) ||
    refundFailureAfterSnapshot(replay)
  const events = outcomeEvents(row, previousOutcome, payload, { forceFunded, forceFailed })
  const aborted = abortedEvent(row, previousOutcome, lifecycle, payload)
  if (aborted !== undefined) events.push(aborted)
  return events
}

function lifecycleEventInput(event: NormalizedLifecycleEvent): CatalogEventInput {
  return {
    key: `${event.appId.toString()}:${event.type}:${event.txId}`,
    appId: event.appId.toString(),
    type: event.type,
    payload: { round: event.round.toString(), txId: event.txId },
  }
}

async function writeUpdateEvents(
  client: PoolClient,
  update: PlannedUpdate,
  emitDerived: boolean,
  snapshotTimestamp: bigint,
): Promise<void> {
  const deferredTerminal: Extract<NormalizedLifecycleEvent, { type: 'claimed' | 'refunded' | 'deleted' }>[] = []
  for (const event of update.lifecycle) {
    if (event.type === 'aborted') continue
    if (event.type === 'claimed' || event.type === 'refunded' || event.type === 'deleted') {
      deferredTerminal.push(event)
      continue
    }
    await insertCatalogEvent(client, lifecycleEventInput(event))
  }
  if (emitDerived) {
    const replay: ReplayContext = {
      previous: update.existing,
      lifecycle: update.lifecycle,
      snapshotTimestamp,
      pledgeCount: update.pledgeCount,
    }
    if (update.row.outcome === 'aborted' && replay.previous?.outcome === 'failed') {
      await deleteCatalogEvent(client, `${update.row.appId}:failed`)
    }
    for (const event of derivedEvents(update.row, replay)) {
      await insertCatalogEvent(client, event)
    }
  }
  for (const event of deferredTerminal) await insertCatalogEvent(client, lifecycleEventInput(event))
}

async function writePlannedUpdate(
  client: PoolClient,
  update: PlannedUpdate,
  emitDerived: boolean,
  snapshotTimestamp: bigint,
): Promise<void> {
  await upsertCatalogRow(client, update.row)
  await replaceCampaignCids(client, update.row.appId, update.cids)
  await writeUpdateEvents(client, update, emitDerived, snapshotTimestamp)
}

async function writeUpdates(
  deps: CatalogWatcherDeps,
  updates: readonly PlannedUpdate[],
  checkpointRound: bigint | null,
  emitDerived: boolean,
  snapshotTimestamp: bigint,
): Promise<void> {
  await withTransaction(deps.pool, async (client) => {
    for (const update of updates) {
      await writePlannedUpdate(client, update, emitDerived, snapshotTimestamp)
    }
    if (checkpointRound !== null) {
      // Only bootstrap records the snapshot timestamp; later steps keep it for replay classification.
      await saveCheckpoint(client, checkpointRound, emitDerived ? null : snapshotTimestamp)
    }
    await markCatalogSynced(client)
  })
}

/**
 * Persist one on-demand refresh, emitting outcome transition events atomically with its row and CIDs.
 *
 * @param client Transaction client.
 * @param update Refreshed campaign row and CID references.
 * @param existing Catalog row before the refresh.
 */
async function writeOnDemandUpdate(client: PoolClient, update: CampaignUpdate, existing: CatalogRow | undefined): Promise<void> {
  await writePlannedUpdate(client, { ...update, existing, lifecycle: [] }, true, 0n)
}

async function refreshCampaign(
  deps: CatalogWatcherDeps,
  appId: bigint,
  existingRow: CatalogRow | undefined,
  options: RefreshOptions,
): Promise<PlannedUpdate | null> {
  throwIfAborted(deps.signal)
  const update = await buildCampaignUpdate(deps, appId, existingRow, options)
  if (update === undefined) throw new Error(`catalog campaign ${appId.toString()} header unavailable`)
  return update === null ? null : { ...update, existing: existingRow, lifecycle: options.lifecycle }
}

async function bootstrapWatcher(deps: WatcherStepDeps, targetRound: bigint): Promise<number> {
  throwIfAborted(deps.signal)
  const appIds = await deps.chain.listCampaignIds()
  const existing = await loadCatalogRows(
    deps.pool,
    appIds.map((appId) => appId.toString()),
  )
  const timestamp = await deps.chain.getBlockTimestamp(targetRound, deps.counts)
  const updates: PlannedUpdate[] = []
  for (const appId of appIds) {
    const row = existing.get(appId.toString())
    const update = await refreshCampaign(deps, appId, row, { nowSeconds: timestamp, abortHint: false, lifecycle: [] })
    if (update !== null) updates.push(update)
  }
  throwIfAborted(deps.signal)
  await writeUpdates(deps, updates, targetRound, false, timestamp)
  for (const update of updates) logCampaignRefreshed(deps.log, update.row, update.lifecycle)
  deps.log.info({ round: targetRound.toString(), campaigns: updates.length, ...deps.counts }, 'catalog watcher bootstrapped')
  return updates.length
}

async function resolveCreatedIds(
  deps: CatalogWatcherDeps,
  lifecycle: readonly NormalizedLifecycleEvent[],
  existing: Map<string, CatalogRow>,
): Promise<Set<string>> {
  const createdIds = new Set<string>()
  for (const event of lifecycle) {
    if (event.type !== 'created') continue
    const id = event.appId.toString()
    if (existing.has(id)) {
      createdIds.add(id)
      continue
    }
    const isDeployment = await deps.chain.isDeploymentCampaign(event.appId, deps.counts)
    if (isDeployment === undefined) throw new Error(`catalog campaign ${id} not indexed yet`)
    if (isDeployment) createdIds.add(id)
  }
  return createdIds
}

async function buildStepUpdates(
  deps: CatalogWatcherDeps,
  lifecycle: readonly NormalizedLifecycleEvent[],
  chainTimestamp: bigint,
): Promise<PlannedUpdate[]> {
  const dueRows = await loadCampaignsNeedingRefresh(deps.pool, chainTimestamp)
  const lifecycleIds = new Set(lifecycle.map((event) => event.appId.toString()))
  const existing = await loadCatalogRows(deps.pool, [...new Set([...dueRows.map((row) => row.appId), ...lifecycleIds])])
  const createdIds = await resolveCreatedIds(deps, lifecycle, existing)
  // Ignore calls on apps outside this catalog's registered or known campaign set.
  const relevant = lifecycle.filter((event) => {
    const id = event.appId.toString()
    return createdIds.has(id) || existing.has(id)
  })
  const affectedIds = new Set<string>(dueRows.map((row) => row.appId))
  for (const event of relevant) affectedIds.add(event.appId.toString())
  const lifecycleByApp = new Map<string, NormalizedLifecycleEvent[]>()
  for (const event of relevant) {
    const id = event.appId.toString()
    const list = lifecycleByApp.get(id) ?? []
    list.push(event)
    lifecycleByApp.set(id, list)
  }
  const updates: PlannedUpdate[] = []
  for (const appIdText of affectedIds) {
    const appEvents = lifecycleByApp.get(appIdText) ?? []
    const abortHint = appEvents.some((event) => event.type === 'aborted')
    const row = existing.get(appIdText)
    const update = await refreshCampaign(deps, BigInt(appIdText), row, {
      nowSeconds: chainTimestamp,
      abortHint,
      lifecycle: appEvents,
    })
    if (update !== null) updates.push(update)
  }
  return updates
}

async function runStep(deps: WatcherStepDeps): Promise<WatcherStepResult> {
  throwIfAborted(deps.signal)
  clearTreeCache()
  const checkpoint = await getCheckpoint(deps.pool)
  if (checkpoint === null) {
    throwIfAborted(deps.signal)
    const targetRound = await deps.chain.getIndexerRound(deps.counts)
    const campaigns = await bootstrapWatcher(deps, targetRound)
    return { bootstrapped: true, rounds: 0, campaigns, ...stepProgress(targetRound, targetRound) }
  }
  const targetRound = await deps.chain.getIndexerRound(deps.counts)
  const advancing = targetRound > checkpoint.round
  const lifecycle = advancing ? await collectLifecycleEvents(deps, checkpoint.round + 1n, targetRound) : []
  const chainTimestamp = await deps.chain.getBlockTimestamp(advancing ? targetRound : checkpoint.round, deps.counts)
  throwIfAborted(deps.signal)
  const updates = await buildStepUpdates(deps, lifecycle, chainTimestamp)
  throwIfAborted(deps.signal)
  const rounds = advancing ? Number(targetRound - checkpoint.round) : 0
  await writeUpdates(deps, updates, advancing ? targetRound : null, true, checkpoint.snapshotTimestamp)
  for (const update of updates) logCampaignRefreshed(deps.log, update.row, update.lifecycle)
  const currentRound = advancing ? targetRound : checkpoint.round
  return { bootstrapped: false, rounds, campaigns: updates.length, ...stepProgress(currentRound, targetRound) }
}

/**
 * Run one catalog watcher step under the watcher advisory lock.
 *
 * @param deps Postgres pool, chain reader, metadata loader, and logger.
 * @param counts Optional per-attempt request counters mutated as chain reads run.
 * @returns Summary of the step; empty with `lockSkipped` when another process holds the watcher lock.
 */
async function runCatalogWatcherStep(
  deps: CatalogWatcherDeps,
  counts: WatcherRequestCounts = createWatcherRequestCounts(),
): Promise<WatcherStepResult> {
  const result = await withWatcherLock(deps.pool, () => runStep({ ...deps, counts }))
  return result ?? { bootstrapped: false, rounds: 0, campaigns: 0, checkpointRound: null, indexerRound: null, lockSkipped: true }
}

export { runCatalogWatcherStep, writeOnDemandUpdate }

import { MAX_TREE_SIZE } from '@kasakame/constants'
import type { CampaignHeader } from '@kasakame/sdk'
import type { CatalogOutcome, CatalogStatus } from '../schemas.ts'
import type { LifecycleEvent, NormalizedLifecycleEvent } from './events.ts'
import type { CampaignCid } from './metadata.ts'
import { campaignCids } from './metadata.ts'
import type { CatalogRow } from './store.ts'
import type { CampaignDeps, WatcherLogger } from './types.ts'

const unavailableMetadata = new WeakMap<WatcherLogger, Map<string, number>>()

function metadataFailures(log: WatcherLogger): Map<string, number> {
  let failures = unavailableMetadata.get(log)
  if (failures === undefined) {
    failures = new Map()
    unavailableMetadata.set(log, failures)
  }
  return failures
}

function recordMetadataUnavailable(log: WatcherLogger, metadataUri: string): void {
  const failures = metadataFailures(log)
  const attempts = (failures.get(metadataUri) ?? 0) + 1
  failures.set(metadataUri, attempts)
  if (attempts === 1) {
    log.warn({ metadataUri }, 'catalog metadata unavailable; will retry')
  } else {
    log.debug({ metadataUri, attempts }, 'catalog metadata still unavailable')
  }
}

function clearMetadataUnavailable(log: WatcherLogger, metadataUri: string): number | undefined {
  const failures = unavailableMetadata.get(log)
  if (failures === undefined) return undefined
  const attempts = failures.get(metadataUri)
  if (attempts === undefined) return undefined
  failures.delete(metadataUri)
  return attempts
}

interface ResolvedMetadata {
  description: string | null
  category: string | null
  image: string | null
  metadataFetchedAt: Date | null
}

/** Catalog row, CID references, and replay count produced by one campaign refresh. */
interface CampaignUpdate {
  row: CatalogRow
  cids: CampaignCid[]
  pledgeCount: number
}

interface RefreshOptions {
  nowSeconds: bigint
  abortHint: boolean
  lifecycle: readonly NormalizedLifecycleEvent[]
}

interface CampaignContext extends RefreshOptions {
  deps: CampaignDeps
  appId: bigint
  header: CampaignHeader
  previousOutcome: CatalogOutcome | null
  pledgeCount: number
}

// Postgres text rejects NUL bytes; on-chain title and URI are arbitrary UTF-8 bytes.
function postgresSafeText(value: string): string {
  return value.replaceAll('\u0000', '\uFFFD')
}

/**
 * Throw when the watcher shutdown signal has fired.
 *
 * @param signal Optional abort signal.
 */
function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted === true) throw new Error('catalog watcher aborted')
}

function isCampaignHeader(header: CampaignHeader): boolean {
  return header.title !== '' && header.goalMicroAlgos > 0n && header.deadlineSeconds > 0n
}

function countLiveBackers(pledges: readonly { backer: string }[], spends: readonly { position: number }[]): number {
  const spent = new Set(spends.map((spend) => spend.position))
  const backers = new Set<string>()
  for (const [index, pledge] of pledges.entries()) {
    if (!spent.has(index)) backers.add(pledge.backer)
  }
  return backers.size
}

/**
 * Whether a campaign reached the pledge-tree cap.
 *
 * @param pledgeCount Number of confirmed pledges.
 * @returns True when the cap is reached.
 */
function isCapSaturated(pledgeCount: number): boolean {
  return BigInt(pledgeCount) >= MAX_TREE_SIZE
}

function failedByDeleteTiming(deleteTimestamp: bigint | null, deadline: bigint): boolean {
  return deleteTimestamp !== null && deleteTimestamp >= deadline
}

function latestDeleteTimestamp(lifecycle: readonly LifecycleEvent[]): bigint | null {
  let timestamp: bigint | null = null
  for (const event of lifecycle) {
    if (event.type === 'deleted') {
      const { timestamp: eventTimestamp } = event
      timestamp = eventTimestamp
    }
  }
  return timestamp
}

async function abortConfirmed(ctx: CampaignContext): Promise<boolean> {
  const { header, previousOutcome, abortHint } = ctx
  if (abortHint || previousOutcome === 'aborted') return true
  if (header.status !== 'failed') return false
  return ctx.deps.chain.hasAbortCall(ctx.appId, ctx.deps.counts)
}

async function deriveDeletedOutcome(ctx: CampaignContext): Promise<{ status: CatalogStatus; outcome: CatalogOutcome | null }> {
  const { header } = ctx
  if (header.status === 'claimed' || ctx.previousOutcome === 'claimed') return { status: 'deleted', outcome: 'claimed' }
  if (header.status !== 'failed') return { status: 'deleted', outcome: null }
  if (await abortConfirmed(ctx)) return { status: 'deleted', outcome: 'aborted' }
  if (ctx.previousOutcome === 'failed') return { status: 'deleted', outcome: 'failed' }
  if (isCapSaturated(ctx.pledgeCount) || header.raisedMicroAlgos > 0n) return { status: 'deleted', outcome: 'failed' }
  const deleteTimestamp = latestDeleteTimestamp(ctx.lifecycle) ?? (await ctx.deps.chain.getDeleteTimestamp(ctx.appId, ctx.deps.counts))
  const outcome = failedByDeleteTiming(deleteTimestamp, header.deadlineSeconds) ? 'failed' : null
  return { status: 'deleted', outcome }
}

async function deriveNonDeletedState(ctx: CampaignContext): Promise<{ status: CatalogStatus; outcome: CatalogOutcome | null }> {
  const { header } = ctx
  if (header.status === 'claimed') return { status: 'ended', outcome: 'claimed' }
  const display = ctx.deps.chain.statusOf(header, ctx.nowSeconds)
  if (display === 'successful') return { status: 'ended', outcome: 'funded' }
  if (display === 'open') return { status: 'live', outcome: null }
  return { status: 'ended', outcome: (await abortConfirmed(ctx)) ? 'aborted' : 'failed' }
}

async function deriveCatalogState(ctx: CampaignContext): Promise<{ status: CatalogStatus; outcome: CatalogOutcome | null }> {
  return ctx.header.deleted ? deriveDeletedOutcome(ctx) : deriveNonDeletedState(ctx)
}

function sameMetadata(existing: CatalogRow | undefined, metadataUri: string): boolean {
  return existing?.metadataUri === metadataUri
}

function pickMetadata(existing: CatalogRow, metadataFetchedAt: Date | null): ResolvedMetadata {
  return {
    description: existing.description,
    category: existing.category,
    image: existing.image,
    metadataFetchedAt,
  }
}

function emptyMetadata(metadataFetchedAt: Date | null): ResolvedMetadata {
  return { description: null, category: null, image: null, metadataFetchedAt }
}

async function loadMetadata(deps: CampaignDeps, metadataUri: string, existing: CatalogRow | undefined): Promise<ResolvedMetadata> {
  const reusable = sameMetadata(existing, metadataUri) ? existing : undefined
  if (reusable !== undefined && reusable.metadataFetchedAt !== null) {
    return pickMetadata(reusable, reusable.metadataFetchedAt)
  }
  const result = await deps.metadata(metadataUri, deps.signal)
  if (result.status === 'unavailable') {
    recordMetadataUnavailable(deps.log, metadataUri)
    return reusable === undefined ? emptyMetadata(null) : pickMetadata(reusable, null)
  }
  const attempts = clearMetadataUnavailable(deps.log, metadataUri)
  if (result.status === 'invalid') return emptyMetadata(new Date())
  if (attempts !== undefined) deps.log.info({ metadataUri, attempts }, 'catalog metadata recovered')
  return { ...result.metadata, metadataFetchedAt: new Date() }
}

type CatalogRowBase = Omit<CatalogRow, 'description' | 'category' | 'image' | 'metadataFetchedAt'>

/**
 * Log one refreshed catalog campaign and its observed lifecycle event types at debug.
 *
 * @param log Watcher logger.
 * @param row Refreshed catalog row.
 * @param lifecycle Lifecycle events observed for the campaign.
 */
function logCampaignRefreshed(log: WatcherLogger, row: CatalogRow, lifecycle: readonly NormalizedLifecycleEvent[]): void {
  log.debug(
    { appId: row.appId, status: row.status, outcome: row.outcome, events: lifecycle.map((event) => event.type) },
    'catalog campaign refreshed',
  )
}

function campaignUpdate(base: CatalogRowBase, metadata: ResolvedMetadata, pledgeCount: number): CampaignUpdate {
  return {
    row: {
      ...base,
      description: metadata.description,
      category: metadata.category,
      image: metadata.image,
      metadataFetchedAt: metadata.metadataFetchedAt,
    },
    cids: campaignCids(base.metadataUri, metadata.image),
    pledgeCount,
  }
}

function resolveClaimedRaised(header: CampaignHeader, outcome: CatalogOutcome | null, existing: CatalogRow | undefined): bigint {
  return outcome === 'claimed' && header.raisedMicroAlgos === 0n && existing !== undefined ? existing.raised : header.raisedMicroAlgos
}

async function resolveRaised(
  deps: CampaignDeps,
  appId: bigint,
  header: CampaignHeader,
  outcome: CatalogOutcome | null,
  existing: CatalogRow | undefined,
): Promise<bigint> {
  if (outcome === 'failed' || outcome === 'aborted') return (await deps.chain.fetchVaultBalance(appId, deps.counts)) ?? 0n
  return resolveClaimedRaised(header, outcome, existing)
}

async function deletedWithoutHistory(
  ctx: CampaignContext,
  existing: CatalogRow,
  pledges: readonly { backer: string }[],
  spends: readonly { position: number }[],
): Promise<CampaignUpdate> {
  const { header } = ctx
  let { outcome } = existing
  if (header.status === 'claimed') {
    outcome = 'claimed'
  } else if (ctx.lifecycle.some((event) => event.type === 'aborted') || existing.outcome === 'aborted') {
    outcome = 'aborted'
  } else if (header.status === 'failed' && (await ctx.deps.chain.hasAbortCall(ctx.appId, ctx.deps.counts))) {
    outcome = 'aborted'
  } else if (outcome === null && header.raisedMicroAlgos > 0n) {
    outcome = 'failed'
  } else if (outcome === null && header.status === 'failed') {
    const deleteTimestamp = latestDeleteTimestamp(ctx.lifecycle) ?? (await ctx.deps.chain.getDeleteTimestamp(ctx.appId, ctx.deps.counts))
    outcome = isCapSaturated(ctx.pledgeCount) || failedByDeleteTiming(deleteTimestamp, existing.deadline) ? 'failed' : outcome
  }
  const raised = resolveClaimedRaised(header, outcome, existing)
  const metadata = await loadMetadata(ctx.deps, existing.metadataUri, existing)
  return campaignUpdate(
    {
      appId: ctx.appId.toString(),
      creator: existing.creator,
      title: existing.title,
      metadataUri: existing.metadataUri,
      goal: existing.goal,
      hardCap: existing.hardCap,
      startsAt: existing.startsAt,
      deadline: existing.deadline,
      status: 'deleted',
      outcome,
      raised,
      backerCount: countLiveBackers(pledges, spends),
    },
    metadata,
    pledges.length,
  )
}

/**
 * Build a catalog row and CID references from an already-fetched chain header.
 *
 * @param deps Chain, metadata, logger, and abort signal.
 * @param appId Campaign application id.
 * @param header Campaign header read from chain.
 * @param existing Existing catalog row, when present.
 * @param options Current chain timestamp, observed abort hint, and lifecycle events.
 * @returns The update, or null when the header is not a campaign.
 */
async function buildCampaignUpdateFromHeader(
  deps: CampaignDeps,
  appId: bigint,
  header: CampaignHeader,
  existing: CatalogRow | undefined,
  options: RefreshOptions,
): Promise<CampaignUpdate | null> {
  throwIfAborted(deps.signal)
  const [pledges, spends] = await Promise.all([deps.chain.fetchPledges(appId, deps.counts), deps.chain.fetchSpends(appId, deps.counts)])
  throwIfAborted(deps.signal)
  const ctx: CampaignContext = {
    deps,
    appId,
    header,
    previousOutcome: existing?.outcome ?? null,
    pledgeCount: pledges.length,
    ...options,
  }
  if (!isCampaignHeader(header)) {
    if (!header.deleted) return null
    if (existing === undefined) throw new Error(`catalog campaign ${appId.toString()} header unavailable`)
    return deletedWithoutHistory(ctx, existing, pledges, spends)
  }
  const { status, outcome } = await deriveCatalogState(ctx)
  const title = postgresSafeText(header.title)
  const metadataUri = postgresSafeText(header.metadataUri).trim()
  const metadata = await loadMetadata(deps, metadataUri, existing)
  const raised = await resolveRaised(deps, appId, header, outcome, existing)
  return campaignUpdate(
    {
      appId: appId.toString(),
      creator: header.creator,
      title,
      metadataUri,
      goal: header.goalMicroAlgos,
      hardCap: header.hardCapMicroAlgos ?? null,
      startsAt: header.startsAtSeconds ?? null,
      deadline: header.deadlineSeconds,
      status,
      outcome,
      raised,
      backerCount: countLiveBackers(pledges, spends),
    },
    metadata,
    pledges.length,
  )
}

/**
 * Read one campaign from chain state and build its catalog row and CID references.
 *
 * @param deps Chain, metadata, logger, and abort signal.
 * @param appId Campaign application id.
 * @param existing Existing catalog row, when present.
 * @param options Current chain timestamp, observed abort hint, and lifecycle events.
 * @returns The update, null when the app is not a catalog campaign, or undefined when its header is not indexed yet.
 */
async function buildCampaignUpdate(
  deps: CampaignDeps,
  appId: bigint,
  existing: CatalogRow | undefined,
  options: RefreshOptions,
): Promise<CampaignUpdate | null | undefined> {
  throwIfAborted(deps.signal)
  const header = await deps.chain.fetchHeader(appId, deps.counts)
  if (header === null) return undefined
  return buildCampaignUpdateFromHeader(deps, appId, header, existing, options)
}

export { buildCampaignUpdate, buildCampaignUpdateFromHeader, isCapSaturated, logCampaignRefreshed, throwIfAborted }
export type { CampaignUpdate, RefreshOptions }

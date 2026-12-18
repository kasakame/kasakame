import type algosdk from 'algosdk'
import { fetchChainTimestamp } from '../chain/clock.js'
import { INDEXER_CONCURRENCY, mapInChunks } from '../chain/concurrency.js'
import { eachPage } from '../chain/pages.js'
import { read, startRead } from '../chain/reads.js'
import { retryTransient } from '../chain/retry.js'
import { fetchVaultBoxOrUndefined, VAULT_BOX_STATUS_FAILED } from '../chain/vault.js'
import type { SpendOptions } from '../claim-tree/index.js'
import { loadMyLeaves } from '../claim-tree/indexer/load.js'
import type { SdkErrorCode } from '../codes.js'
import { LOOKUP_CODES } from '../codes.js'
import type { SdkErrorType } from '../errors.js'
import { lookupError, SdkError } from '../errors.js'
import { FETCH_CAMPAIGN, FETCH_MY_PLEDGE_TOTAL, LIST_CAMPAIGNS } from '../operations.js'
import { getSdkConfig } from '../runtime/config.js'
import { setCachedCampaigns } from './cache.js'
import { fetchRegisteredCampaignIdsUpTo } from './discovery.js'
import { headerFromApplication } from './header.js'
import type { CampaignStatus, CampaignViewModel } from './view.js'
import { campaignFromApplication, campaignFromHeader } from './view.js'

const APPLICATION_PAGE_LIMIT = 100
// Unfiltered scans stop after a bounded number of pages so a public chain cannot hang the list.
const WITHOUT_REGISTRY_MAX_PAGES = 10
// A filtered page reads at most four times its size, so a spam-heavy registry cannot turn one page into thousands of reads.
const PAGE_SCAN_FACTOR = 4
// Hard page cap: one view never asks the SDK for the whole registry.
const MAX_PAGE_LIMIT = 50
// Default browse page size; only the default unfiltered first page refreshes the instant-paint cache.
const BASE_LIST_PAGE_SIZE = 24

/** Paging and filter options for `listCampaigns`. */
export interface CampaignListOptions {
  /** Registered ids to skip (registry mode) or campaigns to skip (registry-less scan). Defaults to 0. */
  offset?: number
  /** Campaigns per page, 1-50; omitted lists every match from the offset. */
  limit?: number
  /** Keep only campaigns with this display status. */
  status?: CampaignStatus
  /** Hide campaigns from these creator addresses (catalog moderation). */
  hiddenCreators?: readonly string[]
}

/** A registered campaign whose read failed while listing. */
export interface CampaignReadFailure {
  /** Campaign application id. */
  appId: bigint
  /** Classified failure type. */
  type: SdkErrorType
  /** Contract assert or lookup code, when known. */
  code?: SdkErrorCode
}

/** Campaign list with the chain timestamp and any per-campaign failures. */
export interface CampaignListResult {
  /** Campaigns that read successfully and are not deleted. */
  campaigns: CampaignViewModel[]
  /** Chain timestamp used to derive the campaigns. */
  nowSeconds: bigint
  /** Registered campaigns whose read failed. */
  failures: CampaignReadFailure[]
  /** True when the registry-less application scan hit its page cap; absent means complete. */
  truncated?: boolean
  /** Offset for the next page; absent when there is nothing more to list. */
  nextOffset?: number
}

/**
 * Classify a per-campaign failure for the list result; the read already logged its own `read.failed`.
 *
 * @param appId Campaign application id.
 * @param error The caught failure.
 * @returns The structured failure summary.
 */
function readFailure(appId: bigint, error: unknown): CampaignReadFailure {
  /* v8 ignore next - public reads always throw SdkError; the fallback keeps one foreign throw from failing the list */
  if (!(error instanceof SdkError)) return { appId, type: 'unknown' }
  return { appId, type: error.type, ...(error.code === undefined ? {} : { code: error.code }) }
}

/**
 * Fetch the connected wallet's live pledge total for a campaign: the sum of their unspent leaves, rebuilt from history (see `claim-tree/`).
 *
 * @param appId Campaign application id.
 * @param address Viewer's Algorand address.
 * @param options Vault fallback control.
 * @returns Pledge in microAlgos; `0n` when the backer has no live leaves.
 */
export async function fetchMyPledgeTotal(appId: bigint, address: string, options: SpendOptions = {}): Promise<bigint> {
  const readLog = startRead(FETCH_MY_PLEDGE_TOTAL, { appId })
  const amount = await read({ operation: FETCH_MY_PLEDGE_TOTAL, appId }, async () => {
    const leaves = await loadMyLeaves(appId, address, options)
    return leaves.reduce((sum, leaf) => sum + leaf.amount, 0n)
  })
  readLog.success({
    hasPledge: amount > 0n,
    amount: amount.toString(),
  })
  return amount
}

/**
 * Attach the viewer's live pledge to a campaign view, using the vault fallback only for failed campaigns.
 *
 * @param campaign Campaign view.
 * @param viewerAddress Viewer's Algorand address, if any.
 * @returns The campaign with its pledge, when any.
 */
async function attachMyPledge(campaign: CampaignViewModel, viewerAddress?: string): Promise<CampaignViewModel> {
  if (viewerAddress === undefined) return campaign
  const box = campaign.status === 'failed' ? await fetchVaultBoxOrUndefined(campaign.id) : undefined
  const vaultFallback = box?.status === VAULT_BOX_STATUS_FAILED
  const myPledge = await fetchMyPledgeTotal(campaign.id, viewerAddress, { vaultFallback })
  if (myPledge === 0n) return campaign
  return { ...campaign, myPledgeMicroAlgos: myPledge }
}

/**
 * Normalize the page offset and size, capping the size so one view cannot read the whole registry.
 *
 * @param options Paging options.
 * @returns A non-negative offset and the clamped page size, if one was given.
 */
function pageBounds(options: CampaignListOptions): { offset: number; limit: number | undefined } {
  const offset = Math.max(0, Math.trunc(options.offset ?? 0))
  if (options.limit === undefined) return { offset, limit: undefined }
  return { offset, limit: Math.min(MAX_PAGE_LIMIT, Math.max(1, Math.trunc(options.limit))) }
}

/**
 * Whether a campaign passes the status filter.
 *
 * @param campaign Campaign view.
 * @param status Requested display status, if any.
 * @returns True when no filter is set or the status matches.
 */
function matchesStatus(campaign: CampaignViewModel, status: CampaignStatus | undefined): boolean {
  return status === undefined || campaign.status === status
}

/**
 * Whether a list call may replace the instant-paint base list cache.
 *
 * @param options Paging and filter options.
 * @returns True for the unfiltered default first page.
 */
function cachesBaseList(options: CampaignListOptions): boolean {
  const { offset, limit } = pageBounds(options)
  return (
    offset === 0 &&
    (limit === undefined || limit === BASE_LIST_PAGE_SIZE) &&
    options.status === undefined &&
    (options.hiddenCreators === undefined || options.hiddenCreators.length === 0)
  )
}

/**
 * List campaigns by scanning indexed applications, for a session without a Registry (small chains only).
 *
 * @param viewerAddress Connected wallet address, if any.
 * @param options Paging and status filter.
 * @returns The page of campaigns and the chain timestamp used to derive them.
 */
async function listWithoutRegistry(viewerAddress: string | undefined, options: CampaignListOptions): Promise<CampaignListResult> {
  // No registry: fall back to scanning indexed applications for our global-state keys (no app-name filter exists); only viable on small chains (docs/frontend.md).
  const { indexer } = getSdkConfig().algorand.client
  const now = await fetchChainTimestamp()
  const applications: algosdk.indexerModels.Application[] = []
  const { truncated } = await eachPage(
    async (nextToken) => {
      let query = indexer.searchForApplications().limit(APPLICATION_PAGE_LIMIT)
      if (nextToken !== undefined) query = query.nextToken(nextToken)
      const { applications: page, nextToken: token } = await query.do()
      return { items: page, nextToken: token }
    },
    (page) => {
      applications.push(...page)
    },
    { maxPages: WITHOUT_REGISTRY_MAX_PAGES },
  )

  const matched: CampaignViewModel[] = []
  const hidden = new Set(options.hiddenCreators ?? [])
  for (const app of applications) {
    const campaign = campaignFromApplication(app, now)
    if (campaign !== undefined && matchesStatus(campaign, options.status) && !hidden.has(campaign.creator)) matched.push(campaign)
  }
  const { offset, limit } = pageBounds(options)
  const page = limit === undefined ? matched.slice(offset) : matched.slice(offset, offset + limit)
  const after = offset + page.length
  const nextOffset = limit !== undefined && after < matched.length ? after : undefined
  const campaigns = await mapInChunks(page, (campaign) => attachMyPledge(campaign, viewerAddress))
  return { campaigns, nowSeconds: now, failures: [], truncated, ...(nextOffset === undefined ? {} : { nextOffset }) }
}

/** A registered campaign read paired with its id, or the failure that replaced it. */
type CampaignRead = { id: bigint; campaign: CampaignViewModel | undefined } | { id: bigint; failure: CampaignReadFailure }

/**
 * Read one registered campaign for the list, keeping expected lookup misses out of the failure list.
 *
 * @param id Campaign application id.
 * @param nowSeconds Chain timestamp.
 * @param viewerAddress Connected wallet address, if any.
 * @param options Status filter and hidden creators.
 * @param options.status Requested display status, if any.
 * @param options.hidden Creator addresses hidden by catalog moderation.
 * @returns The campaign or its classified failure.
 */
async function readRegistered(
  id: bigint,
  nowSeconds: bigint,
  viewerAddress: string | undefined,
  options: { status: CampaignStatus | undefined; hidden: ReadonlySet<string> },
): Promise<CampaignRead> {
  try {
    const campaign = await fetchCampaign(id, nowSeconds)
    // Deleted, filtered, and blocked campaigns leave the live list; only matches pay for the viewer's pledge replay.
    if (campaign.deleted === true || !matchesStatus(campaign, options.status) || options.hidden.has(campaign.creator)) {
      return { id, campaign: undefined }
    }
    if (viewerAddress === undefined) return { id, campaign }
    return { id, campaign: await attachMyPledge(campaign, viewerAddress) }
  } catch (error) {
    if (error instanceof SdkError && error.type === 'lookup') return { id, campaign: undefined }
    return { id, failure: readFailure(id, error) }
  }
}

/** One page's campaigns and failures plus how many ids the scan consumed. */
interface ListScan {
  campaigns: CampaignViewModel[]
  failures: CampaignReadFailure[]
  scanned: number
}

/**
 * Add one batch of reads to the page, stopping at the page end so unprocessed ids stay for `nextOffset`.
 *
 * @param reads Batch results in id order.
 * @param scan Running page.
 * @param pageSize Campaigns the page needs.
 * @returns False once the page is full.
 */
function collectPage(reads: readonly CampaignRead[], scan: ListScan, pageSize: number): boolean {
  for (const entry of reads) {
    scan.scanned += 1
    if ('failure' in entry) {
      scan.failures.push(entry.failure)
      continue
    }
    if (entry.campaign === undefined) continue
    scan.campaigns.push(entry.campaign)
    if (scan.campaigns.length >= pageSize) return false
  }
  return true
}

/**
 * Scan registered ids in order until the page fills, the ids end, or the filter-scan cap is reached.
 *
 * @param ids Registered ids in ascending order.
 * @param offset Ids to skip.
 * @param pageSize Campaigns the page needs.
 * @param maxScan Ids this page may read.
 * @param context Chain timestamp, viewer, and filters.
 * @param context.nowSeconds Chain timestamp.
 * @param context.viewerAddress Connected wallet address, if any.
 * @param context.status Requested display status, if any.
 * @param context.hidden Creator addresses hidden by catalog moderation.
 * @returns The page campaigns, failures, and consumed id count.
 */
async function scanRegistered(
  ids: readonly bigint[],
  offset: number,
  pageSize: number,
  maxScan: number,
  context: {
    nowSeconds: bigint
    viewerAddress: string | undefined
    status: CampaignStatus | undefined
    hidden: ReadonlySet<string>
  },
): Promise<ListScan> {
  const scan: ListScan = { campaigns: [], failures: [], scanned: 0 }
  const readOptions = { status: context.status, hidden: context.hidden }
  // Read chunk by chunk and stop at the page end, so a filtered page scans a bounded number of ids instead of the whole registry.
  while (offset + scan.scanned < ids.length && scan.scanned < maxScan && scan.campaigns.length < pageSize) {
    const remaining = Math.min(INDEXER_CONCURRENCY, ids.length - offset - scan.scanned, maxScan - scan.scanned)
    const batch = ids.slice(offset + scan.scanned, offset + scan.scanned + remaining)
    // One bad id must not blank the list: the per-id read logs its own failure and the readable campaigns stay.
    const reads = await mapInChunks(batch, (id) => readRegistered(id, context.nowSeconds, context.viewerAddress, readOptions))
    if (!collectPage(reads, scan, pageSize)) break
  }
  return scan
}

/**
 * List campaigns by direct lookup of registered ids.
 *
 * @param registryId Registry application id.
 * @param viewerAddress Connected wallet address, if any.
 * @param options Paging, status filter, and hidden creators.
 * @returns The list result and the registered id count.
 */
async function listRegistered(
  registryId: bigint,
  viewerAddress: string | undefined,
  options: CampaignListOptions,
): Promise<{ result: CampaignListResult; registeredCount: number }> {
  const { offset, limit } = pageBounds(options)
  const maxScan = limit === undefined ? undefined : limit * PAGE_SCAN_FACTOR
  // Scan only the ids this page can reach, so a flooded registry does not turn one page into thousands of box reads.
  const maxIds = maxScan === undefined ? Number.POSITIVE_INFINITY : offset + maxScan
  // Timestamp and registry are independent: fetch together so first paint waits on one round-trip, not two.
  const [now, registered] = await Promise.all([fetchChainTimestamp(), fetchRegisteredCampaignIdsUpTo(registryId, maxIds)])
  // Ids ascend with registration order, so sorting keeps offsets stable when the indexer returns boxes in another order.
  const ids = [...registered.ids].sort((a, b) => (a < b ? -1 : 1))
  const pageSize = limit ?? ids.length
  const scan = await scanRegistered(ids, offset, pageSize, maxScan ?? ids.length, {
    nowSeconds: now,
    viewerAddress,
    status: options.status,
    hidden: new Set(options.hiddenCreators ?? []),
  })
  const moreIds = offset + scan.scanned < ids.length || !registered.complete
  const nextOffset = limit !== undefined && moreIds ? offset + scan.scanned : undefined
  return {
    result: {
      campaigns: scan.campaigns,
      nowSeconds: now,
      failures: scan.failures,
      truncated: false,
      ...(nextOffset === undefined ? {} : { nextOffset }),
    },
    registeredCount: ids.length,
  }
}

/**
 * List campaigns. With a Registry, look up registered ids in pages and keep readable campaigns when one lookup fails; without one, scan applications (small chains only).
 *
 * @param viewerAddress Connected wallet address, if any.
 * @param options Paging, status filter, and hidden creators; a page bounds the registry reads.
 * @returns The campaign page, the chain timestamp used to derive it, and any per-campaign failures.
 */
export function listCampaigns(viewerAddress?: string, options: CampaignListOptions = {}): Promise<CampaignListResult> {
  const readLog = startRead(LIST_CAMPAIGNS)
  return read({ operation: LIST_CAMPAIGNS }, async () => {
    const registryId = getSdkConfig().registryAppId
    const { result, registeredCount } =
      registryId <= 0n
        ? { result: await listWithoutRegistry(viewerAddress, options), registeredCount: 0 }
        : await listRegistered(registryId, viewerAddress, options)
    readLog.success({
      registryAppId: registryId.toString(),
      registeredCount,
      returnedCount: result.campaigns.length,
      failedCount: result.failures.length,
    })
    // The cached paint only serves the default first page; a filtered or later page must not replace it.
    if (cachesBaseList(options)) setCachedCampaigns(result)
    return result
  })
}

/** A campaign read, or the expected lookup outcome that replaced it. */
type CampaignLookup = { campaign: CampaignViewModel } | { missing: 'not-indexed' | typeof LOOKUP_CODES.notACampaign }

/**
 * Fetch a single campaign by app id.
 *
 * @param appId Campaign application id.
 * @param nowSeconds Current UNIX timestamp (seconds).
 * @param viewerAddress Connected wallet address, if any.
 * @returns The campaign.
 * @throws {SdkError} With `type: 'lookup'` and code `campaign-not-found`, `campaign-not-indexed`, or `not-a-campaign`.
 */
export async function fetchCampaign(appId: bigint, nowSeconds: bigint, viewerAddress?: string): Promise<CampaignViewModel> {
  const readLog = startRead(FETCH_CAMPAIGN, { appId })
  const loadCampaign = async (): Promise<CampaignLookup> => {
    // Deleted apps are excluded by default - include them so the detail page renders the deleted state (backers refund from the vault after deletion).
    const response = await getSdkConfig().algorand.client.indexer.lookupApplications(appId).includeAll(true).do()
    const app = response.application
    if (!app) {
      readLog.skip(LOOKUP_CODES.campaignNotIndexed)
      return { missing: 'not-indexed' }
    }
    if (app.deleted === true) {
      // Global state is gone: recover from history so this agrees with what the deleted section of the list renders.
      const recovered = campaignFromHeader(await headerFromApplication(app), nowSeconds)
      const campaign = await attachMyPledge(recovered, viewerAddress)
      readLog.success({ deleted: campaign.deleted === true, status: campaign.status })
      return { campaign }
    }

    const campaign = campaignFromApplication(app, nowSeconds)
    if (campaign === undefined) {
      readLog.skip(LOOKUP_CODES.notACampaign)
      return { missing: LOOKUP_CODES.notACampaign }
    }
    const withPledge = await attachMyPledge(campaign, viewerAddress)
    readLog.success({ deleted: withPledge.deleted === true, status: withPledge.status })
    return { campaign: withPledge }
  }
  const lookup = await read({ operation: FETCH_CAMPAIGN, appId, skip: LOOKUP_CODES.campaignNotFound }, () => retryTransient(loadCampaign))
  if (lookup === undefined) throw lookupError(FETCH_CAMPAIGN, LOOKUP_CODES.campaignNotFound, appId)
  if ('missing' in lookup) {
    throw lookupError(FETCH_CAMPAIGN, lookup.missing === 'not-indexed' ? LOOKUP_CODES.campaignNotIndexed : LOOKUP_CODES.notACampaign, appId)
  }
  return lookup.campaign
}

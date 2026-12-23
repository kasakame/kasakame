import { fetchChainTimestamp } from '../../../lib/algorand'
import type { CatalogCampaignEntry, CatalogMetadata, CatalogStatusFilter, ModerationLists } from '../../../lib/backend'
import { fetchCatalogCampaigns } from '../../../lib/backend'
import type { CampaignListOptions, CampaignListResult, CampaignViewModel } from '../../../lib/campaign'
import { listCampaigns } from '../../../lib/campaign'
import { loadCampaignMetadata } from '../shared/useCampaignMetadata'
import type { BrowseFilters, BrowseSort } from './browseFilters'
import { ALL_STATUSES } from './browseFilters'

const MAX_REFILL_PAGES = 4

const CATALOG_STATUS_FILTERS: Record<BrowseFilters['status'], CatalogStatusFilter | undefined> = {
  [ALL_STATUSES]: undefined,
  open: 'live',
  successful: 'funded',
  failed: 'failed',
}

interface BrowsePageResult {
  campaigns: CampaignViewModel[]
  metadata: ReadonlyMap<bigint, CatalogMetadata>
  nowSeconds: bigint
  failures: CampaignListResult['failures']
  nextOffset?: number
}

/**
 * Whether a campaign survives backend moderation lists.
 *
 * @param campaign Campaign view.
 * @param moderation Blocked creators and hidden campaign ids.
 * @returns True when the creator and campaign are not hidden.
 */
export function isVisible(campaign: CampaignViewModel, moderation: ModerationLists): boolean {
  return !moderation.blockedCreators.has(campaign.creator) && !moderation.hiddenCampaignIds.has(campaign.id)
}

/**
 * Load one visible on-chain browse page, reading a bounded number of further SDK pages when individually hidden campaigns leave the page short.
 *
 * @param options Paging, status, and blocked-creator filters passed to the SDK.
 * @param moderation Blocked creators and hidden campaign ids read from backend moderation.
 * @returns The refilled page with hidden campaigns and their failures removed.
 */
export async function listVisibleCampaigns(
  options: CampaignListOptions & { offset: number; limit: number },
  moderation: ModerationLists,
): Promise<CampaignListResult> {
  if (moderation.hiddenCampaignIds.size === 0) return listCampaigns(undefined, options)
  const campaigns: CampaignViewModel[] = []
  const failures: CampaignListResult['failures'] = []
  let pageOffset = options.offset
  let remaining = options.limit
  let pagesRead = 1
  let result = await listCampaigns(undefined, { ...options, offset: pageOffset, limit: remaining })
  for (;;) {
    campaigns.push(...result.campaigns.filter((campaign) => isVisible(campaign, moderation)))
    failures.push(...result.failures.filter((failure) => !moderation.hiddenCampaignIds.has(failure.appId)))
    const { nextOffset } = result
    if (campaigns.length >= options.limit || nextOffset === undefined || pagesRead >= MAX_REFILL_PAGES) {
      return { campaigns, nowSeconds: result.nowSeconds, failures, ...(nextOffset === undefined ? {} : { nextOffset }) }
    }
    remaining = options.limit - campaigns.length
    pageOffset = nextOffset
    pagesRead += 1
    result = await listCampaigns(undefined, { ...options, offset: pageOffset, limit: remaining })
  }
}

function compareIdsDescending(left: CampaignViewModel, right: CampaignViewModel): number {
  return Number(right.id > left.id) - Number(left.id > right.id)
}

function compareIdsAscending(left: CampaignViewModel, right: CampaignViewModel): number {
  return Number(left.id > right.id) - Number(right.id > left.id)
}

function compareEndingSoon(left: CampaignViewModel, right: CampaignViewModel): number {
  const endedOrder = Number(left.status !== 'open') - Number(right.status !== 'open')
  if (endedOrder) return endedOrder
  const deadlineOrder = Number(left.deadlineSeconds > right.deadlineSeconds) - Number(right.deadlineSeconds > left.deadlineSeconds)
  if (deadlineOrder) return deadlineOrder
  return compareIdsAscending(left, right)
}

function compareMostFunded(left: CampaignViewModel, right: CampaignViewModel): number {
  const raisedOrder = Number(right.raisedMicroAlgos > left.raisedMicroAlgos) - Number(left.raisedMicroAlgos > right.raisedMicroAlgos)
  if (raisedOrder) return raisedOrder
  return compareIdsDescending(left, right)
}

function compareCampaigns(left: CampaignViewModel, right: CampaignViewModel, sort: BrowseSort): number {
  if (sort === 'newest') return compareIdsDescending(left, right)
  if (sort === 'ending-soon') return compareEndingSoon(left, right)
  return compareMostFunded(left, right)
}

function sortCampaigns(campaigns: readonly CampaignViewModel[], sort: BrowseSort): CampaignViewModel[] {
  return [...campaigns].sort((left, right) => compareCampaigns(left, right, sort))
}

async function filterByCategory(
  campaigns: readonly CampaignViewModel[],
  category: string,
): Promise<{ campaigns: CampaignViewModel[]; metadata: Map<bigint, CatalogMetadata> }> {
  const normalized = category.toLowerCase()
  const entries = await Promise.all(
    campaigns.map(async (campaign) => ({ campaign, metadata: await loadCampaignMetadata(campaign.metadataUri) })),
  )
  const matching: CampaignViewModel[] = []
  const metadata = new Map<bigint, CatalogMetadata>()
  for (const { campaign, metadata: loaded } of entries) {
    if (loaded?.category?.toLowerCase() === normalized) {
      matching.push(campaign)
      metadata.set(campaign.id, loaded)
    }
  }
  return { campaigns: matching, metadata }
}

async function loadChainPage(
  options: CampaignListOptions & { offset: number; limit: number },
  filters: BrowseFilters,
  moderation: ModerationLists,
): Promise<BrowsePageResult> {
  if (filters.category === '') {
    const result = await listVisibleCampaigns(options, moderation)
    return { ...result, campaigns: sortCampaigns(result.campaigns, filters.sort), metadata: new Map() }
  }
  const campaigns: CampaignViewModel[] = []
  const metadata = new Map<bigint, CatalogMetadata>()
  const failures: CampaignListResult['failures'] = []
  let pageOffset = options.offset
  let remaining = options.limit
  let pagesRead = 1
  for (;;) {
    const result = await listVisibleCampaigns({ ...options, offset: pageOffset, limit: remaining }, moderation)
    failures.push(...result.failures)
    const matching = await filterByCategory(result.campaigns, filters.category)
    campaigns.push(...matching.campaigns)
    for (const [id, value] of matching.metadata) metadata.set(id, value)
    const { nextOffset } = result
    if (campaigns.length >= options.limit || nextOffset === undefined || pagesRead >= MAX_REFILL_PAGES) {
      return {
        campaigns: sortCampaigns(campaigns, filters.sort),
        metadata,
        nowSeconds: result.nowSeconds,
        failures,
        ...(nextOffset === undefined ? {} : { nextOffset }),
      }
    }
    remaining = options.limit - campaigns.length
    pageOffset = nextOffset
    pagesRead += 1
  }
}

function collectCatalogEntries(
  entries: readonly CatalogCampaignEntry[],
  campaigns: CampaignViewModel[],
  metadata: Map<bigint, CatalogMetadata>,
): void {
  for (const entry of entries) {
    // Deleted campaigns stay in the on-chain vault enumeration so refund access does not depend on catalog visibility.
    if (entry.campaign.deleted === true) continue
    campaigns.push(entry.campaign)
    if (entry.metadata !== null) metadata.set(entry.campaign.id, entry.metadata)
  }
}

async function loadCatalogPage(
  options: CampaignListOptions & { offset: number; limit: number },
  filters: BrowseFilters,
): Promise<BrowsePageResult | undefined> {
  const status = CATALOG_STATUS_FILTERS[filters.status]
  const campaigns: CampaignViewModel[] = []
  const metadata = new Map<bigint, CatalogMetadata>()
  let pageOffset = options.offset
  let remaining = options.limit
  let pagesRead = 1
  let nextOffset: number | undefined
  for (;;) {
    const catalog = await fetchCatalogCampaigns({
      offset: pageOffset,
      limit: remaining,
      ...(status === undefined ? {} : { status }),
      ...(filters.category === '' ? {} : { category: filters.category }),
      ...(filters.sort === 'newest' ? {} : { sort: filters.sort }),
    })
    if (catalog === undefined || catalog.stale) return undefined
    collectCatalogEntries(catalog.campaigns, campaigns, metadata)
    const { nextOffset: pageNext } = catalog
    nextOffset = pageNext
    if (campaigns.length >= options.limit || nextOffset === undefined || pagesRead >= MAX_REFILL_PAGES) break
    remaining = options.limit - campaigns.length
    pageOffset = nextOffset
    pagesRead += 1
  }
  return {
    campaigns,
    metadata,
    nowSeconds: await fetchChainTimestamp(),
    failures: [],
    ...(nextOffset === undefined ? {} : { nextOffset }),
  }
}

/**
 * Load one browse page from the backend catalog when available and fresh, falling back to the on-chain/SDK page.
 *
 * @param options Paging, status, and blocked-creator filters passed to the SDK fallback.
 * @param filters Active browse status, category, and sort selections.
 * @param moderation Blocked creators and hidden campaign ids for the fallback path.
 * @returns The page campaigns with cached catalog metadata and chain timestamp.
 */
export async function loadBrowsePage(
  options: CampaignListOptions & { offset: number; limit: number },
  filters: BrowseFilters,
  moderation: ModerationLists,
): Promise<BrowsePageResult> {
  const catalog = await loadCatalogPage(options, filters)
  if (catalog !== undefined) return catalog
  return loadChainPage(options, filters, moderation)
}

import { fetchChainTimestamp } from '../../../lib/algorand'
import type { CatalogCampaignEntry, CatalogMetadata, CatalogStatusFilter, ModerationLists } from '../../../lib/backend'
import { fetchCatalogCampaigns } from '../../../lib/backend'
import type { CampaignListOptions, CampaignListResult, CampaignViewModel } from '../../../lib/campaign'
import { listCampaigns } from '../../../lib/campaign'
import type { StatusFilter } from './useCatalogPage'
import { ALL_STATUSES } from './useCatalogPage'

const MAX_REFILL_PAGES = 4

const CATALOG_STATUS_FILTERS: Record<StatusFilter, CatalogStatusFilter | undefined> = {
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
  status: CatalogStatusFilter | undefined,
): Promise<BrowsePageResult | undefined> {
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
    })
    if (catalog === undefined) return undefined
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
 * Load one browse page from the backend catalog when available, falling back to the on-chain/SDK page.
 *
 * @param options Paging and filters passed to the SDK fallback.
 * @param statusFilter Active browse status filter.
 * @param moderation Blocked creators and hidden campaign ids for the fallback path.
 * @returns The page campaigns with cached catalog metadata and chain timestamp.
 */
export async function loadBrowsePage(
  options: CampaignListOptions & { offset: number; limit: number },
  statusFilter: StatusFilter,
  moderation: ModerationLists,
): Promise<BrowsePageResult> {
  const catalog = await loadCatalogPage(options, CATALOG_STATUS_FILTERS[statusFilter])
  if (catalog !== undefined) return catalog
  const result = await listVisibleCampaigns(options, moderation)
  return { ...result, metadata: new Map() }
}

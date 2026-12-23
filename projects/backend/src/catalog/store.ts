import type { Pool } from 'pg'
import type { CatalogCampaign, CatalogSort, CatalogStatusFilter } from './schemas.ts'
import { getCatalogSyncStatus } from './watcher/store.ts'

const FUNDED_OUTCOMES = "('funded', 'claimed')"
const FAILED_OUTCOMES = "('failed', 'aborted')"
const CATALOG_COLUMNS = `app_id, creator, title, metadata_uri, description, category, image,
  goal::text AS goal, hard_cap::text AS hard_cap, starts_at::text AS starts_at, deadline::text AS deadline,
  status, outcome, raised::text AS raised, backer_count, created_at, updated_at`
// Moderation hides non-deleted rows; deleted refundable rows stay visible so backers keep refund access.
const VISIBLE_CATALOG_ROW = `(
  (
    NOT EXISTS (SELECT 1 FROM blocked_addresses WHERE blocked_addresses.address = campaign_catalog.creator)
    AND NOT EXISTS (SELECT 1 FROM hidden_campaigns WHERE hidden_campaigns.app_id = campaign_catalog.app_id)
  )
  OR (
    campaign_catalog.status = 'deleted'
    AND campaign_catalog.raised > 0
    AND campaign_catalog.outcome IN ${FAILED_OUTCOMES}
  )
)`
const SEARCH_EXPRESSION = `lower(campaign_catalog.title || ' ' || COALESCE(campaign_catalog.description, '') || ' ' || COALESCE(campaign_catalog.category, ''))`
const STATUS_FILTERS: Record<CatalogStatusFilter, string> = {
  live: "campaign_catalog.status = 'live'",
  ended: "campaign_catalog.status = 'ended'",
  deleted: "campaign_catalog.status = 'deleted'",
  funded: `campaign_catalog.status = 'ended' AND campaign_catalog.outcome IN ${FUNDED_OUTCOMES}`,
  failed: `campaign_catalog.status = 'ended' AND campaign_catalog.outcome IN ${FAILED_OUTCOMES}`,
}
const SORT_ORDERS: Record<CatalogSort, string> = {
  newest: 'campaign_catalog.created_at DESC, length(campaign_catalog.app_id) DESC, campaign_catalog.app_id DESC',
  'ending-soon':
    "CASE WHEN campaign_catalog.status = 'live' THEN 0 ELSE 1 END, campaign_catalog.deadline ASC, length(campaign_catalog.app_id) ASC, campaign_catalog.app_id ASC",
  'most-funded': 'campaign_catalog.raised DESC, length(campaign_catalog.app_id) DESC, campaign_catalog.app_id DESC',
}

/** Browse query options for the campaign catalog. */
export interface CatalogListOptions {
  limit: number
  offset: number
  status?: CatalogStatusFilter | undefined
  category?: string | undefined
  search?: string | undefined
  sort: CatalogSort
}

/** One page of catalog campaigns plus the next offset when more rows exist. */
interface CatalogListResult {
  campaigns: CatalogCampaign[]
  next_offset: number | null
}

/** Freshness metadata for the persisted catalog. */
interface CatalogFreshness {
  synced_at: string | null
  stale: boolean
}

interface CatalogRow extends Omit<CatalogCampaign, 'created_at' | 'updated_at'> {
  created_at: Date
  updated_at: Date
}

function escapeLikePattern(value: string): string {
  return value.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_')
}

function mapCatalogRow(row: CatalogRow): CatalogCampaign {
  return {
    ...row,
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
  }
}

/**
 * List visible catalog campaigns with optional status, category, search, and sort controls.
 *
 * @param options Paging, filter, and sort options.
 * @param pool Postgres pool.
 * @returns The page of campaigns and the next offset when another page exists.
 */
export async function listCatalogCampaigns(options: CatalogListOptions, pool: Pool): Promise<CatalogListResult> {
  const clauses = [VISIBLE_CATALOG_ROW]
  const params: (string | number)[] = []
  const addParam = (value: string | number): string => {
    params.push(value)
    return `$${String(params.length)}`
  }
  if (options.status !== undefined) clauses.push(STATUS_FILTERS[options.status])
  if (options.category !== undefined) {
    clauses.push(`lower(campaign_catalog.category) = lower(${addParam(options.category)})`)
  }
  if (options.search !== undefined) {
    const pattern = `%${escapeLikePattern(options.search)}%`
    clauses.push(`${SEARCH_EXPRESSION} LIKE lower(${addParam(pattern)}) ESCAPE '\\'`)
  }
  const limitPlaceholder = addParam(options.limit + 1)
  const offsetPlaceholder = addParam(options.offset)
  const { rows } = await pool.query<CatalogRow>(
    `SELECT ${CATALOG_COLUMNS} FROM campaign_catalog
     WHERE ${clauses.join(' AND ')}
     ORDER BY ${SORT_ORDERS[options.sort]}
     LIMIT ${limitPlaceholder} OFFSET ${offsetPlaceholder}`,
    params,
  )
  const hasMore = rows.length > options.limit
  const page = hasMore ? rows.slice(0, options.limit) : rows
  return {
    campaigns: page.map(mapCatalogRow),
    next_offset: hasMore ? options.offset + options.limit : null,
  }
}

/**
 * Read catalog sync freshness from the persisted watcher checkpoint without calling chain endpoints.
 *
 * @param pool Postgres pool.
 * @param stalenessThresholdMs Maximum accepted age of the last successful sync.
 * @returns Last sync timestamp and whether it is missing or older than the threshold.
 */
export async function getCatalogFreshness(pool: Pool, stalenessThresholdMs: number): Promise<CatalogFreshness> {
  const { lastSyncedAt, stale } = await getCatalogSyncStatus(pool, stalenessThresholdMs)
  return {
    synced_at: lastSyncedAt?.toISOString() ?? null,
    stale,
  }
}

/**
 * Fetch one visible catalog campaign by app ID; moderation-hidden non-deleted rows return null, while refundable deleted rows stay visible.
 *
 * @param appId Decimal campaign app ID.
 * @param pool Postgres pool.
 * @returns The catalog campaign, or null when missing or hidden.
 */
export async function getCatalogCampaign(appId: string, pool: Pool): Promise<CatalogCampaign | null> {
  const { rows } = await pool.query<CatalogRow>(
    `SELECT ${CATALOG_COLUMNS} FROM campaign_catalog WHERE app_id = $1 AND ${VISIBLE_CATALOG_ROW}`,
    [appId],
  )
  const [row] = rows
  return row === undefined ? null : mapCatalogRow(row)
}

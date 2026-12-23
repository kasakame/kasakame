import { MAX_UINT64 } from '@kasakame/constants'
import { isRecord } from '../../utils/isRecord'
import type { CampaignStatus, CampaignViewModel } from '../campaign'
import { logDebug } from '../log'
import { backendFetch, backendUrl, HTTP_OK, readJson, statusFailure } from './client'

const CATALOG_TIMEOUT_MS = 5_000
const DECIMAL = /^\d+$/u
const POSITIVE_DECIMAL = /^[1-9]\d*$/u

/** Cached metadata fields served by the campaign catalog. */
export interface CatalogMetadata {
  description?: string | undefined
  category?: string | undefined
  image?: string | undefined
}

/** One catalog campaign mapped to the frontend view model plus its cached metadata. */
export interface CatalogCampaignEntry {
  campaign: CampaignViewModel
  metadata: CatalogMetadata | null
}

/** One catalog browse page. */
export interface CatalogCampaignPage {
  campaigns: CatalogCampaignEntry[]
  nextOffset: number | undefined
  stale: boolean
}

/** Status filter accepted by the catalog browse endpoint. */
export type CatalogStatusFilter = 'live' | 'ended' | 'deleted' | 'funded' | 'failed'

/** Sort order accepted by the catalog browse endpoint. */
export type CatalogSort = 'newest' | 'ending-soon' | 'most-funded'

/** Browse paging, filter, and sort options for the catalog. */
export interface CatalogBrowseOptions {
  offset: number
  limit: number
  status?: CatalogStatusFilter
  category?: string
  sort?: CatalogSort
}

function parseUint(value: unknown, pattern: RegExp = DECIMAL): bigint | undefined {
  if (typeof value !== 'string' || !pattern.test(value)) return undefined
  const parsed = BigInt(value)
  return parsed <= MAX_UINT64 ? parsed : undefined
}

function parseOptionalUint(value: unknown): bigint | null | undefined {
  return value === null ? null : parseUint(value)
}

function parseNullableString(value: unknown): string | null | undefined {
  if (value === null) return null
  return typeof value === 'string' ? value : undefined
}

function parseStatus(value: unknown): 'live' | 'ended' | 'deleted' | undefined {
  return value === 'live' || value === 'ended' || value === 'deleted' ? value : undefined
}

function parseOutcome(value: unknown): 'funded' | 'failed' | 'aborted' | 'claimed' | null | undefined {
  if (value === null) return null
  return value === 'funded' || value === 'failed' || value === 'aborted' || value === 'claimed' ? value : undefined
}

function displayStatus(
  status: 'live' | 'ended' | 'deleted',
  outcome: 'funded' | 'failed' | 'aborted' | 'claimed' | null,
): { status: CampaignStatus; claimed: boolean } {
  if (outcome === 'claimed') return { status: 'successful', claimed: true }
  if (status === 'live') return { status: 'open', claimed: false }
  if (outcome === 'funded') return { status: 'successful', claimed: false }
  return { status: 'failed', claimed: false }
}

function metadataFrom(description: string | null, category: string | null, image: string | null): CatalogMetadata | null {
  const metadata: CatalogMetadata = {}
  if (description !== null) metadata.description = description
  if (category !== null) metadata.category = category
  if (image !== null) metadata.image = image
  return description === null && category === null && image === null ? null : metadata
}

function isValidBackerCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0
}

function parseCatalogNumbers(json: Record<string, unknown>) {
  const id = parseUint(json.app_id, POSITIVE_DECIMAL)
  const goal = parseUint(json.goal)
  const raised = parseUint(json.raised)
  const deadline = parseUint(json.deadline)
  const hardCap = parseOptionalUint(json.hard_cap)
  const startsAt = parseOptionalUint(json.starts_at)
  if (
    id === undefined ||
    goal === undefined ||
    raised === undefined ||
    deadline === undefined ||
    hardCap === undefined ||
    startsAt === undefined
  ) {
    return
  }
  return { id, goal, raised, deadline, hardCap, startsAt }
}

function parseCatalogStrings(json: Record<string, unknown>) {
  const status = parseStatus(json.status)
  const outcome = parseOutcome(json.outcome)
  const description = parseNullableString(json.description)
  const category = parseNullableString(json.category)
  const image = parseNullableString(json.image)
  if (
    typeof json.creator !== 'string' ||
    typeof json.title !== 'string' ||
    typeof json.metadata_uri !== 'string' ||
    !isValidBackerCount(json.backer_count) ||
    typeof json.created_at !== 'string' ||
    typeof json.updated_at !== 'string' ||
    status === undefined ||
    outcome === undefined ||
    description === undefined ||
    category === undefined ||
    image === undefined
  ) {
    return
  }
  return { creator: json.creator, title: json.title, metadataUri: json.metadata_uri, status, outcome, description, category, image }
}

function parseCatalogCampaign(json: unknown): CatalogCampaignEntry | undefined {
  if (!isRecord(json)) return undefined
  const numbers = parseCatalogNumbers(json)
  const strings = parseCatalogStrings(json)
  if (numbers === undefined || strings === undefined) return undefined
  const { id, goal, raised, deadline, hardCap, startsAt } = numbers
  const { creator, title, metadataUri, status, outcome, description, category, image } = strings
  const display = displayStatus(status, outcome)
  return {
    campaign: {
      id,
      creator,
      title,
      metadataUri,
      goalMicroAlgos: goal,
      raisedMicroAlgos: raised,
      deadlineSeconds: deadline,
      ...(startsAt === null || startsAt === 0n ? {} : { startsAtSeconds: startsAt }),
      ...(hardCap === null || hardCap === 0n
        ? {}
        : { hardCapMicroAlgos: hardCap, remainingCapacityMicroAlgos: hardCap > raised ? hardCap - raised : 0n }),
      status: display.status,
      claimed: display.claimed,
      deleted: status === 'deleted',
    },
    metadata: metadataFrom(description, category, image),
  }
}

function parseCatalogPage(json: unknown): CatalogCampaignPage | undefined {
  if (!isRecord(json) || !Array.isArray(json.campaigns) || typeof json.stale !== 'boolean') return undefined
  const nextOffset = json.next_offset
  if (nextOffset !== null && (typeof nextOffset !== 'number' || !Number.isInteger(nextOffset) || nextOffset < 0)) return undefined
  const campaigns: CatalogCampaignEntry[] = []
  for (const item of json.campaigns) {
    const entry = parseCatalogCampaign(item)
    if (entry === undefined) return undefined
    campaigns.push(entry)
  }
  return { campaigns, nextOffset: nextOffset ?? undefined, stale: json.stale }
}

/**
 * Read a page of campaigns from the optional backend catalog.
 *
 * @param options Paging and status filter options.
 * @returns The mapped page, or undefined when the backend is unconfigured, unreachable, or sends a malformed response.
 */
export async function fetchCatalogCampaigns(options: CatalogBrowseOptions): Promise<CatalogCampaignPage | undefined> {
  const base = backendUrl()
  if (base === '') return undefined
  const init = { signal: AbortSignal.timeout(CATALOG_TIMEOUT_MS) }
  const params = new URLSearchParams({ limit: options.limit.toString(), offset: options.offset.toString() })
  if (options.status !== undefined) params.set('status', options.status)
  if (options.category !== undefined) params.set('category', options.category)
  if (options.sort !== undefined) params.set('sort', options.sort)
  try {
    const response = await backendFetch(`${base}/campaigns?${params.toString()}`, init)
    return response.status === HTTP_OK ? parseCatalogPage(await readJson(response)) : undefined
  } catch {
    return undefined
  }
}

/**
 * Read one campaign from the optional backend catalog.
 *
 * @param appId Campaign app id.
 * @returns The mapped campaign and cached metadata, or undefined when the backend is unconfigured, unreachable, or has no visible row.
 */
export async function fetchCatalogCampaign(appId: bigint): Promise<CatalogCampaignEntry | undefined> {
  const base = backendUrl()
  if (base === '') return undefined
  try {
    const response = await backendFetch(`${base}/campaigns/${appId.toString()}`, {
      signal: AbortSignal.timeout(CATALOG_TIMEOUT_MS),
    })
    return response.status === HTTP_OK ? parseCatalogCampaign(await readJson(response)) : undefined
  } catch {
    return undefined
  }
}

/**
 * Send a best-effort catalog refresh hint after a confirmed campaign mutation.
 *
 * @param appId Campaign app id.
 * @returns Resolves after the hint settles; non-200 and network failures are swallowed.
 */
export async function syncCatalogCampaign(appId: bigint): Promise<void> {
  const base = backendUrl()
  if (base === '') return
  try {
    const response = await backendFetch(`${base}/campaigns/${appId.toString()}/sync`, {
      method: 'POST',
      keepalive: true,
      signal: AbortSignal.timeout(CATALOG_TIMEOUT_MS),
    })
    if (response.status !== HTTP_OK) logDebug('catalog-sync', statusFailure(response.status))
  } catch (error) {
    logDebug('catalog-sync', error)
  }
}

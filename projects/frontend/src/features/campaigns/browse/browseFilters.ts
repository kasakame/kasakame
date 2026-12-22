import type { CampaignStatus } from '../../../lib/campaign'
import { CATEGORIES } from '../shared/metadata'

/** Status filter value: every status, or one display status. */
export const ALL_STATUSES = 'all'
export type StatusFilter = typeof ALL_STATUSES | CampaignStatus

export type BrowseSort = 'newest' | 'ending-soon' | 'most-funded'

export interface BrowseFilters {
  status: StatusFilter
  category: string
  sort: BrowseSort
}

export const DEFAULT_BROWSE_FILTERS: BrowseFilters = {
  status: ALL_STATUSES,
  category: '',
  sort: 'newest',
}

export const STATUS_OPTIONS: readonly { value: StatusFilter; label: string }[] = [
  { value: ALL_STATUSES, label: 'All statuses' },
  { value: 'open', label: 'Active' },
  { value: 'successful', label: 'Funded' },
  { value: 'failed', label: 'Failed' },
]

export const SORT_OPTIONS: readonly { value: BrowseSort; label: string }[] = [
  { value: 'newest', label: 'Newest' },
  { value: 'ending-soon', label: 'Ending soon' },
  { value: 'most-funded', label: 'Most funded' },
]

/**
 * Parse a sort selector value, falling back to newest for unknown input.
 *
 * @param value Raw sort query or select value.
 * @returns The normalized sort selection.
 */
export function parseBrowseSort(value: string | null): BrowseSort {
  return SORT_OPTIONS.find((option) => option.value === value)?.value ?? 'newest'
}

const STATUS_PARAM = 'status'
const CATEGORY_PARAM = 'category'
const SORT_PARAM = 'sort'

const STATUS_BY_QUERY = new Map<string, StatusFilter>([
  ['active', 'open'],
  ['funded', 'successful'],
  ['failed', 'failed'],
])

const QUERY_BY_STATUS: Record<StatusFilter, string | undefined> = {
  [ALL_STATUSES]: undefined,
  open: 'active',
  successful: 'funded',
  failed: 'failed',
}

function canonicalCategory(value: string): string {
  const normalized = value.trim().toLowerCase()
  if (normalized === '') return ''
  return CATEGORIES.find((category) => category.toLowerCase() === normalized) ?? ''
}

/**
 * Read browse filters from URL query parameters. Unknown or malformed values fall back to their default.
 *
 * @param params Current URL query parameters.
 * @returns Normalized browse status, category, and sort filters.
 */
export function parseBrowseFilters(params: URLSearchParams): BrowseFilters {
  const rawStatus = params.get(STATUS_PARAM)
  const rawCategory = params.get(CATEGORY_PARAM)
  const status = rawStatus === null ? undefined : STATUS_BY_QUERY.get(rawStatus)
  return {
    status: status ?? ALL_STATUSES,
    category: rawCategory === null ? '' : canonicalCategory(rawCategory),
    sort: parseBrowseSort(params.get(SORT_PARAM)),
  }
}

/**
 * Serialize non-default browse filters into canonical URL query parameters.
 *
 * @param filters Active browse filters.
 * @returns Query parameters containing only non-default selections.
 */
export function serializeBrowseFilters(filters: BrowseFilters): URLSearchParams {
  const params = new URLSearchParams()
  const status = QUERY_BY_STATUS[filters.status]
  if (status !== undefined) params.set(STATUS_PARAM, status)
  const category = canonicalCategory(filters.category)
  if (category !== '') params.set(CATEGORY_PARAM, category)
  if (filters.sort !== 'newest') params.set(SORT_PARAM, filters.sort)
  return params
}

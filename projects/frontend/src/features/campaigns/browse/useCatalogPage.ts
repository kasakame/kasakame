import { useState } from 'react'
import type { CampaignStatus } from '../../../lib/campaign'

/** Status filter value: every status, or one display status. */
export const ALL_STATUSES = 'all'
export type StatusFilter = typeof ALL_STATUSES | CampaignStatus

/** The browse catalog's paging and status-filter state. */
export interface CatalogPage {
  /** Registered campaigns to skip. */
  offset: number
  /** Active status filter. */
  statusFilter: StatusFilter
  /** 1-based page number. */
  page: number
  /** Offset for the next page; absent on the last page. */
  nextOffset: number | undefined
  setNextOffset: (offset: number | undefined) => void
  changeStatus: (status: StatusFilter) => void
  nextPage: () => void
  previousPage: () => void
}

/**
 * Track the browse page offset and status filter; a filter change returns to the first page.
 *
 * @returns The current page state and its transitions.
 */
export function useCatalogPage(): CatalogPage {
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(ALL_STATUSES)
  const [pageOffsets, setPageOffsets] = useState<number[]>([0])
  const [nextOffset, setNextOffset] = useState<number | undefined>(undefined)
  /* v8 ignore next - pageOffsets always holds at least the first page */
  const offset = pageOffsets[pageOffsets.length - 1] ?? 0
  return {
    offset,
    statusFilter,
    page: pageOffsets.length,
    nextOffset,
    setNextOffset,
    changeStatus(status) {
      setStatusFilter(status)
      setPageOffsets([0])
      setNextOffset(undefined)
    },
    nextPage() {
      if (nextOffset === undefined) return
      setPageOffsets((offsets) => [...offsets, nextOffset])
      setNextOffset(undefined)
    },
    previousPage() {
      setPageOffsets((offsets) => (offsets.length > 1 ? offsets.slice(0, -1) : offsets))
      setNextOffset(undefined)
    },
  }
}

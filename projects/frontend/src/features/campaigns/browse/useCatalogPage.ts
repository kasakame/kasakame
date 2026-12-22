import { useCallback, useEffect, useState } from 'react'
import type { BrowseFilters, BrowseSort, StatusFilter } from './browseFilters'

/** The browse catalog's paging and filter state. */
export interface CatalogPage {
  /** Registered campaigns to skip. */
  offset: number
  /** Active status filter. */
  statusFilter: StatusFilter
  /** Active category filter; empty means every category. */
  categoryFilter: string
  /** Active result sort order. */
  sort: BrowseSort
  /** 1-based page number. */
  page: number
  /** Offset for the next page; absent on the last page. */
  nextOffset: number | undefined
  setNextOffset: (offset: number | undefined) => void
  changeStatus: (status: StatusFilter) => void
  changeCategory: (category: string) => void
  changeSort: (sort: BrowseSort) => void
  nextPage: () => void
  previousPage: () => void
}

interface PageState {
  filterKey: string
  pageOffsets: number[]
  nextOffset: number | undefined
}

function filterKey(filters: BrowseFilters): string {
  return `${filters.status}|${filters.category}|${filters.sort}`
}

function freshPageState(key: string): PageState {
  return { filterKey: key, pageOffsets: [0], nextOffset: undefined }
}

function activePageState(current: PageState, key: string): PageState {
  return current.filterKey === key ? current : freshPageState(key)
}

/**
 * Track the browse page offset alongside controlled filters; a filter change returns to the first page.
 *
 * @param filters Active browse filters owned by the URL state.
 * @param onFiltersChange Updates the active filters and URL.
 * @returns The current page state and its transitions.
 */
export function useCatalogPage(filters: BrowseFilters, onFiltersChange: (filters: BrowseFilters) => void): CatalogPage {
  const key = filterKey(filters)
  const [stored, setStored] = useState<PageState>(() => freshPageState(key))
  useEffect(() => {
    setStored((current) => activePageState(current, key))
  }, [key])
  const state = activePageState(stored, key)
  const update = (next: Partial<Omit<PageState, 'filterKey'>>) => {
    setStored((current) => ({ ...activePageState(current, key), ...next }))
  }
  const setNextOffset = useCallback(
    (nextOffset: number | undefined) => {
      setStored((current) => ({ ...activePageState(current, key), nextOffset }))
    },
    [key],
  )
  /* v8 ignore next - pageOffsets always holds at least the first page */
  const offset = state.pageOffsets[state.pageOffsets.length - 1] ?? 0
  return {
    offset,
    statusFilter: filters.status,
    categoryFilter: filters.category,
    sort: filters.sort,
    page: state.pageOffsets.length,
    nextOffset: state.nextOffset,
    setNextOffset,
    changeStatus(status) {
      onFiltersChange({ ...filters, status })
    },
    changeCategory(category) {
      onFiltersChange({ ...filters, category })
    },
    changeSort(sort) {
      onFiltersChange({ ...filters, sort })
    },
    nextPage() {
      if (state.nextOffset === undefined) return
      update({ pageOffsets: [...state.pageOffsets, state.nextOffset], nextOffset: undefined })
    },
    previousPage() {
      update({ pageOffsets: state.pageOffsets.length > 1 ? state.pageOffsets.slice(0, -1) : state.pageOffsets, nextOffset: undefined })
    },
  }
}

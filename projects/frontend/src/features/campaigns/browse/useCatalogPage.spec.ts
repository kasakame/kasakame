import { act, renderHook } from '@testing-library/react'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import type { BrowseFilters } from './browseFilters'
import { DEFAULT_BROWSE_FILTERS } from './browseFilters'
import { useCatalogPage } from './useCatalogPage'

function useControlledCatalog(onChange?: (filters: BrowseFilters) => void) {
  const [filters, setFilters] = useState<BrowseFilters>(DEFAULT_BROWSE_FILTERS)
  const page = useCatalogPage(filters, (next) => {
    setFilters(next)
    onChange?.(next)
  })
  return { filters, page }
}

describe('useCatalogPage', () => {
  it('starts on the first page with default filters', () => {
    const { result } = renderHook(() => useControlledCatalog())

    expect(result.current.page).toMatchObject({
      offset: 0,
      statusFilter: 'all',
      categoryFilter: '',
      sort: 'newest',
      page: 1,
      nextOffset: undefined,
    })
  })

  it('advances to the next offset and back', () => {
    const { result } = renderHook(() => useControlledCatalog())
    act(() => {
      result.current.page.setNextOffset(24)
    })
    act(() => {
      result.current.page.nextPage()
    })
    expect(result.current.page).toMatchObject({ offset: 24, page: 2, nextOffset: undefined })

    act(() => {
      result.current.page.nextPage()
    })
    expect(result.current.page.page).toBe(2)

    act(() => {
      result.current.page.previousPage()
    })
    expect(result.current.page).toMatchObject({ offset: 0, page: 1 })

    act(() => {
      result.current.page.previousPage()
    })
    expect(result.current.page.page).toBe(1)
  })

  it('returns to the first page and reports changes for every filter', () => {
    const onChange = vi.fn<(filters: BrowseFilters) => void>()
    const { result } = renderHook(() => useControlledCatalog(onChange))

    const goToSecondPage = () => {
      act(() => {
        result.current.page.setNextOffset(24)
      })
      act(() => {
        result.current.page.nextPage()
      })
      expect(result.current.page.page).toBe(2)
    }

    goToSecondPage()
    act(() => {
      result.current.page.changeStatus('open')
    })
    act(() => {
      result.current.page.previousPage()
    })
    expect(result.current.page).toMatchObject({
      offset: 0,
      statusFilter: 'open',
      categoryFilter: '',
      sort: 'newest',
      page: 1,
      nextOffset: undefined,
    })
    expect(onChange).toHaveBeenLastCalledWith({ status: 'open', category: '', sort: 'newest' })

    goToSecondPage()
    act(() => {
      result.current.page.changeStatus('all')
    })
    expect(result.current.page).toMatchObject({ offset: 0, statusFilter: 'all', page: 1 })
    act(() => {
      result.current.page.changeStatus('open')
    })
    expect(result.current.page).toMatchObject({ offset: 0, statusFilter: 'open', page: 1 })

    goToSecondPage()
    act(() => {
      result.current.page.changeCategory('Games')
    })
    expect(result.current.page).toMatchObject({
      offset: 0,
      statusFilter: 'open',
      categoryFilter: 'Games',
      sort: 'newest',
      page: 1,
    })
    expect(onChange).toHaveBeenLastCalledWith({ status: 'open', category: 'Games', sort: 'newest' })

    goToSecondPage()
    act(() => {
      result.current.page.changeSort('ending-soon')
    })
    expect(result.current.page).toMatchObject({
      offset: 0,
      statusFilter: 'open',
      categoryFilter: 'Games',
      sort: 'ending-soon',
      page: 1,
    })
    expect(onChange).toHaveBeenLastCalledWith({ status: 'open', category: 'Games', sort: 'ending-soon' })
  })
})

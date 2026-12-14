import { act, renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { ALL_STATUSES, useCatalogPage } from './useCatalogPage'

describe('useCatalogPage', () => {
  it('starts on the first page with every status', () => {
    const { result } = renderHook(() => useCatalogPage())

    expect(result.current).toMatchObject({ offset: 0, statusFilter: ALL_STATUSES, page: 1, nextOffset: undefined })
  })

  it('advances to the next offset and back', () => {
    const { result } = renderHook(() => useCatalogPage())
    act(() => {
      result.current.setNextOffset(24)
    })
    act(() => {
      result.current.nextPage()
    })
    expect(result.current).toMatchObject({ offset: 24, page: 2, nextOffset: undefined })

    act(() => {
      result.current.nextPage()
    })
    expect(result.current.page).toBe(2)

    act(() => {
      result.current.previousPage()
    })
    expect(result.current).toMatchObject({ offset: 0, page: 1 })

    act(() => {
      result.current.previousPage()
    })
    expect(result.current.page).toBe(1)
  })

  it('returns to the first page when the status changes', () => {
    const { result } = renderHook(() => useCatalogPage())
    act(() => {
      result.current.setNextOffset(24)
    })
    act(() => {
      result.current.nextPage()
    })

    act(() => {
      result.current.changeStatus('open')
    })

    expect(result.current).toMatchObject({ offset: 0, statusFilter: 'open', page: 1, nextOffset: undefined })
  })
})

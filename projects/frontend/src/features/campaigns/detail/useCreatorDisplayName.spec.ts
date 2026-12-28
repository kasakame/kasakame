import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchPublicDisplayName } from '../../../lib/backend'
import { useCreatorDisplayName } from './useCreatorDisplayName'

vi.mock('../../../lib/backend', () => ({
  fetchPublicDisplayName: vi.fn<typeof fetchPublicDisplayName>(),
}))

const fetchPublicDisplayNameMock = vi.mocked(fetchPublicDisplayName)

describe('useCreatorDisplayName', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('returns null without fetching for an empty creator', () => {
    const { result } = renderHook(() => useCreatorDisplayName(''))

    expect(result.current).toBeNull()
    expect(fetchPublicDisplayNameMock).not.toHaveBeenCalled()
  })

  it('resolves a name and drops it when the creator changes', async () => {
    fetchPublicDisplayNameMock.mockResolvedValueOnce('Kyogre Fan').mockResolvedValueOnce('Second')
    const { result, rerender } = renderHook(({ creator }) => useCreatorDisplayName(creator), {
      initialProps: { creator: 'FIRST' },
    })

    expect(result.current).toBeNull()
    await waitFor(() => {
      expect(result.current).toBe('Kyogre Fan')
    })
    rerender({ creator: 'SECOND' })
    expect(result.current).toBeNull()
    await waitFor(() => {
      expect(result.current).toBe('Second')
    })
  })

  it('ignores a stale response after switching creators', async () => {
    let resolveFirst: ((name: string | null) => void) | undefined
    fetchPublicDisplayNameMock
      .mockReturnValueOnce(
        new Promise<string | null>((resolve) => {
          resolveFirst = resolve
        }),
      )
      .mockResolvedValueOnce('Second')
    const { result, rerender } = renderHook(({ creator }) => useCreatorDisplayName(creator), {
      initialProps: { creator: 'FIRST' },
    })

    rerender({ creator: 'SECOND' })
    await waitFor(() => {
      expect(result.current).toBe('Second')
    })
    await act(async () => {
      resolveFirst?.('First')
      await Promise.resolve()
    })
    expect(result.current).toBe('Second')
  })
})

import { renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { FetchResult } from '../../../test/fetch'
import { jsonResponse, mockFetch } from '../../../test/fetch'
import { required } from '../../../test/required'
import { useCampaignMetadata } from './useCampaignMetadata'

describe('useCampaignMetadata', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('returns the parsed blob', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch().mockResolvedValue({
        ok: true,
        headers: new Headers({ 'content-type': 'application/json' }),
        ...jsonResponse({ description: 'A story' }),
      }),
    )
    const { result } = renderHook(() => useCampaignMetadata('ipfs://QmYwAPJzv9CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'))
    await waitFor(() => {
      expect(result.current).toStrictEqual({
        name: undefined,
        description: 'A story',
        image: undefined,
        category: undefined,
      })
    })
  })

  it('returns null for blank URIs without fetching', () => {
    const fetchMock = mockFetch()
    vi.stubGlobal('fetch', fetchMock)
    const { result } = renderHook(() => useCampaignMetadata('  '))
    expect(result.current).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('returns null when the fetch fails', async () => {
    vi.stubGlobal('fetch', mockFetch().mockRejectedValue(new Error('offline')))
    const { result } = renderHook(() => useCampaignMetadata('ipfs://QmYwAPJzv9CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'))
    await waitFor(() => {
      expect(fetch).toHaveBeenCalled()
    })
    expect(result.current).toBeNull()
  })

  it('does not update state when unmounted before the load finishes', async () => {
    let resolveFetch: ((value: FetchResult) => void) | undefined
    vi.stubGlobal(
      'fetch',
      mockFetch().mockReturnValue(
        new Promise<FetchResult>((resolve) => {
          resolveFetch = resolve
        }),
      ),
    )
    const { result, unmount } = renderHook(() => useCampaignMetadata('ipfs://QmYwAPJzv9CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'))
    unmount()

    required(
      resolveFetch,
      'fetch was not called',
    )({
      ok: true,
      headers: new Headers({ 'content-type': 'application/json' }),
      ...jsonResponse({ description: 'A story' }),
    })
    await new Promise((r) => {
      setTimeout(r, 0)
    })
    expect(result.current).toBeNull()
  })

  it('does not update state when unmounted before a failed load finishes', async () => {
    let rejectFetch: ((reason: unknown) => void) | undefined
    vi.stubGlobal(
      'fetch',
      mockFetch().mockReturnValue(
        new Promise<FetchResult>((_, reject) => {
          rejectFetch = reject
        }),
      ),
    )
    const { result, unmount } = renderHook(() => useCampaignMetadata('ipfs://QmYwAPJzv9CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'))
    unmount()

    required(rejectFetch, 'fetch was not called')(new Error('offline'))
    await new Promise((r) => {
      setTimeout(r, 0)
    })
    expect(result.current).toBeNull()
  })
})

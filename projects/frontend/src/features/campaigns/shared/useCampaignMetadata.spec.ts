import { renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FetchResult } from '../../../test/fetch'
import { jsonResponse, mockFetch } from '../../../test/fetch'
import { required } from '../../../test/required'
import { clearCampaignMetadataCache, useCampaignMetadata } from './useCampaignMetadata'

const URI = 'ipfs://QmYwAPJzv9CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'

function blob(description = 'A story'): FetchResult {
  return { ok: true, headers: new Headers({ 'content-type': 'application/json' }), ...jsonResponse({ description }) }
}

describe('useCampaignMetadata', () => {
  beforeEach(() => {
    clearCampaignMetadataCache()
  })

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

  it('returns provided catalog metadata without fetching', () => {
    const fetchMock = mockFetch()
    vi.stubGlobal('fetch', fetchMock)
    const metadata = { description: 'From catalog', image: 'ipfs://QmCover' }
    const { result } = renderHook(() => useCampaignMetadata(URI, metadata))

    expect(result.current).toBe(metadata)
    expect(fetchMock).not.toHaveBeenCalled()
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
    const { result } = renderHook(() => useCampaignMetadata(URI))
    await waitFor(() => {
      expect(fetch).toHaveBeenCalled()
    })
    expect(result.current).toBeNull()
  })

  it('fetches each URI once across mounts', async () => {
    const fetchMock = mockFetch().mockResolvedValue(blob())
    vi.stubGlobal('fetch', fetchMock)

    const { result: firstResult, unmount: unmountFirst } = renderHook(() => useCampaignMetadata(URI))
    await waitFor(() => {
      expect(firstResult.current).not.toBeNull()
    })
    unmountFirst()

    const { result: secondResult } = renderHook(() => useCampaignMetadata(URI))
    await waitFor(() => {
      expect(secondResult.current).not.toBeNull()
    })
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('dedupes concurrent loads of the same URI', async () => {
    let resolveFetch: ((value: FetchResult) => void) | undefined
    const fetchMock = mockFetch().mockReturnValue(
      new Promise<FetchResult>((resolve) => {
        resolveFetch = resolve
      }),
    )
    vi.stubGlobal('fetch', fetchMock)

    const { result: firstResult } = renderHook(() => useCampaignMetadata(URI))
    const { result: secondResult } = renderHook(() => useCampaignMetadata(URI))
    required(resolveFetch, 'fetch was not called')(blob())

    await waitFor(() => {
      expect(firstResult.current?.description).toBe('A story')
      expect(secondResult.current?.description).toBe('A story')
    })
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('clears the previous blob while a new URI loads', async () => {
    const nextUri = 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
    let resolveSecond: ((value: FetchResult) => void) | undefined
    const fetchMock = mockFetch()
      .mockResolvedValueOnce(blob('First story'))
      .mockReturnValueOnce(
        new Promise<FetchResult>((resolve) => {
          resolveSecond = resolve
        }),
      )
    vi.stubGlobal('fetch', fetchMock)
    const { result, rerender } = renderHook(({ uri }) => useCampaignMetadata(uri), {
      initialProps: { uri: URI },
    })
    await waitFor(() => {
      expect(result.current?.description).toBe('First story')
    })

    rerender({ uri: nextUri })
    expect(result.current).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(2)

    required(resolveSecond, 'second metadata fetch was not called')(blob('Second story'))
    await waitFor(() => {
      expect(result.current?.description).toBe('Second story')
    })
  })

  it('retries a failed URI on the next mount', async () => {
    const fetchMock = mockFetch().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(blob())
    vi.stubGlobal('fetch', fetchMock)

    const { result: firstResult, unmount: unmountFirst } = renderHook(() => useCampaignMetadata(URI))
    await waitFor(() => {
      expect(firstResult.current).toBeNull()
      expect(fetchMock).toHaveBeenCalledOnce()
    })
    unmountFirst()

    const { result: secondResult } = renderHook(() => useCampaignMetadata(URI))
    await waitFor(() => {
      expect(secondResult.current?.description).toBe('A story')
    })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('clears cached blobs', async () => {
    const fetchMock = mockFetch().mockImplementation(() => Promise.resolve(blob()))
    vi.stubGlobal('fetch', fetchMock)

    const { result: firstResult, unmount: unmountFirst } = renderHook(() => useCampaignMetadata(URI))
    await waitFor(() => {
      expect(firstResult.current).not.toBeNull()
    })
    unmountFirst()
    clearCampaignMetadataCache()

    const { result: secondResult } = renderHook(() => useCampaignMetadata(URI))
    await waitFor(() => {
      expect(secondResult.current).not.toBeNull()
    })
    expect(fetchMock).toHaveBeenCalledTimes(2)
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

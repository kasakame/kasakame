import { afterEach, describe, expect, it, vi } from 'vitest'
import { mockFetch } from '../../test/fetch'
import { fetchBlockedCreators } from './moderation'

const HTTP_OK = 200

function okJson(json: unknown): { status: number; json: () => Promise<unknown> } {
  return { status: HTTP_OK, json: () => Promise.resolve(json) }
}

describe('fetchBlockedCreators', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('returns undefined when the backend is unconfigured', async () => {
    vi.stubEnv('VITE_BACKEND_URL', '')
    const fetchMock = mockFetch()
    vi.stubGlobal('fetch', fetchMock)

    expect(await fetchBlockedCreators()).toBeUndefined()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('reads the blocked creator list from the backend', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch().mockResolvedValue(okJson({ addresses: ['A', 'B'] }))
    vi.stubGlobal('fetch', fetchMock)

    expect(await fetchBlockedCreators()).toStrictEqual(new Set(['A', 'B']))
    expect(fetchMock).toHaveBeenCalledWith('http://backend/moderation/blocked-addresses', expect.anything())
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ credentials: 'include' })
    expect(fetchMock.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal)
  })

  it('returns an empty set when the backend reports no blocked creators', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal('fetch', mockFetch().mockResolvedValue(okJson({ addresses: [] })))

    expect(await fetchBlockedCreators()).toStrictEqual(new Set())
  })

  it('ignores entries that are not addresses', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal('fetch', mockFetch().mockResolvedValue(okJson({ addresses: ['A', 7, null] })))

    expect(await fetchBlockedCreators()).toStrictEqual(new Set(['A']))
  })

  it('returns undefined when the backend answers with an error', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal('fetch', mockFetch().mockResolvedValue({ status: 503, json: () => Promise.resolve({}) }))

    expect(await fetchBlockedCreators()).toBeUndefined()
  })

  it('returns undefined when the body is not a block list', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce(okJson(null))
        .mockResolvedValueOnce(okJson({ addresses: 'A' })),
    )

    expect(await fetchBlockedCreators()).toBeUndefined()
    expect(await fetchBlockedCreators()).toBeUndefined()
  })

  it('returns undefined when the request fails', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal('fetch', mockFetch().mockRejectedValue(new Error('offline')))

    expect(await fetchBlockedCreators()).toBeUndefined()
  })
})

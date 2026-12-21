import { afterEach, describe, expect, it, vi } from 'vitest'
import { mockFetch } from '../../test/fetch'
import { fetchModeration } from './moderation'

const HTTP_OK = 200

function okJson(json: unknown): { status: number; json: () => Promise<unknown> } {
  return { status: HTTP_OK, json: () => Promise.resolve(json) }
}

describe('fetchModeration', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('returns undefined when the backend is unconfigured', async () => {
    vi.stubEnv('VITE_BACKEND_URL', '')
    const fetchMock = mockFetch()
    vi.stubGlobal('fetch', fetchMock)

    expect(await fetchModeration()).toBeUndefined()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('reads blocked creators and hidden campaign ids from the backend', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch().mockResolvedValue(okJson({ addresses: ['A', 'B'], campaign_ids: ['7', '42'] }))
    vi.stubGlobal('fetch', fetchMock)

    expect(await fetchModeration()).toStrictEqual({
      blockedCreators: new Set(['A', 'B']),
      hiddenCampaignIds: new Set([7n, 42n]),
    })
    expect(fetchMock).toHaveBeenCalledWith('http://backend/moderation/blocked-addresses', expect.anything())
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ credentials: 'include' })
    expect(fetchMock.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal)
  })

  it('returns empty sets when the backend reports no moderation entries', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal('fetch', mockFetch().mockResolvedValue(okJson({ addresses: [], campaign_ids: [] })))

    expect(await fetchModeration()).toStrictEqual({ blockedCreators: new Set(), hiddenCampaignIds: new Set() })
  })

  it('ignores entries that are not addresses or canonical uint64 campaign ids', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal(
      'fetch',
      mockFetch().mockResolvedValue(
        okJson({
          addresses: ['A', 7, null],
          campaign_ids: [
            '9',
            7,
            null,
            '',
            '-1',
            '0',
            '007',
            '1.5',
            ' 2',
            '12345678901234567890',
            '18446744073709551615',
            '18446744073709551616',
          ],
        }),
      ),
    )

    expect(await fetchModeration()).toStrictEqual({
      blockedCreators: new Set(['A']),
      hiddenCampaignIds: new Set([9n, 12345678901234567890n, 18446744073709551615n]),
    })
  })

  it('returns undefined when the backend answers with an error', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal('fetch', mockFetch().mockResolvedValue({ status: 503, json: () => Promise.resolve({}) }))

    expect(await fetchModeration()).toBeUndefined()
  })

  it('returns undefined when the body is not a moderation list', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce(okJson(null))
        .mockResolvedValueOnce(okJson({ addresses: 'A', campaign_ids: [] }))
        .mockResolvedValueOnce(okJson({ addresses: [], campaign_ids: '7' })),
    )

    expect(await fetchModeration()).toBeUndefined()
    expect(await fetchModeration()).toBeUndefined()
    expect(await fetchModeration()).toBeUndefined()
  })

  it('returns undefined when the request fails', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal('fetch', mockFetch().mockRejectedValue(new Error('offline')))

    expect(await fetchModeration()).toBeUndefined()
  })
})

import { afterEach, describe, expect, it, vi } from 'vitest'
import { mockFetch } from '../../test/fetch'
import { clearAccountCaches, fetchProfile } from './index'

describe('clearAccountCaches', () => {
  afterEach(() => {
    clearAccountCaches()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('drops the cached profile and session', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch().mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ display_name: 'Kyogre Fan' }),
    })
    vi.stubGlobal('fetch', fetchMock)

    await fetchProfile('ADDRESS')
    clearAccountCaches()
    await fetchProfile('ADDRESS')

    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('drops only the requested address', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch().mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ display_name: 'Kyogre Fan' }),
    })
    vi.stubGlobal('fetch', fetchMock)

    await fetchProfile('ADDRESS-A')
    await fetchProfile('ADDRESS-B')
    clearAccountCaches('ADDRESS-A')
    await fetchProfile('ADDRESS-A')
    await fetchProfile('ADDRESS-B')

    expect(fetchMock).toHaveBeenCalledTimes(3)
  })
})

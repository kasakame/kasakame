import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mockFetch } from '../../test/fetch'
import type * as Log from '../log'
import { logError } from '../log'
import { clearProfileCache, clearSettingsCache } from './accountCache'
import { clearSession } from './auth'
import type { ProfileInput, SettingsInput } from './profiles'
import { fetchMyProfile, fetchPublicDisplayName, fetchSettings, saveProfile, saveSettings } from './profiles'

const logErrorMock = vi.mocked(logError)

vi.mock('../log', async (importOriginal) => {
  const actual = await importOriginal<typeof Log>()
  return {
    ...actual,
    logError: vi.fn<typeof logError>(),
  }
})

beforeEach(() => {
  logErrorMock.mockClear()
})

function profileInput(overrides: Partial<ProfileInput> = {}): ProfileInput {
  return {
    address: 'ADDRESS',
    chainId: 'algorand:testnet',
    sign: () => Promise.resolve({ signature: new Uint8Array([1, 2, 3]), authenticatorData: new Uint8Array([4, 5, 6]) }),
    displayName: 'Kyogre Fan',
    bio: 'Collector',
    avatarCid: 'QmAvatar',
    email: 'kyogre@example.com',
    ...overrides,
  }
}

function settingsInput(overrides: Partial<SettingsInput> = {}): SettingsInput {
  return {
    address: 'ADDRESS',
    chainId: 'algorand:testnet',
    sign: () => Promise.resolve({ signature: new Uint8Array([1, 2, 3]), authenticatorData: new Uint8Array([4, 5, 6]) }),
    notifyFunded: true,
    notifyFailed: true,
    theme: 'system',
    ...overrides,
  }
}

function okJson(json: unknown): { ok: boolean; status: number; json: () => Promise<unknown> } {
  return { ok: true, status: 200, json: () => Promise.resolve(json) }
}

function testSign(): (payload: string) => Promise<{ signature: Uint8Array; authenticatorData: Uint8Array }> {
  return () => Promise.resolve({ signature: new Uint8Array([1, 2, 3]), authenticatorData: new Uint8Array([4, 5, 6]) })
}

function notOkJson(status: number): { ok: boolean; status: number; json: () => Promise<unknown> } {
  return { ok: false, status, json: () => Promise.resolve({}) }
}

describe('fetchMyProfile', () => {
  afterEach(() => {
    clearSession()
    clearProfileCache()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('signs in and reads the private email', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch()
      .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
      .mockResolvedValueOnce(okJson({ display_name: 'Kyogre Fan', bio: 'Collector', avatar_cid: 'QmAvatar', email: 'kyogre@example.com' }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchMyProfile({ address: 'ADDRESS', chainId: 'algorand:testnet', sign: testSign() })).resolves.toStrictEqual({
      address: 'ADDRESS',
      display_name: 'Kyogre Fan',
      bio: 'Collector',
      avatar_cid: 'QmAvatar',
      email: 'kyogre@example.com',
    })
    const { calls } = fetchMock.mock
    expect(calls[2]?.[0]).toBe('http://backend/profiles/me')
    expect(calls[2]?.[1]).toMatchObject({ credentials: 'include' })
    expect(calls[2]?.[1]?.headers).toBeUndefined()
  })

  it('clears the session on 401 and signs in again on retry', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch()
      .mockResolvedValueOnce(okJson({ nonce: 'a' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
      .mockResolvedValueOnce(notOkJson(401))
      .mockResolvedValueOnce(okJson({ nonce: 'b' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
      .mockResolvedValueOnce(okJson({ display_name: 'Kyogre Fan' }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchMyProfile({ address: 'ADDRESS', chainId: 'algorand:testnet', sign: testSign() })).rejects.toThrow(
      'Session expired. Try again.',
    )
    await expect(fetchMyProfile({ address: 'ADDRESS', chainId: 'algorand:testnet', sign: testSign() })).resolves.toMatchObject({
      address: 'ADDRESS',
      display_name: 'Kyogre Fan',
    })
    const { calls } = fetchMock.mock
    expect(calls[5]?.[1]).toMatchObject({ credentials: 'include' })
    expect(fetchMock).toHaveBeenCalledTimes(6)
  })

  it('returns null for a missing profile', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce(okJson({ nonce: 'a' }))
        .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
        .mockResolvedValueOnce(notOkJson(404)),
    )

    await expect(fetchMyProfile({ address: 'ADDRESS', chainId: 'algorand:testnet', sign: testSign() })).resolves.toBeNull()
  })

  it('caches profiles per address and clears one address', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch()
      .mockResolvedValueOnce(okJson({ nonce: 'a' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
      .mockResolvedValueOnce(okJson({ display_name: 'Kyogre Fan' }))
    vi.stubGlobal('fetch', fetchMock)
    const input = { address: 'ADDRESS', chainId: 'algorand:testnet', sign: testSign() }

    const first = await fetchMyProfile(input)
    await expect(fetchMyProfile(input)).resolves.toStrictEqual(first)
    expect(fetchMock).toHaveBeenCalledTimes(3)

    clearProfileCache('ADDRESS')
    fetchMock.mockResolvedValueOnce(okJson({ display_name: 'Changed' }))
    await expect(fetchMyProfile(input)).resolves.toMatchObject({ display_name: 'Changed' })
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })

  it('caches a missing profile', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch()
      .mockResolvedValueOnce(okJson({ nonce: 'a' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
      .mockResolvedValueOnce(notOkJson(404))
    vi.stubGlobal('fetch', fetchMock)
    const input = { address: 'ADDRESS', chainId: 'algorand:testnet', sign: testSign() }

    await expect(fetchMyProfile(input)).resolves.toBeNull()
    await expect(fetchMyProfile(input)).resolves.toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('rejects malformed and unreachable loads', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch()
      .mockResolvedValueOnce(okJson({ nonce: 'b' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
      .mockResolvedValueOnce(okJson('oops'))
      .mockRejectedValueOnce(new Error('offline'))
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchMyProfile({ address: 'ADDRESS', chainId: 'algorand:testnet', sign: testSign() })).rejects.toThrow(
      'Could not load the profile',
    )
    clearSession()
    await expect(fetchMyProfile({ address: 'ADDRESS', chainId: 'algorand:testnet', sign: testSign() })).rejects.toThrow(
      'Could not load the profile',
    )
    fetchMock
      .mockResolvedValueOnce(okJson({ nonce: 'c' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
      .mockRejectedValueOnce(new Error('offline'))
    clearSession()
    await expect(fetchMyProfile({ address: 'ADDRESS', chainId: 'algorand:testnet', sign: testSign() })).rejects.toThrow(
      'Could not load the profile',
    )
    fetchMock
      .mockResolvedValueOnce(okJson({ nonce: 'd' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
      .mockResolvedValueOnce(notOkJson(500))
    clearSession()
    await expect(fetchMyProfile({ address: 'ADDRESS', chainId: 'algorand:testnet', sign: testSign() })).rejects.toThrow(
      'Could not load the profile',
    )
    expect(logErrorMock).toHaveBeenLastCalledWith('profile-load', expect.any(Error))
  })

  it('reports a wallet rejection instead of a network failure', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal('fetch', mockFetch().mockResolvedValueOnce(okJson({ nonce: 'a' })))

    await expect(
      fetchMyProfile({
        address: 'REJECTED',
        chainId: 'algorand:testnet',
        sign: () => Promise.reject(new Error('Transaction rejected by user')),
      }),
    ).rejects.toThrow('Signature rejected in your wallet.')
  })

  it('reports a wallet dismissal as cancelled', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal('fetch', mockFetch().mockResolvedValueOnce(okJson({ nonce: 'a' })))

    await expect(
      fetchMyProfile({
        address: 'DISMISSED',
        chainId: 'algorand:testnet',
        sign: () => Promise.reject(new Error('modal_closed')),
      }),
    ).rejects.toThrow('Transaction cancelled.')
  })

  it('returns null without a backend or address', async () => {
    vi.stubEnv('VITE_BACKEND_URL', '')
    const fetchMock = mockFetch()
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchMyProfile({ address: 'ADDRESS', chainId: 'algorand:testnet', sign: testSign() })).resolves.toBeNull()
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    await expect(fetchMyProfile({ address: '', chainId: 'algorand:testnet', sign: testSign() })).resolves.toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('fetchPublicDisplayName', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('returns null without a backend or address', async () => {
    vi.stubEnv('VITE_BACKEND_URL', '')
    const fetchMock = mockFetch()
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchPublicDisplayName('ADDRESS')).resolves.toBeNull()
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    await expect(fetchPublicDisplayName('')).resolves.toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('reads the public display name without signing in', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch().mockResolvedValueOnce(
      okJson({ address: 'ADDRESS', display_name: 'Kyogre Fan', avatar_cid: null, bio: null }),
    )
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchPublicDisplayName('ADDRESS/../')).resolves.toBe('Kyogre Fan')
    const { calls } = fetchMock.mock
    expect(calls).toHaveLength(1)
    expect(calls[0]?.[0]).toBe('http://backend/profiles?address=ADDRESS%2F..%2F')
    expect(calls[0]?.[1]).toMatchObject({ credentials: 'include' })
  })

  it('falls back to null for missing, malformed, failed, or unreachable profiles', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch()
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS', display_name: null, avatar_cid: null, bio: null }))
      .mockResolvedValueOnce(notOkJson(404))
      .mockResolvedValueOnce(okJson('oops'))
      .mockResolvedValueOnce(okJson({ display_name: '' }))
      .mockRejectedValueOnce(new Error('offline'))
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchPublicDisplayName('ADDRESS')).resolves.toBeNull()
    await expect(fetchPublicDisplayName('ADDRESS')).resolves.toBeNull()
    await expect(fetchPublicDisplayName('ADDRESS')).resolves.toBeNull()
    await expect(fetchPublicDisplayName('ADDRESS')).resolves.toBeNull()
    await expect(fetchPublicDisplayName('ADDRESS')).resolves.toBeNull()
  })
})

describe('saveProfile', () => {
  afterEach(() => {
    clearSession()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('signs in and saves the profile', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch()
      .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
      .mockResolvedValueOnce(okJson({ display_name: 'Kyogre Fan', bio: 'Collector', avatar_cid: 'QmAvatar', email: 'kyogre@example.com' }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(saveProfile(profileInput())).resolves.toStrictEqual({
      address: 'ADDRESS',
      display_name: 'Kyogre Fan',
      bio: 'Collector',
      avatar_cid: 'QmAvatar',
      email: 'kyogre@example.com',
    })
    const { calls } = fetchMock.mock
    const saveInit = calls[2]?.[1]
    expect(saveInit).toMatchObject({ credentials: 'include', headers: { 'content-type': 'application/json' } })
    expect(saveInit?.headers).toStrictEqual({ 'content-type': 'application/json' })
    expect(saveInit?.body).toStrictEqual(
      JSON.stringify({ display_name: 'Kyogre Fan', bio: 'Collector', avatar_cid: 'QmAvatar', email: 'kyogre@example.com' }),
    )
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('clears the session on 401 and saves again after signing in', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch()
      .mockResolvedValueOnce(okJson({ nonce: 'a' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
      .mockResolvedValueOnce(notOkJson(401))
      .mockResolvedValueOnce(okJson({ nonce: 'b' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
      .mockResolvedValueOnce(okJson({ display_name: 'Kyogre Fan' }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(saveProfile(profileInput())).rejects.toThrow('Session expired. Try again.')
    await expect(saveProfile(profileInput())).resolves.toMatchObject({ address: 'ADDRESS', display_name: 'Kyogre Fan' })
    const { calls } = fetchMock.mock
    expect(calls[5]?.[1]).toMatchObject({ credentials: 'include' })
    expect(fetchMock).toHaveBeenCalledTimes(6)
  })

  it('clears blank fields', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch()
      .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
      .mockResolvedValueOnce(okJson({ display_name: null, bio: null, avatar_cid: null, email: null }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(saveProfile(profileInput({ displayName: '', bio: '', avatarCid: '', email: '' }))).resolves.toStrictEqual({
      address: 'ADDRESS',
      display_name: null,
      bio: null,
      avatar_cid: null,
      email: null,
    })
    const { calls } = fetchMock.mock
    const saveInit = calls[2]?.[1]
    expect(saveInit?.body).toStrictEqual(JSON.stringify({ display_name: null, bio: null, avatar_cid: null, email: null }))
  })

  it('sends only the provided fields', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch()
      .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
      .mockResolvedValueOnce(okJson({ display_name: 'New Name', bio: 'Kept', avatar_cid: 'QmKept', email: 'kept@example.com' }))
    vi.stubGlobal('fetch', fetchMock)

    await saveProfile({ address: 'ADDRESS', chainId: 'algorand:testnet', sign: testSign(), displayName: 'New Name' })

    const { calls } = fetchMock.mock
    const saveInit = calls[2]?.[1]
    expect(saveInit?.body).toStrictEqual(JSON.stringify({ display_name: 'New Name' }))
  })

  it('throws when a save has no fields', async () => {
    await expect(saveProfile({ address: 'ADDRESS', chainId: 'algorand:testnet', sign: testSign() })).rejects.toThrow('Nothing to update.')
  })

  it('throws when the backend is not configured', async () => {
    vi.stubEnv('VITE_BACKEND_URL', '')
    await expect(saveProfile(profileInput({}))).rejects.toThrow('VITE_BACKEND_URL')
  })

  it('throws when the challenge is unreachable', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal('fetch', mockFetch().mockRejectedValue(new Error('offline')))
    await expect(saveProfile(profileInput())).rejects.toThrow('Could not start the profile update')
  })

  it('throws when saving fails', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch()
      .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
      .mockResolvedValueOnce({ status: 400, json: () => Promise.resolve({}) })
    vi.stubGlobal('fetch', fetchMock)

    await expect(saveProfile(profileInput())).rejects.toThrow('Saving failed. Try again.')
  })

  it('throws when the save is unreachable', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
        .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
        .mockRejectedValueOnce(new Error('offline')),
    )
    await expect(saveProfile(profileInput())).rejects.toThrow('Is the backend reachable?')
    expect(logErrorMock).toHaveBeenLastCalledWith('profile-save', expect.any(Error))
  })

  it('reports a wallet rejection when the sign-in is rejected', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal('fetch', mockFetch().mockResolvedValueOnce(okJson({ nonce: 'abc123' })))

    await expect(
      saveProfile(profileInput({ address: 'REJECTED', sign: () => Promise.reject(new Error('Transaction rejected by user')) })),
    ).rejects.toThrow('Signature rejected in your wallet.')
  })

  it('reports a wallet dismissal as cancelled', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal('fetch', mockFetch().mockResolvedValueOnce(okJson({ nonce: 'abc123' })))

    await expect(
      saveProfile(profileInput({ address: 'DISMISSED', sign: () => Promise.reject(new Error('modal_closed')) })),
    ).rejects.toThrow('Transaction cancelled.')
  })

  it('throws on a malformed save response', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
        .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
        .mockResolvedValueOnce(okJson('oops')),
    )
    await expect(saveProfile(profileInput())).rejects.toThrow('Saving failed. Try again.')
  })
})

describe('fetchSettings', () => {
  afterEach(() => {
    clearSettingsCache()
    clearSession()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('returns the settings when backend is configured', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch()
      .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
      .mockResolvedValueOnce(okJson({ notify_funded: false, notify_failed: true, theme: 'dark' }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchSettings({ address: 'ADDRESS', chainId: 'algorand:testnet', sign: testSign() })).resolves.toStrictEqual({
      address: 'ADDRESS',
      notify_funded: false,
      notify_failed: true,
      theme: 'dark',
    })
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(fetchMock.mock.calls[2]?.[1]).toStrictEqual({ credentials: 'include' })
  })

  it('clears the session on 401 and signs in again on retry', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch()
      .mockResolvedValueOnce(okJson({ nonce: 'a' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
      .mockResolvedValueOnce(notOkJson(401))
      .mockResolvedValueOnce(okJson({ nonce: 'b' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
      .mockResolvedValueOnce(okJson({ notify_funded: false, notify_failed: true, theme: 'dark' }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchSettings({ address: 'ADDRESS', chainId: 'algorand:testnet', sign: testSign() })).rejects.toThrow(
      'Session expired. Try again.',
    )
    await expect(fetchSettings({ address: 'ADDRESS', chainId: 'algorand:testnet', sign: testSign() })).resolves.toMatchObject({
      address: 'ADDRESS',
      theme: 'dark',
    })
    const { calls } = fetchMock.mock
    expect(calls[5]?.[1]).toMatchObject({ credentials: 'include' })
    expect(fetchMock).toHaveBeenCalledTimes(6)
  })

  it('caches settings per address', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch()
      .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
      .mockResolvedValueOnce(okJson({ notify_funded: false, notify_failed: true, theme: 'dark' }))
      .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
      .mockResolvedValueOnce(okJson({ notify_funded: false, notify_failed: true, theme: 'dark' }))
    vi.stubGlobal('fetch', fetchMock)

    await fetchSettings({ address: 'ADDRESS', chainId: 'algorand:testnet', sign: testSign() })
    await fetchSettings({ address: 'ADDRESS', chainId: 'algorand:testnet', sign: testSign() })

    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('returns null without a backend or address', async () => {
    vi.stubEnv('VITE_BACKEND_URL', '')
    const fetchMock = mockFetch()
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchSettings({ address: 'ADDRESS', chainId: 'algorand:testnet', sign: testSign() })).resolves.toBeNull()
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    await expect(fetchSettings({ address: '', chainId: 'algorand:testnet', sign: testSign() })).resolves.toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it('treats malformed settings as missing', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch()
      .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
      .mockResolvedValueOnce(okJson('oops'))
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchSettings({ address: 'ADDRESS', chainId: 'algorand:testnet', sign: testSign() })).rejects.toThrow(
      'Could not load settings',
    )
    clearSettingsCache()
    clearSession()
    fetchMock
      .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
      .mockResolvedValueOnce({ ok: false, status: 404, json: () => Promise.resolve({}) })

    await expect(fetchSettings({ address: 'ADDRESS', chainId: 'algorand:testnet', sign: testSign() })).rejects.toThrow(
      'Could not load settings',
    )
  })

  it('rejects network failures without caching', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch().mockRejectedValueOnce(new Error('offline'))
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchSettings({ address: 'ADDRESS', chainId: 'algorand:testnet', sign: testSign() })).rejects.toThrow(
      'Could not load settings',
    )
    fetchMock
      .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
      .mockRejectedValueOnce(new Error('offline'))

    await expect(fetchSettings({ address: 'ADDRESS', chainId: 'algorand:testnet', sign: testSign() })).rejects.toThrow(
      'Could not load settings',
    )
    expect(logErrorMock).toHaveBeenLastCalledWith('settings-load', expect.any(Error))
  })
  it('reports a wallet rejection instead of a network failure', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal('fetch', mockFetch().mockResolvedValueOnce(okJson({ nonce: 'a' })))

    await expect(
      fetchSettings({
        address: 'REJECTED',
        chainId: 'algorand:testnet',
        sign: () => Promise.reject(new Error('Transaction rejected by user')),
      }),
    ).rejects.toThrow('Signature rejected in your wallet.')
  })
})

describe('saveSettings', () => {
  afterEach(() => {
    clearSettingsCache()
    clearSession()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('signs in, saves, and caches the settings', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch()
      .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
      .mockResolvedValueOnce(okJson({ notify_funded: false, notify_failed: true, theme: 'dark' }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(saveSettings(settingsInput({ notifyFunded: false, theme: 'dark' }))).resolves.toStrictEqual({
      address: 'ADDRESS',
      notify_funded: false,
      notify_failed: true,
      theme: 'dark',
    })
    const { calls } = fetchMock.mock
    const saveInit = calls[2]?.[1]
    expect(saveInit).toMatchObject({ credentials: 'include', headers: { 'content-type': 'application/json' } })
    expect(saveInit?.headers).toStrictEqual({ 'content-type': 'application/json' })
    expect(saveInit?.body).toStrictEqual(JSON.stringify({ notify_funded: false, notify_failed: true, theme: 'dark' }))
    await expect(fetchSettings({ address: 'ADDRESS', chainId: 'algorand:testnet', sign: testSign() })).resolves.toStrictEqual({
      address: 'ADDRESS',
      notify_funded: false,
      notify_failed: true,
      theme: 'dark',
    })
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('clears the session on 401 and saves again after signing in', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch()
      .mockResolvedValueOnce(okJson({ nonce: 'a' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
      .mockResolvedValueOnce(notOkJson(401))
      .mockResolvedValueOnce(okJson({ nonce: 'b' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
      .mockResolvedValueOnce(okJson({ notify_funded: false, notify_failed: true, theme: 'dark' }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(saveSettings(settingsInput())).rejects.toThrow('Session expired. Try again.')
    await expect(saveSettings(settingsInput())).resolves.toMatchObject({ address: 'ADDRESS', theme: 'dark' })
    const { calls } = fetchMock.mock
    expect(calls[5]?.[1]).toMatchObject({ credentials: 'include' })
    expect(fetchMock).toHaveBeenCalledTimes(6)
  })

  it('throws when the backend is not configured', async () => {
    vi.stubEnv('VITE_BACKEND_URL', '')
    await expect(saveSettings(settingsInput({}))).rejects.toThrow('VITE_BACKEND_URL')
  })

  it('throws when the challenge is unreachable', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal('fetch', mockFetch().mockRejectedValue(new Error('offline')))
    await expect(saveSettings(settingsInput({}))).rejects.toThrow('Could not start the settings update')
  })

  it('throws when saving fails', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch()
      .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
      .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
      .mockResolvedValueOnce({ status: 400, json: () => Promise.resolve({}) })
    vi.stubGlobal('fetch', fetchMock)

    await expect(saveSettings(settingsInput({}))).rejects.toThrow('Saving failed. Try again.')
  })

  it('throws when the save is unreachable', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
        .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
        .mockRejectedValueOnce(new Error('offline')),
    )
    await expect(saveSettings(settingsInput({}))).rejects.toThrow('Is the backend reachable?')
    expect(logErrorMock).toHaveBeenLastCalledWith('settings-save', expect.any(Error))
  })

  it('throws on a malformed save response', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
        .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
        .mockResolvedValueOnce(okJson('oops')),
    )
    await expect(saveSettings(settingsInput({}))).rejects.toThrow('Saving failed. Try again.')
  })

  it('throws on malformed settings fields', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce(okJson({ nonce: 'abc123' }))
        .mockResolvedValueOnce(okJson({ address: 'ADDRESS' }))
        .mockResolvedValueOnce(okJson({ notify_funded: 'yes', notify_failed: true, theme: 'dark' })),
    )
    await expect(saveSettings(settingsInput({}))).rejects.toThrow('Saving failed. Try again.')
  })

  it('reports a wallet rejection when the sign-in is rejected', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal('fetch', mockFetch().mockResolvedValueOnce(okJson({ nonce: 'abc123' })))

    await expect(
      saveSettings(settingsInput({ address: 'REJECTED', sign: () => Promise.reject(new Error('Transaction rejected by user')) })),
    ).rejects.toThrow('Signature rejected in your wallet.')
  })

  it('reports a wallet dismissal as cancelled', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal('fetch', mockFetch().mockResolvedValueOnce(okJson({ nonce: 'abc123' })))

    await expect(
      saveSettings(settingsInput({ address: 'DISMISSED', sign: () => Promise.reject(new Error('modal_closed')) })),
    ).rejects.toThrow('Transaction cancelled.')
  })

  it('throws when nothing to update', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    await expect(
      saveSettings({
        address: 'ADDRESS',
        chainId: 'algorand:testnet',
        sign: () => Promise.resolve({ signature: new Uint8Array(), authenticatorData: new Uint8Array() }),
      }),
    ).rejects.toThrow('Nothing to update.')
  })
})

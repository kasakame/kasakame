import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mockFetch } from '../../test/fetch'
import type * as Log from '../log'
import { logDebug, logError } from '../log'
import { backendUrl, postJson, readJson } from './client'

const logDebugMock = vi.mocked(logDebug)
const logErrorMock = vi.mocked(logError)

vi.mock('../log', async (importOriginal) => {
  const actual = await importOriginal<typeof Log>()
  return {
    ...actual,
    logDebug: vi.fn<typeof logDebug>(),
    logError: vi.fn<typeof logError>(),
  }
})

describe('backendUrl', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('returns the configured URL', () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    expect(backendUrl()).toBe('http://backend')
  })

  it('returns empty when unconfigured', () => {
    vi.stubEnv('VITE_BACKEND_URL', undefined)
    expect(backendUrl()).toBe('')
  })
})

describe('postJson', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('logs and returns the original network error', async () => {
    const failure = new Error('offline')
    vi.stubGlobal('fetch', mockFetch().mockRejectedValue(failure))

    const result = await postJson('http://backend/auth/challenge', { address: 'ADDRESS' }, 'auth-challenge')

    expect(result).toStrictEqual({ status: 0, json: null, error: failure })
    expect(logErrorMock).toHaveBeenCalledWith('auth-challenge', failure, { path: '/auth/challenge', status: 0 })
  })

  it('sends credentials with POST requests', async () => {
    const fetchMock = mockFetch().mockResolvedValue({ status: 200, json: () => Promise.resolve({ ok: true }) })
    vi.stubGlobal('fetch', fetchMock)

    await postJson('http://backend/auth/challenge', { address: 'ADDRESS' }, 'auth-challenge')

    expect(fetchMock).toHaveBeenCalledWith('http://backend/auth/challenge', {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ address: 'ADDRESS' }),
    })
  })

  it('logs a non-OK status with the operation and path', async () => {
    vi.stubGlobal('fetch', mockFetch().mockResolvedValue({ status: 503, json: () => Promise.resolve({}) }))

    await expect(postJson('http://backend/auth/verify', {}, 'auth-verify')).resolves.toStrictEqual({ status: 503, json: null })
    expect(logErrorMock).toHaveBeenCalledWith('auth-verify', expect.any(Error), { path: '/auth/verify', status: 503 })
    expect(logDebugMock).not.toHaveBeenCalled()
  })

  it('falls back to the relative path for an unparsable URL', async () => {
    const failure = new Error('offline')
    vi.stubGlobal('fetch', mockFetch().mockRejectedValue(failure))

    await postJson('/auth/challenge?x=1', {}, 'auth-challenge')

    expect(logErrorMock).toHaveBeenCalledWith('auth-challenge', failure, { path: '/auth/challenge', status: 0 })
  })
})

describe('readJson', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('logs a sanitized parse failure with the operation, path, and status', async () => {
    const response = new Response('session-token is not json', { status: 200 })
    Object.defineProperty(response, 'url', { value: 'http://backend/uploads' })

    await expect(readJson(response, 'upload-cover')).resolves.toBeNull()
    expect(logDebugMock).toHaveBeenCalledWith('upload-cover', expect.any(Error), { path: '/uploads', status: 200 })
    const logged = logDebugMock.mock.calls[0]?.[1]
    expect(String(logged)).not.toContain('session-token')
    expect(logErrorMock).not.toHaveBeenCalled()
  })

  it('logs an empty path when the response has no URL', async () => {
    const response = new Response('not json', { status: 200 })
    Object.defineProperty(response, 'url', { value: '' })

    await expect(readJson(response, 'upload-cover')).resolves.toBeNull()
    expect(logDebugMock).toHaveBeenCalledWith('upload-cover', expect.any(Error), { path: '', status: 200 })
  })

  it('stays quiet on a parse failure without an operation', async () => {
    const response = new Response('not json', { status: 200 })

    await expect(readJson(response)).resolves.toBeNull()
    expect(logDebugMock).not.toHaveBeenCalled()
  })
})

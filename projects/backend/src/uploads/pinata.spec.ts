import { afterEach, describe, expect, it, vi } from 'vitest'
import { CID_V0 } from '../test-fixtures.ts'
import { PinningError, pinJson, unpinCid } from './pinata.ts'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('pinJson', () => {
  it('maps a malformed response body to PinningError', async () => {
    vi.stubEnv('PINATA_JWT', 'test-jwt')
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, status: 200, json: () => Promise.reject(new SyntaxError('Unexpected token')) }),
    )

    await expect(pinJson({ name: 'Kyogre' })).rejects.toBeInstanceOf(PinningError)
  })

  it('maps a body-read timeout to PinningError', async () => {
    vi.stubEnv('PINATA_JWT', 'test-jwt')
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.reject(Object.assign(new Error('body read timed out'), { name: 'TimeoutError' })),
      }),
    )

    await expect(pinJson({ name: 'Kyogre' })).rejects.toBeInstanceOf(PinningError)
  })
})

describe('unpinCid', () => {
  it('deletes the CID with the JWT and a timeout', async () => {
    vi.stubEnv('PINATA_JWT', 'test-jwt')
    const seen: { url: unknown; init: { method?: unknown; headers?: unknown; signal?: unknown } }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn((url: unknown, init: { method?: unknown; headers?: unknown; signal?: unknown }) => {
        seen.push({ url, init })
        return Promise.resolve({ ok: true, status: 200 })
      }),
    )

    await expect(unpinCid(CID_V0)).resolves.toBe('unpinned')

    expect(seen[0]?.url).toBe(`https://api.pinata.cloud/pinning/unpin/${CID_V0}`)
    expect(seen[0]?.init).toMatchObject({ method: 'DELETE', headers: { Authorization: 'Bearer test-jwt' } })
    expect(seen[0]?.init.signal).toBeInstanceOf(AbortSignal)
  })

  it('treats an unknown CID as already unpinned', async () => {
    vi.stubEnv('PINATA_JWT', 'test-jwt')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 404 }))

    await expect(unpinCid(CID_V0)).resolves.toBe('already-unpinned')
  })

  it('maps upstream and network failures to PinningError', async () => {
    vi.stubEnv('PINATA_JWT', 'test-jwt')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500 }))
    await expect(unpinCid(CID_V0)).rejects.toBeInstanceOf(PinningError)

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    await expect(unpinCid(CID_V0)).rejects.toBeInstanceOf(PinningError)
  })

  it('rejects a placeholder JWT', async () => {
    vi.stubEnv('PINATA_JWT', 'change-me')

    await expect(unpinCid(CID_V0)).rejects.toThrow(/placeholder/u)
  })
})

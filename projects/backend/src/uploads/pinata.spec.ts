import { afterEach, describe, expect, it, vi } from 'vitest'
import { PinningError } from '../errors.ts'
import { CID_V0 } from '../test-fixtures.ts'
import { pinJson, unpinCid } from './pinata.ts'

const ADDRESS = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAY5HFKQ'
const PINATA_TARGET = { jwt: 'test-jwt', apiUrl: 'https://api.pinata.cloud' }
const UPLOAD_TARGET = { ...PINATA_TARGET, address: ADDRESS }

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('pinJson', () => {
  it('maps a malformed response body to PinningError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, status: 200, json: () => Promise.reject(new SyntaxError('Unexpected token')) }),
    )

    await expect(pinJson({ name: 'Kyogre' }, UPLOAD_TARGET)).rejects.toBeInstanceOf(PinningError)
  })

  it('maps a body-read timeout to PinningError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: () => Promise.reject(Object.assign(new Error('body read timed out'), { name: 'TimeoutError' })),
      }),
    )

    await expect(pinJson({ name: 'Kyogre' }, UPLOAD_TARGET)).rejects.toBeInstanceOf(PinningError)
  })

  it('uses a configured API base URL', async () => {
    const seen: unknown[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn((url: unknown) => {
        seen.push(url)
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ IpfsHash: CID_V0 }) })
      }),
    )

    await expect(pinJson({ name: 'Kyogre' }, { ...UPLOAD_TARGET, apiUrl: 'http://127.0.0.1:9999' })).resolves.toBe(CID_V0)
    expect(seen[0]).toBe('http://127.0.0.1:9999/pinning/pinJSONToIPFS')
  })
})

describe('unpinCid', () => {
  it('deletes the CID with the JWT and a timeout', async () => {
    const seen: { url: unknown; init: { method?: unknown; headers?: unknown; signal?: unknown } }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn((url: unknown, init: { method?: unknown; headers?: unknown; signal?: unknown }) => {
        seen.push({ url, init })
        return Promise.resolve({ ok: true, status: 200 })
      }),
    )

    await expect(unpinCid(CID_V0, PINATA_TARGET)).resolves.toBe('unpinned')

    expect(seen[0]?.url).toBe(`https://api.pinata.cloud/pinning/unpin/${CID_V0}`)
    expect(seen[0]?.init).toMatchObject({ method: 'DELETE', headers: { Authorization: 'Bearer test-jwt' } })
    expect(seen[0]?.init.signal).toBeInstanceOf(AbortSignal)
  })

  it('uses a configured API base URL', async () => {
    const seen: unknown[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn((url: unknown) => {
        seen.push(url)
        return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve('') })
      }),
    )

    await expect(unpinCid(CID_V0, { ...PINATA_TARGET, apiUrl: 'http://127.0.0.1:9999' })).resolves.toBe('unpinned')
    expect(seen[0]).toBe(`http://127.0.0.1:9999/pinning/unpin/${CID_V0}`)
  })

  it('treats an unknown CID as already unpinned', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 404 }))

    await expect(unpinCid(CID_V0, PINATA_TARGET)).resolves.toBe('already-unpinned')
  })

  it('consumes unpin response bodies for both outcomes', async () => {
    for (const [status, outcome] of [
      [200, 'unpinned'],
      [404, 'already-unpinned'],
    ] as const) {
      const text = vi.fn<() => Promise<string>>().mockResolvedValue('ok')
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: status === 200, status, text }))

      await expect(unpinCid(CID_V0, PINATA_TARGET)).resolves.toBe(outcome)
      expect(text).toHaveBeenCalledOnce()
    }
  })

  it('cancels unpin response bodies when text is unavailable', async () => {
    const cancel = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, body: { cancel } }))

    await expect(unpinCid(CID_V0, PINATA_TARGET)).resolves.toBe('unpinned')
    expect(cancel).toHaveBeenCalledOnce()
  })

  it('ignores unpin body drain failures', async () => {
    const cancel = vi.fn<() => Promise<void>>().mockRejectedValue(new Error('cancel failed'))
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, body: { cancel } }))

    await expect(unpinCid(CID_V0, PINATA_TARGET)).resolves.toBe('unpinned')
  })

  it('logs a bounded single-line upstream error snippet in PinningError', async () => {
    const body = `upstream\ndenied ${'x'.repeat(500)}`
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 401, text: () => Promise.resolve(body) }))

    let message = ''
    try {
      await unpinCid(CID_V0, PINATA_TARGET)
    } catch (error) {
      message = error instanceof Error ? error.message : ''
    }

    const prefix = 'pinning failed with status 401: '
    expect(message.startsWith(prefix)).toBe(true)
    expect(message).toContain('upstream denied')
    expect(message).not.toContain('\n')
    expect(message.length).toBeLessThanOrEqual(prefix.length + 200)
  })

  it('maps upstream and network failures to PinningError', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500 }))
    await expect(unpinCid(CID_V0, PINATA_TARGET)).rejects.toBeInstanceOf(PinningError)

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500, text: () => Promise.reject(new Error('read failed')) }))
    await expect(unpinCid(CID_V0, PINATA_TARGET)).rejects.toBeInstanceOf(PinningError)

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    await expect(unpinCid(CID_V0, PINATA_TARGET)).rejects.toBeInstanceOf(PinningError)
  })
})

import { afterEach, describe, expect, it, vi } from 'vitest'
import { PinningError } from '../errors.ts'
import { CID_V0 } from '../test-fixtures.ts'
import { pinJson, unpinCid } from './pinata.ts'

const ADDRESS = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAY5HFKQ'
const PINATA_TARGET = { jwt: 'test-jwt', apiUrl: 'https://api.pinata.cloud' }
const UPLOAD_TARGET = { ...PINATA_TARGET, address: ADDRESS }

async function unpinErrorMessage(): Promise<string> {
  try {
    await unpinCid(CID_V0, PINATA_TARGET)
  } catch (error) {
    if (error instanceof Error) return error.message
  }
  throw new Error('expected unpinCid to throw PinningError')
}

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

  it('reads only a bounded prefix from large error streams and cancels the stream', async () => {
    const chunk = new TextEncoder().encode(`upstream\nerror ${'x'.repeat(1_010)}`)
    let pulled = 0
    let cancelled = false
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1
        if (pulled <= 20) controller.enqueue(chunk)
        else controller.close()
      },
      cancel() {
        cancelled = true
      },
    })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(stream, { status: 502 })))

    const message = await unpinErrorMessage()
    const prefix = 'pinning failed with status 502: '
    expect(message.startsWith(prefix)).toBe(true)
    expect(message).toContain('upstream error')
    expect(message).not.toContain('\n')
    expect(message.length).toBeLessThanOrEqual(prefix.length + 200)
    expect(pulled).toBeLessThan(20)
    expect(cancelled).toBe(true)
  })

  it('handles short error streams, oversized single chunks, locked streams, and stream read failures', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('short\nfailure', { status: 503 })))
    await expect(unpinCid(CID_V0, PINATA_TARGET)).rejects.toThrow('pinning failed with status 503: short failure')

    let oversizedCancelled = false
    const oversized = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(`huge ${'y'.repeat(10_000)}`))
      },
      cancel() {
        oversizedCancelled = true
      },
    })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(oversized, { status: 502 })))
    const oversizedMessage = await unpinErrorMessage()
    expect(oversizedMessage).toMatch(/^pinning failed with status 502: huge y+$/u)
    expect(oversizedMessage.length).toBeLessThanOrEqual('pinning failed with status 502: '.length + 200)
    expect(oversizedCancelled).toBe(true)

    const lockedResponse = new Response('locked body', { status: 500 })
    const lockHolder = lockedResponse.body?.getReader()
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(lockedResponse))
    expect(await unpinErrorMessage()).toBe('pinning failed with status 500')
    lockHolder?.releaseLock()

    const failingCancel = vi.fn<() => Promise<void>>().mockRejectedValue(new Error('cancel failed'))
    const failingStream = new ReadableStream<Uint8Array>({
      pull() {
        throw new Error('stream broken')
      },
      cancel: failingCancel,
    })
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(failingStream, { status: 500 })))
    await expect(unpinCid(CID_V0, PINATA_TARGET)).rejects.toThrow('pinning failed with status 500')
  })

  it('logs a bounded single-line upstream error snippet in PinningError', async () => {
    const body = `upstream\ndenied ${'x'.repeat(500)}`
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 401, text: () => Promise.resolve(body) }))

    const message = await unpinErrorMessage()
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

import assert from 'node:assert/strict'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildApp } from '../app.ts'
import { pool } from '../db.ts'
import { coverBytes, keypair, resetUploadState, token } from '../test-fixtures.ts'
import { blockAddress } from './abuse.ts'
import { ALERT_UPLOAD_BYTES, DAILY_UPLOAD_BYTES, reserveUpload } from './quota.ts'

const PNG_BYTES = await coverBytes()

function pinOk(cid: string): void {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve({ IpfsHash: cid }) }))
}

describe('POST /uploads', () => {
  afterEach(async () => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    await resetUploadState()
  })

  it('pins an image and returns the CID', async () => {
    vi.stubEnv('PINATA_JWT', 'test-jwt')
    const seen: { url: unknown; init: { method?: unknown; headers?: unknown; body?: unknown; signal?: unknown } }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn((url: unknown, init: { method?: unknown; headers?: unknown; body?: unknown }) => {
        seen.push({ url, init })
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ IpfsHash: 'QmTestCid' }) })
      }),
    )
    const app = buildApp()

    const response = await app.inject({
      method: 'POST',
      url: '/uploads',
      headers: { authorization: `Bearer ${await token(app)}`, 'content-type': 'image/png' },
      payload: PNG_BYTES,
    })

    expect(response.statusCode).toBe(200)
    expect(response.json()).toStrictEqual({ cid: 'QmTestCid' })
    expect(seen).toHaveLength(1)
    expect(seen[0]?.url).toBe('https://api.pinata.cloud/pinning/pinFileToIPFS')
    expect(seen[0]?.init).toMatchObject({ method: 'POST', headers: { Authorization: 'Bearer test-jwt' } })
    expect(seen[0]?.init.signal).toBeInstanceOf(AbortSignal)
    assert(seen[0]?.init.body instanceof FormData)
    const file = seen[0].init.body.get('file')
    assert(file instanceof File)
    expect(file.type).toBe('image/webp')
  })

  it('pins under the given filename, sanitized', async () => {
    vi.stubEnv('PINATA_JWT', 'test-jwt')
    const names: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: unknown, init: { body?: unknown }) => {
        assert(init.body instanceof FormData)
        const file = init.body.get('file')
        assert(file instanceof File)
        names.push(file.name)
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ IpfsHash: 'QmTestCid' }) })
      }),
    )
    const app = buildApp()
    const headers = { authorization: `Bearer ${await token(app)}`, 'content-type': 'image/png' }

    await app.inject({ method: 'POST', url: '/uploads?filename=Kyogre.png', headers, payload: PNG_BYTES })
    await app.inject({ method: 'POST', url: '/uploads?filename=..%2F..%2Fevil.png', headers, payload: PNG_BYTES })
    await app.inject({ method: 'POST', url: '/uploads?filename=%2F%2F%2F', headers, payload: PNG_BYTES })
    await app.inject({ method: 'POST', url: '/uploads?filename=Rayquaza%27s%20cover%0A.png', headers, payload: PNG_BYTES })
    await app.inject({ method: 'POST', url: `/uploads?filename=${'a'.repeat(10_000)}`, headers, payload: PNG_BYTES })

    expect(names).toStrictEqual(['Kyogre.webp', 'evil.webp', 'upload.webp', "Rayquaza's cover.webp", `${'a'.repeat(100)}.webp`])
  })

  it('rejects both upload routes for a blocked address', async () => {
    vi.stubEnv('PINATA_JWT', 'test-jwt')
    const fetchMock = vi.fn<() => Promise<unknown>>()
    vi.stubGlobal('fetch', fetchMock)
    const app = buildApp()
    const { address, sk } = keypair()
    const auth = await token(app, address, sk)
    await blockAddress(address, 'spam campaign')

    const image = await app.inject({
      method: 'POST',
      url: '/uploads',
      headers: { authorization: `Bearer ${auth}`, 'content-type': 'image/png' },
      payload: PNG_BYTES,
    })
    const metadata = await app.inject({
      method: 'POST',
      url: '/uploads/metadata',
      headers: { authorization: `Bearer ${auth}` },
      payload: { name: 'Kyogre', description: 'spam' },
    })

    expect(image.statusCode).toBe(403)
    expect(metadata.statusCode).toBe(403)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects unauthenticated uploads', async () => {
    const fetchMock = vi.fn<() => Promise<unknown>>()
    vi.stubGlobal('fetch', fetchMock)
    const app = buildApp()

    const response = await app.inject({ method: 'POST', url: '/uploads', headers: { 'content-type': 'image/png' }, payload: PNG_BYTES })

    expect(response.statusCode).toBe(401)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects non-image bodies', async () => {
    const app = buildApp()

    const response = await app.inject({
      method: 'POST',
      url: '/uploads',
      headers: { authorization: `Bearer ${await token(app)}` },
      payload: { not: 'an image' },
    })

    expect(response.statusCode).toBe(400)
  })

  it('rejects an SVG cover before pinning', async () => {
    const fetchMock = vi.fn<() => Promise<unknown>>()
    vi.stubGlobal('fetch', fetchMock)
    const app = buildApp()

    const response = await app.inject({
      method: 'POST',
      url: '/uploads',
      headers: { authorization: `Bearer ${await token(app)}`, 'content-type': 'image/svg+xml' },
      payload: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
    })

    expect(response.statusCode).toBe(400)
    expect(response.json()).toStrictEqual({ error: 'Covers must be PNG, JPEG, WebP, or GIF. SVG is not supported.' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('returns 502 when Pinata rejects the pin', async () => {
    vi.stubEnv('PINATA_JWT', 'test-jwt')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500, json: () => Promise.resolve({}) }))
    const app = buildApp()

    const response = await app.inject({
      method: 'POST',
      url: '/uploads',
      headers: { authorization: `Bearer ${await token(app)}`, 'content-type': 'image/png' },
      payload: PNG_BYTES,
    })

    expect(response.statusCode).toBe(502)
  })

  it('returns 502 when Pinata returns no CID', async () => {
    vi.stubEnv('PINATA_JWT', 'test-jwt')
    const fetchMock = vi
      .fn<() => Promise<unknown>>()
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({}) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ IpfsHash: '' }) })
    vi.stubGlobal('fetch', fetchMock)
    const app = buildApp()
    const headers = { authorization: `Bearer ${await token(app)}`, 'content-type': 'image/png' }

    const missing = await app.inject({ method: 'POST', url: '/uploads', headers, payload: PNG_BYTES })
    const empty = await app.inject({ method: 'POST', url: '/uploads', headers, payload: PNG_BYTES })

    expect(missing.statusCode).toBe(502)
    expect(empty.statusCode).toBe(502)
  })

  it('returns 502 when the Pinata request fails', async () => {
    vi.stubEnv('PINATA_JWT', 'test-jwt')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    const app = buildApp()

    const response = await app.inject({
      method: 'POST',
      url: '/uploads',
      headers: { authorization: `Bearer ${await token(app)}`, 'content-type': 'image/png' },
      payload: PNG_BYTES,
    })

    expect(response.statusCode).toBe(502)
  })

  it('returns 429 when the address daily budget is spent', async () => {
    const app = buildApp()
    const { address, sk } = keypair()
    const auth = await token(app, address, sk)
    await reserveUpload(address, DAILY_UPLOAD_BYTES)
    const fetchMock = vi.fn<() => Promise<unknown>>()
    vi.stubGlobal('fetch', fetchMock)

    const response = await app.inject({
      method: 'POST',
      url: '/uploads',
      headers: { authorization: `Bearer ${auth}`, 'content-type': 'image/png' },
      payload: PNG_BYTES,
    })

    expect(response.statusCode).toBe(429)
    expect(response.json()).toStrictEqual({ error: 'Daily upload limit reached. Try again tomorrow.' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects an exhausted wallet before decoding the image', async () => {
    const app = buildApp()
    const { address, sk } = keypair()
    const auth = await token(app, address, sk)
    await reserveUpload(address, DAILY_UPLOAD_BYTES)
    const fetchMock = vi.fn<() => Promise<unknown>>()
    vi.stubGlobal('fetch', fetchMock)

    const response = await app.inject({
      method: 'POST',
      url: '/uploads',
      headers: { authorization: `Bearer ${auth}`, 'content-type': 'image/png' },
      payload: Buffer.from('not an image'),
    })

    expect(response.statusCode).toBe(429)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('returns 429 when the processed cover no longer fits', async () => {
    const app = buildApp()
    const { address, sk } = keypair()
    const auth = await token(app, address, sk)
    await reserveUpload(address, DAILY_UPLOAD_BYTES - 1)
    const fetchMock = vi.fn<() => Promise<unknown>>()
    vi.stubGlobal('fetch', fetchMock)

    const response = await app.inject({
      method: 'POST',
      url: '/uploads',
      headers: { authorization: `Bearer ${auth}`, 'content-type': 'image/png' },
      payload: PNG_BYTES,
    })

    expect(response.statusCode).toBe(429)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('marks the address for the alert above the daily threshold', async () => {
    vi.stubEnv('PINATA_JWT', 'test-jwt')
    pinOk('QmTestCid')
    const app = buildApp()
    const { address, sk } = keypair()
    const auth = await token(app, address, sk)
    await reserveUpload(address, ALERT_UPLOAD_BYTES - 1)

    const response = await app.inject({
      method: 'POST',
      url: '/uploads',
      headers: { authorization: `Bearer ${auth}`, 'content-type': 'image/png' },
      payload: PNG_BYTES,
    })

    expect(response.statusCode).toBe(200)
    const { rows } = await pool().query<{ alerted: boolean }>(
      "SELECT alerted FROM upload_quotas WHERE address = $1 AND day = (now() AT TIME ZONE 'UTC')::date",
      [address],
    )
    expect(rows[0]?.alerted).toBe(true)
  })

  it('answers CORS preflights', async () => {
    const app = buildApp()

    const preflight = await app.inject({ method: 'OPTIONS', url: '/uploads' })
    expect(preflight.statusCode).toBe(204)
    expect(preflight.headers['access-control-allow-origin']).toBe('*')

    const health = await app.inject({ method: 'GET', url: '/health' })
    expect(health.headers['access-control-allow-origin']).toBe('*')
  })

  it('returns 500 without PINATA_JWT', async () => {
    vi.stubEnv('PINATA_JWT', '')
    pinOk('QmTestCid')
    const app = buildApp()

    const response = await app.inject({
      method: 'POST',
      url: '/uploads',
      headers: { authorization: `Bearer ${await token(app)}`, 'content-type': 'image/png' },
      payload: PNG_BYTES,
    })

    expect(response.statusCode).toBe(500)
  })

  it('rejects the placeholder PINATA_JWT', async () => {
    vi.stubEnv('PINATA_JWT', 'change-me')
    pinOk('QmTestCid')
    const app = buildApp()

    const response = await app.inject({
      method: 'POST',
      url: '/uploads',
      headers: { authorization: `Bearer ${await token(app)}`, 'content-type': 'image/png' },
      payload: PNG_BYTES,
    })

    expect(response.statusCode).toBe(500)
    expect(response.json()).toStrictEqual({ error: 'upload failed' })
  })
})

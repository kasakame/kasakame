import assert from 'node:assert/strict'
import sharp from 'sharp'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { coverBytes, keypair, resetUploadState, sessionCookie, testApp, testPool } from '../test-fixtures.ts'
import { blockAddress } from './abuse.ts'
import { ALERT_UPLOAD_BYTES, DAILY_UPLOAD_BYTES, GLOBAL_DAILY_UPLOAD_BYTES, reserveUpload } from './quota.ts'

const PNG_BYTES = await coverBytes()

function pinOk(cid: string): void {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve({ IpfsHash: cid }) }))
}

describe('POST /uploads', () => {
  afterEach(async () => {
    vi.unstubAllGlobals()
    await resetUploadState()
  })

  it('pins an image and returns the CID', async () => {
    const seen: { url: unknown; init: { method?: unknown; headers?: unknown; body?: unknown; signal?: unknown } }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn((url: unknown, init: { method?: unknown; headers?: unknown; body?: unknown }) => {
        seen.push({ url, init })
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ IpfsHash: 'QmTestCid' }) })
      }),
    )
    const app = testApp()
    const { address, sk } = keypair()

    const response = await app.inject({
      method: 'POST',
      url: '/uploads',
      headers: { cookie: await sessionCookie(app, address, sk), 'content-type': 'image/png' },
      payload: PNG_BYTES,
    })

    expect(response.statusCode).toBe(200)
    expect(response.json()).toStrictEqual({ cid: 'QmTestCid' })
    expect(seen).toHaveLength(1)
    expect(seen[0]?.url).toBe('https://api.pinata.cloud/pinning/pinFileToIPFS')
    expect(seen[0]?.init).toMatchObject({ method: 'POST', headers: { Authorization: 'Bearer test-jwt' } })
    expect(seen[0]?.init.signal).toBeInstanceOf(AbortSignal)
    assert(seen[0]?.init.body instanceof FormData)
    const form = seen[0].init.body
    const file = form.get('file')
    assert(file instanceof File)
    expect(file.type).toBe('image/webp')
    const rawMetadata = form.get('pinataMetadata')
    assert(typeof rawMetadata === 'string')
    const metadata: unknown = JSON.parse(rawMetadata)
    expect(metadata).toStrictEqual({ name: file.name, keyvalues: { address } })
    const { rows } = await testPool().query<{ address: string; cid: string; kind: string; bytes: string; has_created_at: boolean }>(
      'SELECT address, cid, kind, bytes::text AS bytes, created_at IS NOT NULL AS has_created_at FROM uploaded_cids',
    )
    expect(rows).toStrictEqual([{ address, cid: 'QmTestCid', kind: 'image', bytes: String(file.size), has_created_at: true }])
  })

  it('pins an avatar upload as a 256px square WebP', async () => {
    const files: File[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: unknown, init: { body?: unknown }) => {
        assert(init.body instanceof FormData)
        const file = init.body.get('file')
        assert(file instanceof File)
        files.push(file)
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ IpfsHash: 'QmAvatarCid' }) })
      }),
    )
    const app = testApp()
    const { address, sk } = keypair()
    const wide = await sharp({ create: { width: 300, height: 100, channels: 3, background: '#00f' } })
      .png()
      .toBuffer()

    const response = await app.inject({
      method: 'POST',
      url: '/uploads?kind=avatar&filename=me.png',
      headers: { cookie: await sessionCookie(app, address, sk), 'content-type': 'image/png' },
      payload: wide,
    })

    expect(response.statusCode).toBe(200)
    expect(response.json()).toStrictEqual({ cid: 'QmAvatarCid' })
    const [file] = files
    assert(file)
    expect(file.name).toBe('me.webp')
    expect(file.type).toBe('image/webp')
    const metadata = await sharp(Buffer.from(await file.arrayBuffer())).metadata()
    expect(metadata.format).toBe('webp')
    expect(metadata.width).toBe(256)
    expect(metadata.height).toBe(256)
    expect(metadata.exif).toBeUndefined()
    const { rows } = await testPool().query<{ kind: string; bytes: string }>(
      'SELECT kind, bytes::text AS bytes FROM uploaded_cids WHERE address = $1',
      [address],
    )
    expect(rows).toStrictEqual([{ kind: 'image', bytes: String(file.size) }])
  })

  it('accepts explicit cover kind and rejects unknown kinds before pinning', async () => {
    const fetchMock = vi
      .fn<() => Promise<unknown>>()
      .mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve({ IpfsHash: 'QmCoverCid' }) })
    vi.stubGlobal('fetch', fetchMock)
    const app = testApp()
    const headers = { cookie: await sessionCookie(app), 'content-type': 'image/png' }

    const cover = await app.inject({ method: 'POST', url: '/uploads?kind=cover', headers, payload: PNG_BYTES })
    const unknown = await app.inject({ method: 'POST', url: '/uploads?kind=banner', headers, payload: PNG_BYTES })

    expect(cover.statusCode).toBe(200)
    expect(unknown.statusCode).toBe(400)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('pins under the given filename, sanitized', async () => {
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
    const app = testApp()
    const headers = { cookie: await sessionCookie(app), 'content-type': 'image/png' }

    await app.inject({ method: 'POST', url: '/uploads?filename=Kyogre.png', headers, payload: PNG_BYTES })
    await app.inject({ method: 'POST', url: '/uploads?filename=..%2F..%2Fevil.png', headers, payload: PNG_BYTES })
    await app.inject({ method: 'POST', url: '/uploads?filename=%2F%2F%2F', headers, payload: PNG_BYTES })
    await app.inject({ method: 'POST', url: '/uploads?filename=Rayquaza%27s%20cover%0A.png', headers, payload: PNG_BYTES })
    await app.inject({ method: 'POST', url: `/uploads?filename=${'a'.repeat(10_000)}`, headers, payload: PNG_BYTES })

    expect(names).toStrictEqual(['Kyogre.webp', 'evil.webp', 'upload.webp', "Rayquaza's cover.webp", `${'a'.repeat(100)}.webp`])
  })

  it('revokes the blocked address session and rejects both upload routes', async () => {
    const fetchMock = vi.fn<() => Promise<unknown>>()
    vi.stubGlobal('fetch', fetchMock)
    const app = testApp()
    const { address, sk } = keypair()
    const revokedCookie = await sessionCookie(app, address, sk)
    await blockAddress(address, 'spam campaign', testPool())

    const revoked = await app.inject({
      method: 'POST',
      url: '/uploads',
      headers: { cookie: revokedCookie, 'content-type': 'image/png' },
      payload: PNG_BYTES,
    })
    expect(revoked.statusCode).toBe(401)

    const freshCookie = await sessionCookie(app, address, sk)
    const image = await app.inject({
      method: 'POST',
      url: '/uploads',
      headers: { cookie: freshCookie, 'content-type': 'image/png' },
      payload: PNG_BYTES,
    })
    const avatar = await app.inject({
      method: 'POST',
      url: '/uploads?kind=avatar',
      headers: { cookie: freshCookie, 'content-type': 'image/png' },
      payload: PNG_BYTES,
    })
    const metadata = await app.inject({
      method: 'POST',
      url: '/uploads/metadata',
      headers: { cookie: freshCookie },
      payload: { name: 'Kyogre', description: 'spam' },
    })

    expect(image.statusCode).toBe(403)
    expect(avatar.statusCode).toBe(403)
    expect(metadata.statusCode).toBe(403)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects unauthenticated uploads', async () => {
    const fetchMock = vi.fn<() => Promise<unknown>>()
    vi.stubGlobal('fetch', fetchMock)
    const app = testApp()

    const response = await app.inject({ method: 'POST', url: '/uploads', headers: { 'content-type': 'image/png' }, payload: PNG_BYTES })

    expect(response.statusCode).toBe(401)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects non-image bodies', async () => {
    const app = testApp()

    const response = await app.inject({
      method: 'POST',
      url: '/uploads',
      headers: { cookie: await sessionCookie(app) },
      payload: { not: 'an image' },
    })

    expect(response.statusCode).toBe(400)
  })

  it.each([
    ['/uploads', 'Covers must be PNG, JPEG, WebP, or GIF. SVG is not supported.'],
    ['/uploads?kind=avatar', 'Avatars must be PNG, JPEG, WebP, or GIF. SVG is not supported.'],
  ])('rejects an SVG before pinning for %s', async (url, error) => {
    const fetchMock = vi.fn<() => Promise<unknown>>()
    vi.stubGlobal('fetch', fetchMock)
    const app = testApp()

    const response = await app.inject({
      method: 'POST',
      url,
      headers: { cookie: await sessionCookie(app), 'content-type': 'image/svg+xml' },
      payload: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
    })

    expect(response.statusCode).toBe(400)
    expect(response.json()).toStrictEqual({ error })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('returns 502 when Pinata rejects the pin', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500, json: () => Promise.resolve({}) }))
    const app = testApp()

    const response = await app.inject({
      method: 'POST',
      url: '/uploads',
      headers: { cookie: await sessionCookie(app), 'content-type': 'image/png' },
      payload: PNG_BYTES,
    })

    expect(response.statusCode).toBe(502)
  })

  it('returns 502 when Pinata returns no CID', async () => {
    const fetchMock = vi
      .fn<() => Promise<unknown>>()
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({}) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ IpfsHash: '' }) })
    vi.stubGlobal('fetch', fetchMock)
    const app = testApp()
    const headers = { cookie: await sessionCookie(app), 'content-type': 'image/png' }

    const missing = await app.inject({ method: 'POST', url: '/uploads', headers, payload: PNG_BYTES })
    const empty = await app.inject({ method: 'POST', url: '/uploads', headers, payload: PNG_BYTES })

    expect(missing.statusCode).toBe(502)
    expect(empty.statusCode).toBe(502)
  })

  it('returns 502 when the Pinata request fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    const app = testApp()

    const response = await app.inject({
      method: 'POST',
      url: '/uploads',
      headers: { cookie: await sessionCookie(app), 'content-type': 'image/png' },
      payload: PNG_BYTES,
    })

    expect(response.statusCode).toBe(502)
  })

  it('returns 429 with Retry-After when the address daily budget is spent', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const auth = await sessionCookie(app, address, sk)
    await reserveUpload(address, DAILY_UPLOAD_BYTES, testPool())
    const fetchMock = vi.fn<() => Promise<unknown>>()
    vi.stubGlobal('fetch', fetchMock)

    const response = await app.inject({
      method: 'POST',
      url: '/uploads',
      headers: { cookie: auth, 'content-type': 'image/png' },
      payload: PNG_BYTES,
    })

    expect(response.statusCode).toBe(429)
    expect(response.json()).toStrictEqual({ error: 'Daily upload limit reached. Try again tomorrow.' })
    expect(response.headers['retry-after']).toMatch(/^[1-9]\d*$/u)
    expect(Number(response.headers['retry-after'])).toBeLessThanOrEqual(86_400)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('returns 429 with Retry-After when the global daily budget is spent', async () => {
    const app = testApp()
    const auth = await sessionCookie(app)
    await testPool().query("INSERT INTO upload_global_quotas (day, bytes) VALUES ((now() AT TIME ZONE 'UTC')::date, $1)", [
      GLOBAL_DAILY_UPLOAD_BYTES,
    ])
    const fetchMock = vi.fn<() => Promise<unknown>>()
    vi.stubGlobal('fetch', fetchMock)

    const response = await app.inject({
      method: 'POST',
      url: '/uploads',
      headers: { cookie: auth, 'content-type': 'image/png' },
      payload: PNG_BYTES,
    })

    expect(response.statusCode).toBe(429)
    expect(response.headers['retry-after']).toMatch(/^[1-9]\d*$/u)
    expect(Number(response.headers['retry-after'])).toBeLessThanOrEqual(86_400)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects an exhausted wallet before decoding the image', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const auth = await sessionCookie(app, address, sk)
    await reserveUpload(address, DAILY_UPLOAD_BYTES, testPool())
    const fetchMock = vi.fn<() => Promise<unknown>>()
    vi.stubGlobal('fetch', fetchMock)

    const response = await app.inject({
      method: 'POST',
      url: '/uploads',
      headers: { cookie: auth, 'content-type': 'image/png' },
      payload: Buffer.from('not an image'),
    })

    expect(response.statusCode).toBe(429)
    expect(response.headers['retry-after']).toMatch(/^[1-9]\d*$/u)
    expect(Number(response.headers['retry-after'])).toBeLessThanOrEqual(86_400)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('returns 429 with Retry-After when the processed cover no longer fits', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const auth = await sessionCookie(app, address, sk)
    await reserveUpload(address, DAILY_UPLOAD_BYTES - 1, testPool())
    const fetchMock = vi.fn<() => Promise<unknown>>()
    vi.stubGlobal('fetch', fetchMock)

    const response = await app.inject({
      method: 'POST',
      url: '/uploads',
      headers: { cookie: auth, 'content-type': 'image/png' },
      payload: PNG_BYTES,
    })

    expect(response.statusCode).toBe(429)
    expect(response.headers['retry-after']).toMatch(/^[1-9]\d*$/u)
    expect(Number(response.headers['retry-after'])).toBeLessThanOrEqual(86_400)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('marks the address for the alert above the daily threshold', async () => {
    pinOk('QmTestCid')
    const app = testApp()
    const { address, sk } = keypair()
    const auth = await sessionCookie(app, address, sk)
    await reserveUpload(address, ALERT_UPLOAD_BYTES - 1, testPool())

    const response = await app.inject({
      method: 'POST',
      url: '/uploads',
      headers: { cookie: auth, 'content-type': 'image/png' },
      payload: PNG_BYTES,
    })

    expect(response.statusCode).toBe(200)
    const { rows } = await testPool().query<{ alerted: boolean }>(
      "SELECT alerted FROM upload_quotas WHERE address = $1 AND day = (now() AT TIME ZONE 'UTC')::date",
      [address],
    )
    expect(rows[0]?.alerted).toBe(true)
  })

  it('answers CORS preflights', async () => {
    const app = testApp()
    const origin = 'http://localhost:5173'

    const preflight = await app.inject({
      method: 'OPTIONS',
      url: '/uploads',
      headers: {
        origin,
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type, x-request-id',
      },
    })
    expect(preflight.statusCode).toBe(204)
    expect(preflight.headers['access-control-allow-origin']).toBe(origin)
    expect(preflight.headers['access-control-max-age']).toBe('600')

    const health = await app.inject({ method: 'GET', url: '/health', headers: { origin } })
    expect(health.headers['access-control-allow-origin']).toBe(origin)
  })
})

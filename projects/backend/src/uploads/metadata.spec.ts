import assert from 'node:assert/strict'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildApp } from '../app.ts'
import { isRecord } from '../record.ts'
import { CID_V0, keypair, resetUploadState, token } from '../test-fixtures.ts'
import { DAILY_UPLOAD_BYTES, reserveUpload } from './quota.ts'

const COVER = `ipfs://${CID_V0}`

describe('POST /uploads/metadata', () => {
  afterEach(async () => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    await resetUploadState()
  })

  it('pins metadata and returns the CID', async () => {
    vi.stubEnv('PINATA_JWT', 'test-jwt')
    const seen: { url: unknown; init: { body?: unknown } }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn((url: unknown, init: { body?: unknown }) => {
        seen.push({ url, init })
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ IpfsHash: 'QmMeta' }) })
      }),
    )
    const app = buildApp()
    const auth = await token(app)

    const response = await app.inject({
      method: 'POST',
      url: '/uploads/metadata',
      headers: { authorization: `Bearer ${auth}` },
      payload: { name: 'Kyogre', description: 'A story', image: COVER, category: 'Games' },
    })

    expect(response.statusCode).toBe(200)
    expect(response.json()).toStrictEqual({ cid: 'QmMeta' })
    expect(seen).toHaveLength(1)
    expect(seen[0]?.url).toBe('https://api.pinata.cloud/pinning/pinJSONToIPFS')
    const body: unknown = JSON.parse(String(seen[0]?.init.body))
    assert(isRecord(body))
    expect(body).toStrictEqual({
      pinataContent: { name: 'Kyogre', description: 'A story', image: COVER, category: 'Games' },
      pinataMetadata: { name: 'Kyogre' },
    })
  })

  it('omits blank optional fields', async () => {
    vi.stubEnv('PINATA_JWT', 'test-jwt')
    const seen: { body?: unknown }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: unknown, init: { body?: unknown }) => {
        seen.push({ body: init.body })
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ IpfsHash: 'QmMeta' }) })
      }),
    )
    const app = buildApp()

    const response = await app.inject({
      method: 'POST',
      url: '/uploads/metadata',
      headers: { authorization: `Bearer ${await token(app)}` },
      payload: { name: 'Kyogre', image: COVER },
    })

    expect(response.statusCode).toBe(200)
    const body: unknown = JSON.parse(String(seen[0]?.body))
    assert(isRecord(body))
    expect(body).toStrictEqual({ pinataContent: { name: 'Kyogre', image: COVER }, pinataMetadata: { name: 'Kyogre' } })
  })

  it('rejects unauthenticated bodies before JSON parsing', async () => {
    const app = buildApp()
    const response = await app.inject({
      method: 'POST',
      url: '/uploads/metadata',
      headers: { 'content-type': 'application/json' },
      payload: 'not json',
    })
    expect(response.statusCode).toBe(401)
  })

  it('rejects unauthenticated uploads', async () => {
    const fetchMock = vi.fn<() => Promise<unknown>>()
    vi.stubGlobal('fetch', fetchMock)
    const app = buildApp()

    const response = await app.inject({ method: 'POST', url: '/uploads/metadata', payload: { name: 'Kyogre', image: COVER } })

    expect(response.statusCode).toBe(401)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects missing names and empty metadata', async () => {
    const app = buildApp()
    const auth = await token(app)
    const headers = { authorization: `Bearer ${auth}` }

    const noName = await app.inject({ method: 'POST', url: '/uploads/metadata', headers, payload: { image: COVER } })
    const noImage = await app.inject({ method: 'POST', url: '/uploads/metadata', headers, payload: { name: 'Kyogre' } })
    const blankImage = await app.inject({ method: 'POST', url: '/uploads/metadata', headers, payload: { name: 'Kyogre', image: '' } })
    const badCategory = await app.inject({
      method: 'POST',
      url: '/uploads/metadata',
      headers,
      payload: { name: 'Kyogre', image: COVER, category: 7 },
    })

    expect(noName.statusCode).toBe(400)
    expect(noImage.statusCode).toBe(400)
    expect(blankImage.statusCode).toBe(400)
    expect(badCategory.statusCode).toBe(400)
  })

  it('rejects oversized metadata fields', async () => {
    const app = buildApp()
    const auth = await token(app)
    const headers = { authorization: `Bearer ${auth}` }

    const tooLongName = await app.inject({
      method: 'POST',
      url: '/uploads/metadata',
      headers,
      payload: { name: 'x'.repeat(124), image: COVER },
    })
    const tooLongDescription = await app.inject({
      method: 'POST',
      url: '/uploads/metadata',
      headers,
      payload: { name: 'Kyogre', description: 'x'.repeat(2_001), image: COVER },
    })
    const tooLongImage = await app.inject({
      method: 'POST',
      url: '/uploads/metadata',
      headers,
      payload: { name: 'Kyogre', image: 'x'.repeat(513) },
    })
    const tooLongCategory = await app.inject({
      method: 'POST',
      url: '/uploads/metadata',
      headers,
      payload: { name: 'Kyogre', image: COVER, category: 'x'.repeat(65) },
    })
    const badImage = await app.inject({
      method: 'POST',
      url: '/uploads/metadata',
      headers,
      payload: { name: 'Kyogre', image: 7, description: 'A story' },
    })

    expect(tooLongName.statusCode).toBe(400)
    expect(tooLongDescription.statusCode).toBe(400)
    expect(tooLongImage.statusCode).toBe(400)
    expect(tooLongCategory.statusCode).toBe(400)
    expect(badImage.statusCode).toBe(400)
  })

  it('rejects non-ipfs image values', async () => {
    const app = buildApp()
    const headers = { authorization: `Bearer ${await token(app)}` }
    const images = [
      'https://example.com/x.png',
      'http://example.com/x.png',
      'data:image/png;base64,AAAA',
      // eslint-disable-next-line no-script-url -- the test asserts that this scheme is rejected
      'javascript:alert(1)',
      'IPFS://QmCover',
    ]

    for (const image of images) {
      const response = await app.inject({ method: 'POST', url: '/uploads/metadata', headers, payload: { name: 'Kyogre', image } })
      expect(response.statusCode).toBe(400)
    }
  })

  it('rejects unsafe ipfs image paths', async () => {
    const app = buildApp()
    const headers = { authorization: `Bearer ${await token(app)}` }
    const images = [
      'ipfs://',
      'ipfs://QmCover',
      `${COVER}/x.png`,
      'ipfs://%E0%A4%A',
      'ipfs://QmCover/../x.png',
      'ipfs://QmCover/a\\b',
      'ipfs://QmCover/x.png?cache=1',
      'ipfs://QmCover/x.png#frag',
    ]

    for (const image of images) {
      const response = await app.inject({ method: 'POST', url: '/uploads/metadata', headers, payload: { name: 'Kyogre', image } })
      expect(response.statusCode).toBe(400)
    }
  })

  it('pins a trimmed safe ipfs image', async () => {
    vi.stubEnv('PINATA_JWT', 'test-jwt')
    const seen: { body?: unknown }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: unknown, init: { body?: unknown }) => {
        seen.push({ body: init.body })
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ IpfsHash: 'QmMeta' }) })
      }),
    )
    const app = buildApp()

    const response = await app.inject({
      method: 'POST',
      url: '/uploads/metadata',
      headers: { authorization: `Bearer ${await token(app)}` },
      payload: { name: 'Kyogre', image: `  ${COVER}  ` },
    })

    expect(response.statusCode).toBe(200)
    const body: unknown = JSON.parse(String(seen[0]?.body))
    assert(isRecord(body))
    expect(body).toStrictEqual({ pinataContent: { name: 'Kyogre', image: COVER }, pinataMetadata: { name: 'Kyogre' } })
  })

  it('pins text-only metadata with no image or a blank one', async () => {
    vi.stubEnv('PINATA_JWT', 'test-jwt')
    const seen: { body?: unknown }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: unknown, init: { body?: unknown }) => {
        seen.push({ body: init.body })
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ IpfsHash: 'QmMeta' }) })
      }),
    )
    const app = buildApp()
    const headers = { authorization: `Bearer ${await token(app)}` }

    const descriptionOnly = await app.inject({
      method: 'POST',
      url: '/uploads/metadata',
      headers,
      payload: { name: 'Kyogre', description: 'A story' },
    })
    const blankImage = await app.inject({
      method: 'POST',
      url: '/uploads/metadata',
      headers,
      payload: { name: 'Kyogre', image: '', category: 'Games' },
    })

    expect(descriptionOnly.statusCode).toBe(200)
    expect(blankImage.statusCode).toBe(200)
    const pinned = seen.map(({ body }) => {
      const json: unknown = JSON.parse(String(body))
      assert(isRecord(json))
      return json.pinataContent
    })
    expect(pinned).toStrictEqual([
      { name: 'Kyogre', description: 'A story' },
      { name: 'Kyogre', category: 'Games' },
    ])
  })

  it('rejects missing and null bodies', async () => {
    const app = buildApp()
    const headers = { authorization: `Bearer ${await token(app)}` }

    const missing = await app.inject({ method: 'POST', url: '/uploads/metadata', headers })
    const nullBody = await app.inject({
      method: 'POST',
      url: '/uploads/metadata',
      headers: { ...headers, 'content-type': 'application/json' },
      payload: 'null',
    })

    expect(missing.statusCode).toBe(400)
    expect(nullBody.statusCode).toBe(400)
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
      url: '/uploads/metadata',
      headers: { authorization: `Bearer ${auth}` },
      payload: { name: 'Kyogre', image: COVER },
    })

    expect(response.statusCode).toBe(429)
    expect(response.json()).toStrictEqual({ error: 'Daily upload limit reached. Try again tomorrow.' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('returns 502 when Pinata rejects the pin with a generic body', async () => {
    vi.stubEnv('PINATA_JWT', 'test-jwt')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500, text: () => Promise.resolve('pinata denied the request') }))
    const app = buildApp()

    const response = await app.inject({
      method: 'POST',
      url: '/uploads/metadata',
      headers: { authorization: `Bearer ${await token(app)}` },
      payload: { name: 'Kyogre', image: COVER },
    })

    expect(response.statusCode).toBe(502)
    expect(response.json()).toStrictEqual({ error: 'pinning failed' })
  })

  it('returns 502 when Pinata returns no CID', async () => {
    vi.stubEnv('PINATA_JWT', 'test-jwt')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve({}) }))
    const app = buildApp()

    const response = await app.inject({
      method: 'POST',
      url: '/uploads/metadata',
      headers: { authorization: `Bearer ${await token(app)}` },
      payload: { name: 'Kyogre', image: COVER },
    })

    expect(response.statusCode).toBe(502)
  })

  it('returns 502 when the Pinata response body is malformed or times out', async () => {
    vi.stubEnv('PINATA_JWT', 'test-jwt')
    const fetchMock = vi
      .fn<() => Promise<unknown>>()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.reject(new SyntaxError('Unexpected token')),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.reject(Object.assign(new Error('body read timed out'), { name: 'TimeoutError' })),
      })
    vi.stubGlobal('fetch', fetchMock)
    const app = buildApp()
    const headers = { authorization: `Bearer ${await token(app)}` }

    const malformed = await app.inject({
      method: 'POST',
      url: '/uploads/metadata',
      headers,
      payload: { name: 'Kyogre', image: COVER },
    })
    const timedOut = await app.inject({
      method: 'POST',
      url: '/uploads/metadata',
      headers,
      payload: { name: 'Kyogre', image: COVER },
    })

    expect(malformed.statusCode).toBe(502)
    expect(timedOut.statusCode).toBe(502)
  })

  it('returns 502 when the Pinata request fails', async () => {
    vi.stubEnv('PINATA_JWT', 'test-jwt')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    const app = buildApp()

    const response = await app.inject({
      method: 'POST',
      url: '/uploads/metadata',
      headers: { authorization: `Bearer ${await token(app)}` },
      payload: { name: 'Kyogre', image: COVER },
    })

    expect(response.statusCode).toBe(502)
  })

  it('returns 500 without PINATA_JWT', async () => {
    vi.stubEnv('PINATA_JWT', '')
    const pinOk = vi
      .fn<() => Promise<unknown>>()
      .mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve({ IpfsHash: 'QmMeta' }) })
    vi.stubGlobal('fetch', pinOk)
    const app = buildApp()

    const response = await app.inject({
      method: 'POST',
      url: '/uploads/metadata',
      headers: { authorization: `Bearer ${await token(app)}` },
      payload: { name: 'Kyogre', image: COVER },
    })

    expect(response.statusCode).toBe(500)
  })
})

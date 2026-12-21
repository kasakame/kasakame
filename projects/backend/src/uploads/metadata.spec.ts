import { MAX_TITLE_BYTES } from '@kasakame/constants'
import assert from 'node:assert/strict'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isRecord } from '../record.ts'
import { CID_V0, keypair, resetUploadState, sessionCookie, testApp, testPool } from '../test-fixtures.ts'
import { DAILY_UPLOAD_BYTES, reserveUpload } from './quota.ts'

const COVER = `ipfs://${CID_V0}`

describe('POST /uploads/metadata', () => {
  afterEach(async () => {
    vi.unstubAllGlobals()
    await resetUploadState()
  })

  it('pins metadata and returns the CID', async () => {
    const seen: { url: unknown; init: { body?: unknown } }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn((url: unknown, init: { body?: unknown }) => {
        seen.push({ url, init })
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ IpfsHash: 'QmMeta' }) })
      }),
    )
    const app = testApp()
    const { address, sk } = keypair()
    const auth = await sessionCookie(app, address, sk)
    const payload = { name: 'Kyogre', description: 'A story', image: COVER, category: 'Games' }

    const response = await app.inject({ method: 'POST', url: '/uploads/metadata', headers: { cookie: auth }, payload })

    expect(response.statusCode).toBe(200)
    expect(response.json()).toStrictEqual({ cid: 'QmMeta' })
    expect(seen).toHaveLength(1)
    expect(seen[0]?.url).toBe('https://api.pinata.cloud/pinning/pinJSONToIPFS')
    const body: unknown = JSON.parse(String(seen[0]?.init.body))
    assert(isRecord(body))
    expect(body).toStrictEqual({
      pinataContent: payload,
      pinataMetadata: { name: 'Kyogre', keyvalues: { address } },
    })
    const { rows } = await testPool().query<{ address: string; cid: string; kind: string; bytes: string; has_created_at: boolean }>(
      'SELECT address, cid, kind, bytes::text AS bytes, created_at IS NOT NULL AS has_created_at FROM uploaded_cids',
    )
    expect(rows).toStrictEqual([
      { address, cid: 'QmMeta', kind: 'metadata', bytes: String(Buffer.byteLength(JSON.stringify(payload))), has_created_at: true },
    ])
  })

  it('pins optional tiers, FAQ, and links and charges their serialized bytes', async () => {
    const seen: { body?: unknown }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: unknown, init: { body?: unknown }) => {
        seen.push({ body: init.body })
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ IpfsHash: 'QmMeta' }) })
      }),
    )
    const app = testApp()
    const { address, sk } = keypair()
    const auth = await sessionCookie(app, address, sk)
    const payload = {
      name: 'Kyogre',
      image: COVER,
      tiers: [
        { amount: 10, label: 'Supporter', description: 'A shout-out' },
        { amount: 50, label: 'Sponsor', description: '' },
        { amount: 100, label: 'Patron' },
      ],
      faq: [{ question: 'When?', answer: 'Soon\nMaybe' }],
      links: [{ label: 'Site', url: `  https://example.com/kyogre  ` }],
    }
    const pinned = {
      name: 'Kyogre',
      image: COVER,
      tiers: [
        { amount: 10, label: 'Supporter', description: 'A shout-out' },
        { amount: 50, label: 'Sponsor' },
        { amount: 100, label: 'Patron' },
      ],
      faq: payload.faq,
      links: [{ label: 'Site', url: 'https://example.com/kyogre' }],
    }

    const response = await app.inject({ method: 'POST', url: '/uploads/metadata', headers: { cookie: auth }, payload })

    expect(response.statusCode).toBe(200)
    const body: unknown = JSON.parse(String(seen[0]?.body))
    assert(isRecord(body))
    expect(body).toStrictEqual({
      pinataContent: pinned,
      pinataMetadata: { name: 'Kyogre', keyvalues: { address } },
    })
    const expectedBytes = String(Buffer.byteLength(JSON.stringify(pinned)))
    const uploaded = await testPool().query<{ bytes: string }>('SELECT bytes::text AS bytes FROM uploaded_cids WHERE address = $1', [
      address,
    ])
    const quota = await testPool().query<{ bytes: string }>(
      "SELECT bytes::text AS bytes FROM upload_quotas WHERE address = $1 AND day = (now() AT TIME ZONE 'UTC')::date",
      [address],
    )
    expect(uploaded.rows).toStrictEqual([{ bytes: expectedBytes }])
    expect(quota.rows).toStrictEqual([{ bytes: expectedBytes }])
  })

  it('omits blank optional fields', async () => {
    const seen: { body?: unknown }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: unknown, init: { body?: unknown }) => {
        seen.push({ body: init.body })
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ IpfsHash: 'QmMeta' }) })
      }),
    )
    const app = testApp()
    const { address, sk } = keypair()

    const response = await app.inject({
      method: 'POST',
      url: '/uploads/metadata',
      headers: { cookie: await sessionCookie(app, address, sk) },
      payload: { name: 'Kyogre', image: COVER },
    })

    expect(response.statusCode).toBe(200)
    const body: unknown = JSON.parse(String(seen[0]?.body))
    assert(isRecord(body))
    expect(body).toStrictEqual({
      pinataContent: { name: 'Kyogre', image: COVER },
      pinataMetadata: { name: 'Kyogre', keyvalues: { address } },
    })
  })

  it('omits empty optional arrays', async () => {
    const seen: { body?: unknown }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: unknown, init: { body?: unknown }) => {
        seen.push({ body: init.body })
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ IpfsHash: 'QmMeta' }) })
      }),
    )
    const app = testApp()
    const { address, sk } = keypair()
    const headers = { cookie: await sessionCookie(app, address, sk) }

    const withDescription = await app.inject({
      method: 'POST',
      url: '/uploads/metadata',
      headers,
      payload: { name: 'Kyogre', description: 'A story', tiers: [], faq: [], links: [] },
    })
    const onlyEmptyArrays = await app.inject({
      method: 'POST',
      url: '/uploads/metadata',
      headers,
      payload: { name: 'Kyogre', tiers: [], faq: [], links: [] },
    })

    expect(withDescription.statusCode).toBe(200)
    const body: unknown = JSON.parse(String(seen[0]?.body))
    assert(isRecord(body))
    expect(body).toStrictEqual({
      pinataContent: { name: 'Kyogre', description: 'A story' },
      pinataMetadata: { name: 'Kyogre', keyvalues: { address } },
    })
    expect(onlyEmptyArrays.statusCode).toBe(400)
    expect(onlyEmptyArrays.json()).toStrictEqual({ error: 'metadata needs at least one field beyond name' })
  })

  it('rejects unauthenticated bodies before JSON parsing', async () => {
    const app = testApp()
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
    const app = testApp()

    const response = await app.inject({ method: 'POST', url: '/uploads/metadata', payload: { name: 'Kyogre', image: COVER } })

    expect(response.statusCode).toBe(401)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('rejects missing names and empty metadata', async () => {
    const app = testApp()
    const auth = await sessionCookie(app)
    const headers = { cookie: auth }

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
    expect(noImage.json()).toStrictEqual({ error: 'metadata needs at least one field beyond name' })
    expect(blankImage.statusCode).toBe(400)
    expect(blankImage.json()).toStrictEqual({ error: 'metadata needs at least one field beyond name' })
    expect(badCategory.statusCode).toBe(400)
  })

  it('rejects oversized metadata fields', async () => {
    const app = testApp()
    const auth = await sessionCookie(app)
    const headers = { cookie: auth }

    const tooLongName = await app.inject({
      method: 'POST',
      url: '/uploads/metadata',
      headers,
      payload: { name: 'x'.repeat(MAX_TITLE_BYTES + 1), image: COVER },
    })
    const multibyteName = await app.inject({
      method: 'POST',
      url: '/uploads/metadata',
      headers,
      payload: { name: 'é'.repeat(Math.floor(MAX_TITLE_BYTES / 2) + 1), image: COVER },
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
    expect(multibyteName.statusCode).toBe(400)
    expect(tooLongDescription.statusCode).toBe(400)
    expect(tooLongImage.statusCode).toBe(400)
    expect(tooLongCategory.statusCode).toBe(400)
    expect(badImage.statusCode).toBe(400)
  })

  it('rejects malformed tier amounts and URLs', async () => {
    const app = testApp()
    const invalid = [
      { name: 'Kyogre', tiers: [{ amount: -1, label: 'Supporter' }] },
      { name: 'Kyogre', tiers: [{ amount: 0, label: 'Supporter' }] },
      { name: 'Kyogre', tiers: [{ amount: 0.05, label: 'Supporter' }] },
      { name: 'Kyogre', tiers: [{ amount: '10', label: 'Supporter' }] },
      { name: 'Kyogre', tiers: [{ amount: 'abc', label: 'Supporter' }] },
      { name: 'Kyogre', tiers: [{ amount: 10 }] },
      { name: 'Kyogre', links: [{ label: 'Site', url: 'http://example.com' }] },
      // eslint-disable-next-line no-script-url -- the test asserts that this scheme is rejected
      { name: 'Kyogre', links: [{ label: 'Site', url: 'javascript:alert(1)' }] },
      { name: 'Kyogre', links: [{ label: 'Site', url: 'data:text/html,hi' }] },
      { name: 'Kyogre', links: [{ label: 'Site', url: 'https://' }] },
      { name: 'Kyogre', links: [{ label: 'Site', url: 'https:example.com' }] },
      { name: 'Kyogre', links: [{ label: 'Site', url: '/relative' }] },
      { name: 'Kyogre', links: [{ label: 'Site' }] },
      { name: 'Kyogre', tiers: [{ amount: 10, label: '   ' }] },
      { name: 'Kyogre', faq: [{ question: '   ', answer: 'Soon' }] },
      { name: 'Kyogre', faq: [{ question: 'When?', answer: '   ' }] },
      { name: 'Kyogre', links: [{ label: '   ', url: 'https://example.com' }] },
    ]

    for (const payload of invalid) {
      const response = await app.inject({
        method: 'POST',
        url: '/uploads/metadata',
        headers: { cookie: await sessionCookie(app) },
        payload,
      })
      expect(response.statusCode).toBe(400)
    }
  })

  it('rejects control characters and oversized optional metadata', async () => {
    const app = testApp()
    const tier = { amount: 10, label: 'Supporter' }
    const faq = { question: 'When?', answer: 'Soon' }
    const link = { label: 'Site', url: 'https://example.com' }
    const invalid = [
      { name: 'Bad\u0000Name', image: COVER },
      { name: 'Kyogre', description: 'Bad\u0000Story', image: COVER },
      { name: 'Kyogre', category: 'Bad\u0000Category', image: COVER },
      { name: 'Kyogre', tiers: [{ ...tier, label: 'Bad\u0000Label' }] },
      { name: 'Kyogre', tiers: [{ ...tier, description: 'Bad\u0007Description' }] },
      { name: 'Kyogre', faq: [{ ...faq, question: 'Bad\u0000Question' }] },
      { name: 'Kyogre', faq: [{ ...faq, answer: 'Bad\u0007Answer' }] },
      { name: 'Kyogre', links: [{ ...link, label: 'Bad\u0000Label' }] },
      { name: 'Kyogre', links: [{ ...link, url: 'https://example.com/\u0000' }] },
      { name: 'Kyogre', tiers: Array.from({ length: 11 }, () => tier) },
      { name: 'Kyogre', faq: Array.from({ length: 11 }, () => faq) },
      { name: 'Kyogre', links: Array.from({ length: 11 }, () => link) },
      { name: 'Kyogre', tiers: [{ ...tier, label: 'x'.repeat(65) }] },
      { name: 'Kyogre', tiers: [{ ...tier, description: 'x'.repeat(201) }] },
      { name: 'Kyogre', faq: [{ ...faq, question: 'x'.repeat(201) }] },
      { name: 'Kyogre', faq: [{ ...faq, answer: 'x'.repeat(1_001) }] },
      { name: 'Kyogre', links: [{ ...link, label: 'x'.repeat(65) }] },
      { name: 'Kyogre', links: [{ ...link, url: `https://example.com/${'x'.repeat(513)}` }] },
    ]

    for (const payload of invalid) {
      const response = await app.inject({
        method: 'POST',
        url: '/uploads/metadata',
        headers: { cookie: await sessionCookie(app) },
        payload,
      })
      expect(response.statusCode).toBe(400)
    }
  })

  it('rejects non-ipfs image values', async () => {
    const app = testApp()
    const headers = { cookie: await sessionCookie(app) }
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
    const app = testApp()
    const headers = { cookie: await sessionCookie(app) }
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
    const seen: { body?: unknown }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: unknown, init: { body?: unknown }) => {
        seen.push({ body: init.body })
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ IpfsHash: 'QmMeta' }) })
      }),
    )
    const app = testApp()
    const { address, sk } = keypair()

    const response = await app.inject({
      method: 'POST',
      url: '/uploads/metadata',
      headers: { cookie: await sessionCookie(app, address, sk) },
      payload: { name: 'Kyogre', image: `  ${COVER}  ` },
    })

    expect(response.statusCode).toBe(200)
    const body: unknown = JSON.parse(String(seen[0]?.body))
    assert(isRecord(body))
    expect(body).toStrictEqual({
      pinataContent: { name: 'Kyogre', image: COVER },
      pinataMetadata: { name: 'Kyogre', keyvalues: { address } },
    })
  })

  it('pins text-only metadata with no image or a blank one', async () => {
    const seen: { body?: unknown }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: unknown, init: { body?: unknown }) => {
        seen.push({ body: init.body })
        return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ IpfsHash: 'QmMeta' }) })
      }),
    )
    const app = testApp()
    const headers = { cookie: await sessionCookie(app) }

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

  it('caps metadata JSON request bodies', async () => {
    const app = testApp()
    const headers = { cookie: await sessionCookie(app) }

    const response = await app.inject({
      method: 'POST',
      url: '/uploads/metadata',
      headers,
      payload: { name: 'Kyogre', description: 'x'.repeat(17_000) },
    })

    expect(response.statusCode).toBe(413)
    expect(response.json<{ error: string }>().error).toBeTypeOf('string')
  })

  it('rejects missing and null bodies', async () => {
    const app = testApp()
    const headers = { cookie: await sessionCookie(app) }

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

  it('returns 429 with Retry-After when the address daily budget is spent', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const auth = await sessionCookie(app, address, sk)
    await reserveUpload(address, DAILY_UPLOAD_BYTES, testPool())
    const fetchMock = vi.fn<() => Promise<unknown>>()
    vi.stubGlobal('fetch', fetchMock)

    const response = await app.inject({
      method: 'POST',
      url: '/uploads/metadata',
      headers: { cookie: auth },
      payload: { name: 'Kyogre', image: COVER },
    })

    expect(response.statusCode).toBe(429)
    expect(response.json()).toStrictEqual({ error: 'Daily upload limit reached. Try again tomorrow.' })
    expect(response.headers['retry-after']).toMatch(/^[1-9]\d*$/u)
    expect(Number(response.headers['retry-after'])).toBeLessThanOrEqual(86_400)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('returns 502 when Pinata rejects the pin with a generic body', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500, text: () => Promise.resolve('pinata denied the request') }))
    const app = testApp()

    const response = await app.inject({
      method: 'POST',
      url: '/uploads/metadata',
      headers: { cookie: await sessionCookie(app) },
      payload: { name: 'Kyogre', image: COVER },
    })

    expect(response.statusCode).toBe(502)
    expect(response.json()).toStrictEqual({ error: 'pinning failed' })
  })

  it('returns 502 when Pinata returns no CID', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, status: 200, json: () => Promise.resolve({}) }))
    const app = testApp()

    const response = await app.inject({
      method: 'POST',
      url: '/uploads/metadata',
      headers: { cookie: await sessionCookie(app) },
      payload: { name: 'Kyogre', image: COVER },
    })

    expect(response.statusCode).toBe(502)
  })

  it('returns 502 when the Pinata response body is malformed or times out', async () => {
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
    const app = testApp()
    const headers = { cookie: await sessionCookie(app) }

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
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    const app = testApp()

    const response = await app.inject({
      method: 'POST',
      url: '/uploads/metadata',
      headers: { cookie: await sessionCookie(app) },
      payload: { name: 'Kyogre', image: COVER },
    })

    expect(response.statusCode).toBe(502)
  })
})

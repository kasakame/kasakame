import { afterEach, describe, expect, it, vi } from 'vitest'
import { MAX_METADATA_CATEGORY, MAX_METADATA_DESCRIPTION } from '../../schemas.ts'
import { CID_V0, CID_V1 } from '../../test-fixtures.ts'
import { campaignCids, fetchCampaignMetadata, parseCachedMetadata } from './metadata.ts'

const GATEWAY = 'https://gateway.example/ipfs/'
const MAX_METADATA_BYTES = 262_144

function jsonResponse(value: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })
}

describe('parseCachedMetadata', () => {
  it('returns null fields for non-object and blank values', () => {
    expect(parseCachedMetadata(null)).toStrictEqual({ description: null, category: null, image: null })
    expect(parseCachedMetadata({ description: '  ', category: '   ', image: '' })).toStrictEqual({
      description: null,
      category: null,
      image: null,
    })
  })

  it('keeps valid fields and rejects invalid ones', () => {
    expect(
      parseCachedMetadata({
        description: 'A story\nwith lines',
        category: 'Games',
        image: ` ipfs://${CID_V0} `,
      }),
    ).toStrictEqual({
      description: 'A story\nwith lines',
      category: 'Games',
      image: `ipfs://${CID_V0}`,
    })
    expect(
      parseCachedMetadata({
        description: 'x'.repeat(MAX_METADATA_DESCRIPTION + 1),
        category: 'x'.repeat(MAX_METADATA_CATEGORY + 1),
        image: `ipfs://${CID_V1}`,
      }),
    ).toStrictEqual({ description: null, category: null, image: `ipfs://${CID_V1}` })
    expect(parseCachedMetadata({ description: '😀'.repeat(MAX_METADATA_DESCRIPTION), category: 'Games', image: null })).toStrictEqual({
      description: '😀'.repeat(MAX_METADATA_DESCRIPTION),
      category: 'Games',
      image: null,
    })
    expect(parseCachedMetadata({ description: '😀'.repeat(MAX_METADATA_DESCRIPTION + 1), category: 'Games', image: null })).toStrictEqual({
      description: null,
      category: 'Games',
      image: null,
    })
    expect(
      parseCachedMetadata({ description: 'bad\u0000text', category: 'bad\u0000text', image: 'https://example.com/a.png' }),
    ).toStrictEqual({
      description: null,
      category: null,
      image: null,
    })
    expect(parseCachedMetadata({ description: 1, category: true, image: 3 })).toStrictEqual({
      description: null,
      category: null,
      image: null,
    })
  })
})

describe('fetchCampaignMetadata', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('rejects unsupported URIs without fetching', async () => {
    const fetchMock = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchCampaignMetadata(`https://example.com/meta.json`, GATEWAY)).resolves.toStrictEqual({ status: 'invalid' })
    await expect(fetchCampaignMetadata('ipfs://QmShort', GATEWAY)).resolves.toStrictEqual({ status: 'invalid' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('fetches a valid blob through the gateway', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse({ description: 'A story', category: 'Games', image: `ipfs://${CID_V0}` }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchCampaignMetadata(`ipfs://${CID_V0}`, GATEWAY)).resolves.toStrictEqual({
      status: 'ok',
      metadata: { description: 'A story', category: 'Games', image: `ipfs://${CID_V0}` },
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] ?? []
    expect(url).toBe(`${GATEWAY}${CID_V0}`)
    expect(init?.referrerPolicy).toBe('no-referrer')
    expect(init?.signal).toBeInstanceOf(AbortSignal)
  })

  it('combines the request timeout with a shutdown signal', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse({ description: 'A story', category: 'Games', image: `ipfs://${CID_V0}` }))
    vi.stubGlobal('fetch', fetchMock)
    const controller = new AbortController()

    await expect(fetchCampaignMetadata(`ipfs://${CID_V0}`, GATEWAY, controller.signal)).resolves.toMatchObject({ status: 'ok' })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('maps network, non-2xx, and stream failures to unavailable', async () => {
    const fetchMock = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchMock)
    fetchMock.mockRejectedValueOnce(new Error('network down'))
    await expect(fetchCampaignMetadata(`ipfs://${CID_V0}`, GATEWAY)).resolves.toStrictEqual({ status: 'unavailable' })
    for (const status of [400, 403, 404, 408, 429, 503]) {
      fetchMock.mockResolvedValueOnce(new Response('busy', { status }))
      await expect(fetchCampaignMetadata(`ipfs://${CID_V0}`, GATEWAY)).resolves.toStrictEqual({ status: 'unavailable' })
    }
  })

  it('maps missing, oversized, and malformed bodies to invalid', async () => {
    const fetchMock = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchMock)
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 200 }))
    await expect(fetchCampaignMetadata(`ipfs://${CID_V0}`, GATEWAY)).resolves.toStrictEqual({ status: 'invalid' })
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 200, headers: { 'content-length': String(MAX_METADATA_BYTES + 1) } }))
    await expect(fetchCampaignMetadata(`ipfs://${CID_V0}`, GATEWAY)).resolves.toStrictEqual({ status: 'invalid' })

    const cancel = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(MAX_METADATA_BYTES + 1))
      },
      cancel,
    })
    fetchMock.mockResolvedValueOnce(new Response(stream, { status: 200 }))
    await expect(fetchCampaignMetadata(`ipfs://${CID_V0}`, GATEWAY)).resolves.toStrictEqual({ status: 'invalid' })
    expect(cancel).toHaveBeenCalled()

    fetchMock.mockResolvedValueOnce(new Response('{', { status: 200 }))
    await expect(fetchCampaignMetadata(`ipfs://${CID_V0}`, GATEWAY)).resolves.toStrictEqual({ status: 'invalid' })

    const cancelRejecting = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(MAX_METADATA_BYTES + 1))
      },
      cancel() {
        return Promise.reject(new Error('cancel failed'))
      },
    })
    fetchMock.mockResolvedValueOnce(new Response(cancelRejecting, { status: 200 }))
    await expect(fetchCampaignMetadata(`ipfs://${CID_V0}`, GATEWAY)).resolves.toStrictEqual({ status: 'invalid' })

    const cancelFailing = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(1))
      },
      cancel() {
        return Promise.reject(new Error('cancel failed'))
      },
    })
    fetchMock.mockResolvedValueOnce(new Response(cancelFailing, { status: 404 }))
    await expect(fetchCampaignMetadata(`ipfs://${CID_V0}`, GATEWAY)).resolves.toStrictEqual({ status: 'unavailable' })

    const failing = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(new Error('connection reset'))
      },
    })
    fetchMock.mockResolvedValueOnce(new Response(failing, { status: 200 }))
    await expect(fetchCampaignMetadata(`ipfs://${CID_V0}`, GATEWAY)).resolves.toStrictEqual({ status: 'unavailable' })
  })
})

describe('campaignCids', () => {
  it('extracts metadata and image CIDs', () => {
    expect(campaignCids(`ipfs://${CID_V0}`, null)).toStrictEqual([{ cid: CID_V0, kind: 'metadata' }])
    expect(campaignCids(`ipfs://${CID_V0}`, `ipfs://${CID_V1}`)).toStrictEqual([
      { cid: CID_V0, kind: 'metadata' },
      { cid: CID_V1, kind: 'image' },
    ])
    expect(campaignCids('https://example.com/meta.json', 'not-an-ipfs-uri')).toStrictEqual([])
  })
})

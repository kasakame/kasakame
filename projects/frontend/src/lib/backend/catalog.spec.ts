import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mockFetch } from '../../test/fetch'
import type * as Log from '../log'
import { logDebug } from '../log'
import { fetchCatalogCampaign, fetchCatalogCampaigns, syncCatalogCampaign } from './catalog'

const HTTP_OK = 200
const logDebugMock = vi.mocked(logDebug)

vi.mock('../log', async (importOriginal) => {
  const actual = await importOriginal<typeof Log>()
  return {
    ...actual,
    logDebug: vi.fn<typeof logDebug>(),
  }
})

function okJson(json: unknown): { status: number; json: () => Promise<unknown> } {
  return { status: HTTP_OK, json: () => Promise.resolve(json) }
}

function catalogJson(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    app_id: '42',
    creator: 'CREATOR',
    title: 'My campaign',
    metadata_uri: 'ipfs://QmMetadata',
    description: 'A story',
    category: 'books',
    image: 'ipfs://QmCover',
    goal: '10000000',
    hard_cap: '20000000',
    starts_at: '900',
    deadline: '1000',
    status: 'live',
    outcome: null,
    raised: '5000000',
    backer_count: 2,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    stale: false,
    ...overrides,
  }
}

describe('fetchCatalogCampaigns', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('returns undefined when the backend is unconfigured', async () => {
    vi.stubEnv('VITE_BACKEND_URL', '')
    const fetchMock = mockFetch()
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchCatalogCampaigns({ offset: 0, limit: 24 })).resolves.toBeUndefined()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('maps a catalog page and sends paging parameters', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch().mockResolvedValue(okJson({ campaigns: [catalogJson()], next_offset: 24, stale: false }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchCatalogCampaigns({ offset: 24, limit: 24 })).resolves.toStrictEqual({
      campaigns: [
        {
          campaign: {
            id: 42n,
            creator: 'CREATOR',
            title: 'My campaign',
            metadataUri: 'ipfs://QmMetadata',
            goalMicroAlgos: 10_000_000n,
            raisedMicroAlgos: 5_000_000n,
            deadlineSeconds: 1000n,
            startsAtSeconds: 900n,
            hardCapMicroAlgos: 20_000_000n,
            remainingCapacityMicroAlgos: 15_000_000n,
            status: 'open',
            claimed: false,
            deleted: false,
          },
          metadata: { description: 'A story', category: 'books', image: 'ipfs://QmCover' },
        },
      ],
      nextOffset: 24,
      stale: false,
    })
    expect(fetchMock.mock.calls[0]?.[0]).toBe('http://backend/campaigns?limit=24&offset=24')
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ credentials: 'include' })
    expect(fetchMock.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal)
  })

  it('sends the status filter and maps an empty last page', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch().mockResolvedValue(okJson({ campaigns: [], next_offset: null, stale: false }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchCatalogCampaigns({ offset: 0, limit: 24, status: 'funded' })).resolves.toStrictEqual({
      campaigns: [],
      nextOffset: undefined,
      stale: false,
    })
    expect(fetchMock).toHaveBeenCalledWith('http://backend/campaigns?limit=24&offset=0&status=funded', expect.anything())
  })

  it('sends category and sort filters', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch().mockResolvedValue(okJson({ campaigns: [], next_offset: null, stale: false }))
    vi.stubGlobal('fetch', fetchMock)

    await fetchCatalogCampaigns({ offset: 0, limit: 24, category: 'Books', sort: 'most-funded' })

    expect(fetchMock).toHaveBeenCalledWith('http://backend/campaigns?limit=24&offset=0&category=Books&sort=most-funded', expect.anything())
  })

  it('maps every catalog status and outcome variant', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const entries = [
      catalogJson({
        app_id: '1',
        status: 'ended',
        outcome: 'funded',
        hard_cap: null,
        starts_at: null,
        description: null,
        category: null,
        image: null,
      }),
      catalogJson({
        app_id: '2',
        status: 'ended',
        outcome: 'claimed',
        raised: '20000000',
        category: 'art',
        description: null,
        image: null,
      }),
      catalogJson({ app_id: '3', status: 'ended', outcome: 'failed', hard_cap: '0', starts_at: '0', category: null }),
      catalogJson({ app_id: '4', status: 'ended', outcome: 'aborted' }),
      catalogJson({ app_id: '5', status: 'deleted', outcome: 'failed' }),
      catalogJson({ app_id: '6', status: 'deleted', outcome: null }),
      catalogJson({ app_id: '7', status: 'deleted', outcome: 'claimed' }),
    ]
    vi.stubGlobal('fetch', mockFetch().mockResolvedValue(okJson({ campaigns: entries, next_offset: null, stale: false })))

    const page = await fetchCatalogCampaigns({ offset: 0, limit: 24 })
    expect(page?.stale).toBe(false)
    expect(
      page?.campaigns.map(({ campaign, metadata }) => [
        campaign.id,
        campaign.status,
        campaign.claimed,
        campaign.deleted,
        campaign.hardCapMicroAlgos,
        campaign.startsAtSeconds,
        metadata,
      ]),
    ).toStrictEqual([
      [1n, 'successful', false, false, undefined, undefined, null],
      [2n, 'successful', true, false, 20_000_000n, 900n, { category: 'art' }],
      [3n, 'failed', false, false, undefined, undefined, { description: 'A story', image: 'ipfs://QmCover' }],
      [4n, 'failed', false, false, 20_000_000n, 900n, { description: 'A story', category: 'books', image: 'ipfs://QmCover' }],
      [5n, 'failed', false, true, 20_000_000n, 900n, { description: 'A story', category: 'books', image: 'ipfs://QmCover' }],
      [6n, 'failed', false, true, 20_000_000n, 900n, { description: 'A story', category: 'books', image: 'ipfs://QmCover' }],
      [7n, 'successful', true, true, 20_000_000n, 900n, { description: 'A story', category: 'books', image: 'ipfs://QmCover' }],
    ])
    expect(page?.campaigns[1]?.campaign.remainingCapacityMicroAlgos).toBe(0n)
    expect(page?.campaigns[0]?.metadata).toBeNull()
  })

  it('preserves a stale catalog response flag', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal('fetch', mockFetch().mockResolvedValue(okJson({ campaigns: [], next_offset: null, stale: true })))

    await expect(fetchCatalogCampaigns({ offset: 0, limit: 24 })).resolves.toStrictEqual({
      campaigns: [],
      nextOffset: undefined,
      stale: true,
    })
  })

  it.each([
    ['a non-object body', null],
    ['a non-array campaigns field', { campaigns: 'x', next_offset: null, stale: false }],
    ['a string next offset', { campaigns: [], next_offset: '5', stale: false }],
    ['a fractional next offset', { campaigns: [], next_offset: 1.5, stale: false }],
    ['a negative next offset', { campaigns: [], next_offset: -1, stale: false }],
    ['an invalid campaign entry', { campaigns: [{}], next_offset: null, stale: false }],
    ['a missing stale flag', { campaigns: [], next_offset: null }],
    ['a non-boolean stale flag', { campaigns: [], next_offset: null, stale: 'false' }],
  ])('returns undefined for %s', async (_label, body) => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal('fetch', mockFetch().mockResolvedValue(okJson(body)))

    await expect(fetchCatalogCampaigns({ offset: 0, limit: 24 })).resolves.toBeUndefined()
  })

  it('returns undefined when the backend answers with an error or is unreachable', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce({ status: 503, json: () => Promise.resolve({}) })
        .mockRejectedValueOnce(new Error('offline')),
    )

    await expect(fetchCatalogCampaigns({ offset: 0, limit: 24 })).resolves.toBeUndefined()
    await expect(fetchCatalogCampaigns({ offset: 0, limit: 24 })).resolves.toBeUndefined()
  })
})

describe('syncCatalogCampaign', () => {
  beforeEach(() => {
    logDebugMock.mockClear()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('does nothing when the backend is unconfigured', async () => {
    vi.stubEnv('VITE_BACKEND_URL', '')
    const fetchMock = mockFetch()
    vi.stubGlobal('fetch', fetchMock)

    await expect(syncCatalogCampaign(42n)).resolves.toBeUndefined()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('posts a best-effort sync hint and ignores non-200 responses', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch()
      .mockResolvedValueOnce(okJson({}))
      .mockResolvedValueOnce({ status: 429, json: () => Promise.resolve({}) })
    vi.stubGlobal('fetch', fetchMock)

    await expect(syncCatalogCampaign(42n)).resolves.toBeUndefined()
    await expect(syncCatalogCampaign(43n)).resolves.toBeUndefined()

    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      'http://backend/campaigns/42/sync',
      expect.objectContaining({ method: 'POST', credentials: 'include', keepalive: true }),
    )
    expect(fetchMock.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal)
    expect(fetchMock).toHaveBeenNthCalledWith(2, 'http://backend/campaigns/43/sync', expect.objectContaining({ method: 'POST' }))
    expect(logDebugMock).toHaveBeenCalledWith('catalog-sync', expect.any(Error))
  })

  it('swallows network failures silently', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const offline = new Error('offline')
    vi.stubGlobal('fetch', mockFetch().mockRejectedValue(offline))

    await expect(syncCatalogCampaign(42n)).resolves.toBeUndefined()
    expect(logDebugMock).toHaveBeenCalledWith('catalog-sync', offline)
  })
})

describe('fetchCatalogCampaign', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('returns undefined when the backend is unconfigured', async () => {
    vi.stubEnv('VITE_BACKEND_URL', '')
    const fetchMock = mockFetch()
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchCatalogCampaign(42n)).resolves.toBeUndefined()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('reads one campaign and maps missing metadata to null', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch().mockResolvedValue(
      okJson(catalogJson({ description: null, category: null, image: null, hard_cap: null, starts_at: null })),
    )
    vi.stubGlobal('fetch', fetchMock)

    const entry = await fetchCatalogCampaign(42n)
    expect(entry?.campaign.id).toBe(42n)
    expect(entry?.campaign.hardCapMicroAlgos).toBeUndefined()
    expect(entry?.campaign.startsAtSeconds).toBeUndefined()
    expect(entry?.metadata).toBeNull()
    expect(fetchMock.mock.calls[0]?.[0]).toBe('http://backend/campaigns/42')
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ credentials: 'include' })
    expect(fetchMock.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal)
  })

  it('returns undefined for a 404, malformed body, or network failure', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce({ status: 404, json: () => Promise.resolve({ error: 'campaign not found' }) })
        .mockResolvedValueOnce(okJson(null))
        .mockRejectedValueOnce(new Error('offline')),
    )

    await expect(fetchCatalogCampaign(42n)).resolves.toBeUndefined()
    await expect(fetchCatalogCampaign(42n)).resolves.toBeUndefined()
    await expect(fetchCatalogCampaign(42n)).resolves.toBeUndefined()
  })

  it.each([
    ['invalid app id', { app_id: '0' }],
    ['non-string app id', { app_id: 42 }],
    ['overflowing goal', { goal: '18446744073709551616' }],
    ['malformed raised', { raised: 'x' }],
    ['malformed deadline', { deadline: 'x' }],
    ['malformed hard cap', { hard_cap: 'x' }],
    ['malformed starts at', { starts_at: 'x' }],
    ['unknown status', { status: 'bogus' }],
    ['unknown outcome', { outcome: 'bogus' }],
    ['non-string description', { description: 5 }],
    ['non-string category', { category: 5 }],
    ['non-string image', { image: 5 }],
    ['non-string creator', { creator: 5 }],
    ['non-string title', { title: 5 }],
    ['non-string metadata uri', { metadata_uri: 5 }],
    ['non-numeric backer count', { backer_count: '2' }],
    ['fractional backer count', { backer_count: 1.5 }],
    ['negative backer count', { backer_count: -1 }],
    ['non-string created at', { created_at: 5 }],
    ['non-string updated at', { updated_at: 5 }],
  ])('returns undefined for %s', async (_label, overrides) => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal('fetch', mockFetch().mockResolvedValue(okJson(catalogJson(overrides))))

    await expect(fetchCatalogCampaign(42n)).resolves.toBeUndefined()
  })
})

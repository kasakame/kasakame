import type { CampaignHeader } from '@kasakame/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hideCampaign } from '../moderation/store.ts'
import { CID_V0, CID_V1, testApp, testPool } from '../test-fixtures.ts'
import { createCatalogSyncer } from './sync.ts'
import type { CatalogChain } from './watcher/chain.ts'
import type { MetadataFetchResult } from './watcher/metadata.ts'
import type { WatcherLogger } from './watcher/types.ts'

const statusOf: CatalogChain['statusOf'] = (header, nowSeconds) => {
  if (header.deleted) return 'failed'
  if (header.status === 'claimed') return 'successful'
  if (header.status === 'failed') return 'failed'
  if (header.deadlineSeconds <= nowSeconds) {
    return header.raisedMicroAlgos >= header.goalMicroAlgos ? 'successful' : 'failed'
  }
  return 'open'
}

function fakeChain(overrides: Partial<CatalogChain> = {}): CatalogChain {
  return {
    listCampaignIds: () => Promise.resolve([]),
    fetchHeader: () => Promise.resolve(null),
    fetchPledges: () => Promise.resolve([]),
    fetchSpends: () => Promise.resolve([]),
    statusOf,
    getIndexerRound: () => Promise.resolve(10n),
    getBlockTimestamp: () => Promise.resolve(1_000n),
    fetchAppTransactions: () => Promise.resolve([]),
    hasAbortCall: () => Promise.resolve(false),
    getDeleteTimestamp: () => Promise.resolve(null),
    fetchVaultBalance: () => Promise.resolve(null),
    isRegistered: () => Promise.resolve(true),
    isDeploymentCampaign: () => Promise.resolve(true),
    ...overrides,
  }
}

function campaignHeader(overrides: Partial<CampaignHeader> = {}): CampaignHeader {
  return {
    id: 42n,
    creator: 'CREATOR_A',
    title: 'Kyogre',
    metadataUri: `ipfs://${CID_V0}`,
    goalMicroAlgos: 1_000_000n,
    deadlineSeconds: 2_000n,
    raisedMicroAlgos: 0n,
    status: 'open',
    deleted: false,
    ...overrides,
  }
}

function jsonResponse(value: unknown): Response {
  return new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } })
}

function metadataResult(): MetadataFetchResult {
  return {
    status: 'ok',
    metadata: { description: 'A story', category: 'Games', image: `ipfs://${CID_V1}` },
  }
}

function createLogger(): WatcherLogger {
  return {
    debug: vi.fn<(details: Record<string, unknown>, message: string) => void>(),
    info: vi.fn<(details: Record<string, unknown>, message: string) => void>(),
    warn: vi.fn<(details: Record<string, unknown>, message: string) => void>(),
    error: vi.fn<(details: Record<string, unknown>, message: string) => void>(),
  }
}

function gate<T>(): { promise: Promise<T>; release: (value: T) => void } {
  let release: (value: T) => void = () => undefined
  const promise = new Promise<T>((resolve) => {
    release = resolve
  })
  return { promise, release }
}

interface SeedCampaign {
  appId: string
  creator?: string
  title?: string
  metadataUri?: string
  status?: 'live' | 'ended' | 'deleted'
  outcome?: 'funded' | 'failed' | 'aborted' | 'claimed' | null
  raised?: string
}

async function seedCampaign(overrides: SeedCampaign): Promise<void> {
  const {
    appId,
    creator = 'CREATOR_A',
    title = 'Old title',
    metadataUri = `ipfs://${CID_V0}`,
    status = 'live',
    outcome = null,
    raised = '0',
  } = overrides
  await testPool().query(
    `INSERT INTO campaign_catalog
       (app_id, creator, title, metadata_uri, goal, hard_cap, starts_at, deadline, status, outcome, raised, backer_count, created_at, updated_at)
     VALUES ($1, $2, $3, $4, 1000000, NULL, NULL, 2000, $5, $6, $7, 0, now(), now())`,
    [appId, creator, title, metadataUri, status, outcome, raised],
  )
}

async function cidRows(appId: string): Promise<{ cid: string; kind: string }[]> {
  const { rows } = await testPool().query<{ cid: string; kind: string }>(
    'SELECT cid, kind FROM catalog_campaign_cids WHERE app_id = $1 ORDER BY kind',
    [appId],
  )
  return rows
}

async function resetCatalogState(): Promise<void> {
  await testPool().query('DELETE FROM catalog_campaign_cids')
  await testPool().query('DELETE FROM catalog_events')
  await testPool().query('DELETE FROM catalog_watcher_checkpoints')
  await testPool().query('DELETE FROM campaign_catalog')
  await testPool().query('DELETE FROM hidden_campaigns')
}

describe('on-demand catalog sync', () => {
  beforeEach(async () => {
    await resetCatalogState()
  })

  afterEach(async () => {
    vi.unstubAllGlobals()
    await resetCatalogState()
  })

  it('syncs a registered deployment campaign and replaces cached CIDs', async () => {
    let currentHeader = campaignHeader()
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(jsonResponse({ description: 'A story', category: 'Games', image: `ipfs://${CID_V1}` }))
    vi.stubGlobal('fetch', fetchMock)
    const chain = fakeChain({
      fetchHeader: () => Promise.resolve(currentHeader),
      fetchPledges: () => Promise.resolve([{ backer: 'A' }, { backer: 'B' }]),
    })
    const app = testApp({}, undefined, chain)

    const created = await app.inject({ method: 'POST', url: '/campaigns/42/sync' })
    expect(created.statusCode).toBe(200)
    expect(created.json()).toMatchObject({
      app_id: '42',
      creator: 'CREATOR_A',
      title: 'Kyogre',
      metadata_uri: `ipfs://${CID_V0}`,
      description: 'A story',
      category: 'Games',
      image: `ipfs://${CID_V1}`,
      goal: '1000000',
      hard_cap: null,
      starts_at: null,
      deadline: '2000',
      status: 'live',
      outcome: null,
      raised: '0',
      backer_count: 2,
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0]?.[0]).toBe(`https://gateway.example/ipfs/${CID_V0}`)
    expect(await cidRows('42')).toStrictEqual([
      { cid: CID_V1, kind: 'image' },
      { cid: CID_V0, kind: 'metadata' },
    ])

    currentHeader = campaignHeader({
      title: 'Kyogre Updated',
      metadataUri: `ipfs://${CID_V1}`,
      raisedMicroAlgos: 500n,
      n: 2n,
    })
    fetchMock.mockResolvedValueOnce(jsonResponse({ description: 'Updated', category: 'Books', image: null }))
    const updated = await app.inject({ method: 'POST', url: '/campaigns/42/sync' })
    expect(updated.statusCode).toBe(200)
    expect(updated.json()).toMatchObject({
      app_id: '42',
      title: 'Kyogre Updated',
      metadata_uri: `ipfs://${CID_V1}`,
      description: 'Updated',
      category: 'Books',
      image: null,
      raised: '500',
      backer_count: 2,
    })
    expect(await cidRows('42')).toStrictEqual([{ cid: CID_V1, kind: 'metadata' }])
  })

  it('does not update watcher freshness on on-demand sync', async () => {
    const old = new Date('2020-01-01T00:00:00.000Z')
    await testPool().query(
      `INSERT INTO catalog_watcher_checkpoints (name, last_round, snapshot_timestamp, last_synced_at)
       VALUES ('catalog', 10, 1000, $1)`,
      [old.toISOString()],
    )
    const chain = fakeChain({
      fetchHeader: () => Promise.resolve(campaignHeader({ metadataUri: 'https://example.invalid/meta' })),
    })
    const app = testApp({}, undefined, chain)

    const response = await app.inject({ method: 'POST', url: '/campaigns/42/sync' })
    expect(response.statusCode).toBe(200)
    const { rows } = await testPool().query<{ last_synced_at: Date }>(
      "SELECT last_synced_at FROM catalog_watcher_checkpoints WHERE name = 'catalog'",
    )
    expect(rows[0]?.last_synced_at.toISOString()).toBe(old.toISOString())
  })

  it('returns 404 without writing for unknown, unregistered, non-deployment, or invalid apps', async () => {
    const validHeader = campaignHeader()
    const cases: CatalogChain[] = [
      fakeChain({ fetchHeader: () => Promise.resolve(null) }),
      fakeChain({ fetchHeader: () => Promise.resolve(validHeader), isRegistered: () => Promise.resolve(false) }),
      fakeChain({
        fetchHeader: () => Promise.resolve(validHeader),
        isRegistered: () => Promise.resolve(true),
        isDeploymentCampaign: () => Promise.resolve(false),
      }),
      fakeChain({
        fetchHeader: () => Promise.resolve(validHeader),
        isDeploymentCampaign: () => Promise.resolve(undefined),
      }),
      fakeChain({ fetchHeader: () => Promise.resolve(campaignHeader({ title: '', goalMicroAlgos: 0n, deadlineSeconds: 0n })) }),
      fakeChain({
        fetchHeader: () => Promise.resolve(campaignHeader({ deleted: true, status: 'failed' })),
        isRegistered: () => Promise.resolve(false),
        isDeploymentCampaign: () => Promise.resolve(false),
      }),
    ]

    for (const chain of cases) {
      const response = await testApp({}, undefined, chain).inject({ method: 'POST', url: '/campaigns/42/sync' })
      expect(response.statusCode).toBe(404)
      expect(response.json()).toStrictEqual({ error: 'campaign not found' })
    }
    expect((await testPool().query('SELECT 1 FROM campaign_catalog')).rowCount).toBe(0)
    expect((await testPool().query('SELECT 1 FROM catalog_campaign_cids')).rowCount).toBe(0)

    const maxAppId = await testApp({}, undefined, fakeChain()).inject({
      method: 'POST',
      url: '/campaigns/18446744073709551615/sync',
    })
    expect(maxAppId.statusCode).toBe(404)

    for (const appId of ['0', 'abc', '001', '18446744073709551616']) {
      const invalid = await testApp().inject({ method: 'POST', url: `/campaigns/${appId}/sync` })
      expect(invalid.statusCode).toBe(400)
    }
  })

  it('refreshes an existing deleted campaign without registration or deployment checks', async () => {
    await seedCampaign({
      appId: '42',
      title: 'Old title',
      metadataUri: 'https://example.invalid/meta',
      status: 'live',
    })
    const isRegistered = vi.fn<CatalogChain['isRegistered']>(() => Promise.resolve(false))
    const isDeploymentCampaign = vi.fn<CatalogChain['isDeploymentCampaign']>(() => Promise.resolve(false))
    const chain = fakeChain({
      fetchHeader: () =>
        Promise.resolve(
          campaignHeader({
            id: 42n,
            title: 'Deleted campaign',
            metadataUri: 'https://example.invalid/meta',
            status: 'failed',
            deleted: true,
            raisedMicroAlgos: 500n,
          }),
        ),
      isRegistered,
      isDeploymentCampaign,
      fetchVaultBalance: () => Promise.resolve(500n),
    })
    const app = testApp({}, undefined, chain)

    const response = await app.inject({ method: 'POST', url: '/campaigns/42/sync' })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toMatchObject({
      app_id: '42',
      title: 'Deleted campaign',
      status: 'deleted',
      outcome: 'failed',
      raised: '500',
    })
    expect(isRegistered).not.toHaveBeenCalled()
    expect(isDeploymentCampaign).not.toHaveBeenCalled()
  })

  it('hides refreshed moderation-hidden live campaigns while keeping refundable deleted campaigns visible', async () => {
    await hideCampaign('42', testPool())
    await seedCampaign({
      appId: '43',
      creator: 'CREATOR_B',
      title: 'Old deleted',
      metadataUri: 'https://example.invalid/meta',
      status: 'ended',
      outcome: 'failed',
      raised: '500',
    })
    await hideCampaign('43', testPool())
    const headers = new Map<bigint, CampaignHeader>([
      [42n, campaignHeader({ id: 42n, metadataUri: 'https://example.invalid/meta' })],
      [
        43n,
        campaignHeader({
          id: 43n,
          creator: 'CREATOR_B',
          title: 'Deleted campaign',
          metadataUri: 'https://example.invalid/meta',
          status: 'failed',
          deleted: true,
          raisedMicroAlgos: 500n,
        }),
      ],
    ])
    const chain = fakeChain({
      fetchHeader: (appId) => Promise.resolve(headers.get(appId) ?? null),
      fetchVaultBalance: (appId) => Promise.resolve(appId === 43n ? 500n : null),
    })
    const app = testApp({}, undefined, chain)

    const hidden = await app.inject({ method: 'POST', url: '/campaigns/42/sync' })
    expect(hidden.statusCode).toBe(404)
    expect(hidden.json()).toStrictEqual({ error: 'campaign not found' })
    const { rows: hiddenRows } = await testPool().query<{ title: string; status: string }>(
      'SELECT title, status FROM campaign_catalog WHERE app_id = $1',
      ['42'],
    )
    expect(hiddenRows).toStrictEqual([{ title: 'Kyogre', status: 'live' }])

    const visibleDeleted = await app.inject({ method: 'POST', url: '/campaigns/43/sync' })
    expect(visibleDeleted.statusCode).toBe(200)
    expect(visibleDeleted.json()).toMatchObject({
      app_id: '43',
      title: 'Deleted campaign',
      status: 'deleted',
      outcome: 'failed',
      raised: '500',
    })
  })

  it('refreshes a previously failed campaign to aborted when abort history exists', async () => {
    await seedCampaign({
      appId: '42',
      title: 'Cap-saturated',
      metadataUri: 'https://example.invalid/meta',
      status: 'ended',
      outcome: 'failed',
      raised: '500',
    })
    await testPool().query(
      `INSERT INTO catalog_events (event_key, app_id, event_type, payload) VALUES ('42:failed', '42', 'failed', '{}'::jsonb)`,
    )
    const chain = fakeChain({
      fetchHeader: () =>
        Promise.resolve(
          campaignHeader({
            id: 42n,
            title: 'Cap-saturated',
            metadataUri: 'https://example.invalid/meta',
            status: 'failed',
            raisedMicroAlgos: 500n,
          }),
        ),
      hasAbortCall: () => Promise.resolve(true),
      fetchVaultBalance: () => Promise.resolve(500n),
    })
    const app = testApp({}, undefined, chain)

    const response = await app.inject({ method: 'POST', url: '/campaigns/42/sync' })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toMatchObject({ app_id: '42', status: 'ended', outcome: 'aborted', raised: '500' })
    const { rows } = await testPool().query<{ event_type: string }>('SELECT event_type FROM catalog_events WHERE app_id = $1 ORDER BY id', [
      '42',
    ])
    expect(rows.map((row) => row.event_type)).toStrictEqual(['aborted'])
  })

  it('coalesces concurrent syncs per appId and allows a fresh sync after completion', async () => {
    const headerGate = gate<CampaignHeader>()
    let headerCalls = 0
    const currentHeader = campaignHeader({ metadataUri: 'https://example.invalid/meta' })
    const chain = fakeChain({
      fetchHeader: () => {
        headerCalls += 1
        return headerCalls === 1 ? headerGate.promise : Promise.resolve(currentHeader)
      },
    })
    const sync = createCatalogSyncer({
      pool: testPool(),
      chain,
      metadata: () => Promise.resolve(metadataResult()),
      log: createLogger(),
    })

    const first = sync.sync(42n)
    const second = sync.sync(42n)
    expect(second).toBe(first)
    headerGate.release(currentHeader)
    const [firstResult, secondResult] = await Promise.all([first, second])
    expect(firstResult).toMatchObject({ app_id: '42', title: 'Kyogre' })
    expect(secondResult).toBe(firstResult)
    expect(headerCalls).toBe(1)

    const third = await sync.sync(42n)
    expect(third).toMatchObject({ app_id: '42' })
    expect(headerCalls).toBe(2)
  })

  it('returns 503 when chain reading is unconfigured and rate-limits sync independently', async () => {
    const app = testApp()

    const unavailable = await app.inject({ method: 'POST', url: '/campaigns/42/sync' })
    expect(unavailable.statusCode).toBe(503)
    expect(unavailable.json()).toStrictEqual({ error: 'catalog sync is not configured' })

    for (let index = 0; index < 9; index += 1) {
      expect((await app.inject({ method: 'POST', url: '/campaigns/42/sync' })).statusCode).toBe(503)
    }
    const limited = await app.inject({ method: 'POST', url: '/campaigns/42/sync' })
    expect(limited.statusCode).toBe(429)
    expect(limited.headers['retry-after']).toMatch(/^\d+$/u)
    expect(limited.headers['x-ratelimit-limit']).toBe('10')

    const browse = await app.inject({ method: 'GET', url: '/campaigns' })
    expect(browse.statusCode).toBe(200)
  })
})

import { afterEach, describe, expect, it } from 'vitest'
import { hideCampaign } from '../moderation/store.ts'
import { MAX_METADATA_CATEGORY, MAX_METADATA_DESCRIPTION } from '../schemas.ts'
import { CID_V0, CID_V1, testApp, testPool } from '../test-fixtures.ts'
import { blockAddress } from '../uploads/abuse.ts'

const CREATOR_A = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAY5HFKQ'
const CREATOR_B = 'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB'

interface SeedCampaign {
  appId?: string
  creator?: string
  title?: string
  metadataUri?: string
  description?: string | null
  category?: string | null
  image?: string | null
  goal?: string
  hardCap?: string | null
  startsAt?: string | null
  deadline?: string
  status?: 'live' | 'ended' | 'deleted'
  outcome?: 'funded' | 'failed' | 'aborted' | 'claimed' | null
  raised?: string
  backerCount?: number
  createdAt?: string
  updatedAt?: string
}

async function seedCampaign(overrides: SeedCampaign = {}): Promise<void> {
  const {
    appId = '1',
    creator = CREATOR_A,
    title = 'Kyogre',
    metadataUri = `ipfs://${CID_V0}`,
    description = 'A story',
    category = 'Games',
    image = `ipfs://${CID_V0}`,
    goal = '1000000',
    hardCap = null,
    startsAt = null,
    deadline = '2000000000',
    status = 'live',
    outcome = null,
    raised = '0',
    backerCount = 0,
    createdAt = '2026-01-01T00:00:00.000Z',
    updatedAt = '2026-01-02T00:00:00.000Z',
  } = overrides
  await testPool().query(
    `INSERT INTO campaign_catalog
       (app_id, creator, title, metadata_uri, description, category, image, goal, hard_cap, starts_at, deadline, status, outcome, raised, backer_count, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
    [
      appId,
      creator,
      title,
      metadataUri,
      description,
      category,
      image,
      goal,
      hardCap,
      startsAt,
      deadline,
      status,
      outcome,
      raised,
      backerCount,
      createdAt,
      updatedAt,
    ],
  )
}

function campaignIds(body: { campaigns: { app_id: string }[] }): string[] {
  return body.campaigns.map((campaign) => campaign.app_id)
}

async function setLastSyncedAt(value: string | null): Promise<void> {
  await testPool().query('DELETE FROM catalog_watcher_checkpoints')
  if (value === null) return
  await testPool().query(
    `INSERT INTO catalog_watcher_checkpoints (name, last_round, snapshot_timestamp, last_synced_at)
     VALUES ('catalog', 10, 1000, $1)`,
    [value],
  )
}

describe('campaign catalog', () => {
  afterEach(async () => {
    await testPool().query('DELETE FROM campaign_catalog')
    await testPool().query('DELETE FROM catalog_watcher_checkpoints')
    await testPool().query('DELETE FROM blocked_addresses')
    await testPool().query('DELETE FROM hidden_campaigns')
  })

  it('lists catalog campaigns with paging and newest order', async () => {
    const app = testApp()
    await seedCampaign({ appId: '1', title: 'Oldest', createdAt: '2026-01-01T00:00:00.000Z', goal: '1000000', raised: '250000' })
    await seedCampaign({ appId: '2', title: 'Newest', createdAt: '2026-01-03T00:00:00.000Z' })
    await seedCampaign({ appId: '3', title: 'Middle', createdAt: '2026-01-02T00:00:00.000Z' })

    const first = await app.inject({ method: 'GET', url: '/campaigns?limit=2' })
    const second = await app.inject({ method: 'GET', url: '/campaigns?limit=2&offset=2' })

    expect(first.statusCode).toBe(200)
    expect(first.json()).toMatchObject({
      campaigns: [
        {
          app_id: '2',
          creator: CREATOR_A,
          title: 'Newest',
          metadata_uri: `ipfs://${CID_V0}`,
          description: 'A story',
          category: 'Games',
          image: `ipfs://${CID_V0}`,
          goal: '1000000',
          hard_cap: null,
          starts_at: null,
          deadline: '2000000000',
          status: 'live',
          outcome: null,
          raised: '0',
          backer_count: 0,
          created_at: '2026-01-03T00:00:00.000Z',
          updated_at: '2026-01-02T00:00:00.000Z',
        },
        { app_id: '3', title: 'Middle' },
      ],
      next_offset: 2,
    })
    expect(second.statusCode).toBe(200)
    expect(second.json()).toMatchObject({
      campaigns: [{ app_id: '1', title: 'Oldest', goal: '1000000', raised: '250000' }],
      next_offset: null,
    })
  })

  it('reports persisted catalog sync freshness and staleness', async () => {
    const app = testApp({ catalogStalenessThresholdMs: 60_000 })
    await seedCampaign({ appId: '1' })

    await setLastSyncedAt(null)
    const missing = await app.inject({ method: 'GET', url: '/campaigns' })
    expect(missing.statusCode).toBe(200)
    expect(missing.json()).toMatchObject({ campaigns: [{ app_id: '1' }], synced_at: null, stale: true })

    const freshAt = new Date().toISOString()
    await setLastSyncedAt(freshAt)
    const fresh = await app.inject({ method: 'GET', url: '/campaigns' })
    expect(fresh.statusCode).toBe(200)
    expect(fresh.json()).toMatchObject({ synced_at: freshAt, stale: false })

    const oldAt = new Date(Date.now() - 120_000).toISOString()
    await setLastSyncedAt(oldAt)
    const stale = await app.inject({ method: 'GET', url: '/campaigns' })
    expect(stale.statusCode).toBe(200)
    expect(stale.json()).toMatchObject({ synced_at: oldAt, stale: true })
  })

  it('filters by status, category, and search text', async () => {
    const app = testApp()
    await seedCampaign({ appId: '1', title: 'Alpha Dragon', description: 'fire story', category: 'Games', status: 'live' })
    await seedCampaign({ appId: '2', title: 'Beta', description: 'water story', category: 'Books', status: 'ended', outcome: 'funded' })
    await seedCampaign({ appId: '3', title: 'Gamma', description: 'wind story', category: 'Games', status: 'ended', outcome: 'claimed' })
    await seedCampaign({ appId: '4', title: 'Delta', description: 'earth story', category: 'Games', status: 'ended', outcome: 'failed' })
    await seedCampaign({ appId: '5', title: 'Epsilon', description: 'air story', category: 'Books', status: 'ended', outcome: 'aborted' })
    await seedCampaign({ appId: '6', title: 'Zeta', description: 'void story', category: 'Games', status: 'deleted', outcome: 'failed' })
    await seedCampaign({ appId: '7', title: 'Eta', description: 'void story', category: 'Books', status: 'deleted' })
    await seedCampaign({ appId: '8', title: 'Theta', description: 'void story', category: 'Books', status: 'deleted', outcome: 'claimed' })

    const cases: [string, string[]][] = [
      ['status=live', ['1']],
      ['status=ended', ['2', '3', '4', '5']],
      ['status=deleted', ['6', '7', '8']],
      ['status=funded', ['2', '3']],
      ['status=failed', ['4', '5']],
      ['category=games', ['1', '3', '4', '6']],
      ['category=BOOKS', ['2', '5', '7', '8']],
      ['category=Music', []],
      ['search=DRAGON', ['1']],
      ['search=water', ['2']],
      ['search=books', ['2', '5', '7', '8']],
      ['search=%25', []],
      ['search=missing', []],
    ]

    for (const [query, expected] of cases) {
      const response = await app.inject({ method: 'GET', url: `/campaigns?${query}` })
      expect(response.statusCode).toBe(200)
      expect(campaignIds(response.json()).sort()).toStrictEqual(expected.sort())
    }
  })

  it('sorts by ending soon with live campaigns first and most funded', async () => {
    const app = testApp()
    await seedCampaign({ appId: '10', deadline: '300', raised: '100' })
    await seedCampaign({ appId: '2', deadline: '100', raised: '500' })
    await seedCampaign({ appId: '3', deadline: '200', raised: '200' })
    await seedCampaign({ appId: '4', deadline: '50', raised: '0', status: 'ended', outcome: 'failed' })
    await seedCampaign({ appId: '5', deadline: '10', raised: '150', status: 'deleted', outcome: 'failed' })

    const endingSoon = await app.inject({ method: 'GET', url: '/campaigns?sort=ending-soon' })
    const mostFunded = await app.inject({ method: 'GET', url: '/campaigns?sort=most-funded' })

    expect(endingSoon.statusCode).toBe(200)
    expect(campaignIds(endingSoon.json())).toStrictEqual(['2', '3', '10', '5', '4'])
    expect(mostFunded.statusCode).toBe(200)
    expect(campaignIds(mostFunded.json())).toStrictEqual(['2', '3', '5', '10', '4'])
  })

  it('hides moderated non-deleted campaigns while keeping only refundable deleted campaigns reachable', async () => {
    const app = testApp()
    await seedCampaign({ appId: '1', creator: CREATOR_A, status: 'live' })
    await seedCampaign({ appId: '2', creator: CREATOR_B, status: 'live' })
    await seedCampaign({ appId: '3', creator: CREATOR_A, status: 'live' })
    await seedCampaign({ appId: '4', creator: CREATOR_A, status: 'ended', outcome: 'funded' })
    await seedCampaign({ appId: '5', creator: CREATOR_B, status: 'ended', outcome: 'failed' })
    await seedCampaign({ appId: '6', creator: CREATOR_B, status: 'deleted', outcome: 'failed', raised: '500' })
    await seedCampaign({ appId: '7', creator: CREATOR_A, status: 'deleted', outcome: 'failed', raised: '500' })
    await seedCampaign({ appId: '8', creator: CREATOR_A, status: 'deleted' })
    await seedCampaign({ appId: '9', creator: CREATOR_B, status: 'deleted', outcome: 'claimed', raised: '500' })
    await seedCampaign({ appId: '10', creator: CREATOR_A, status: 'deleted' })
    await seedCampaign({ appId: '11', creator: CREATOR_A, status: 'deleted', outcome: 'aborted', raised: '100' })
    await seedCampaign({ appId: '12', creator: CREATOR_B, status: 'deleted', outcome: 'failed', raised: '0' })
    await seedCampaign({ appId: '13', creator: CREATOR_A, status: 'ended', outcome: 'claimed' })
    await blockAddress(CREATOR_B, 'spam campaign', testPool())
    await hideCampaign('3', testPool())
    await hideCampaign('7', testPool())
    await hideCampaign('10', testPool())
    await hideCampaign('13', testPool())

    const listed = await app.inject({ method: 'GET', url: '/campaigns' })
    const deleted = await app.inject({ method: 'GET', url: '/campaigns?status=deleted' })
    const blockedDetail = await app.inject({ method: 'GET', url: '/campaigns/2' })
    const hiddenDetail = await app.inject({ method: 'GET', url: '/campaigns/3' })
    const endedBlockedDetail = await app.inject({ method: 'GET', url: '/campaigns/5' })
    const endedHiddenDetail = await app.inject({ method: 'GET', url: '/campaigns/13' })
    const deletedBlockedDetail = await app.inject({ method: 'GET', url: '/campaigns/6' })
    const deletedHiddenDetail = await app.inject({ method: 'GET', url: '/campaigns/7' })
    const visibleDetail = await app.inject({ method: 'GET', url: '/campaigns/4' })
    const claimedDeletedDetail = await app.inject({ method: 'GET', url: '/campaigns/9' })
    const zeroRaisedDeletedDetail = await app.inject({ method: 'GET', url: '/campaigns/10' })
    const abortedDeletedDetail = await app.inject({ method: 'GET', url: '/campaigns/11' })
    const unfundedDeletedDetail = await app.inject({ method: 'GET', url: '/campaigns/12' })
    const missingDetail = await app.inject({ method: 'GET', url: '/campaigns/999' })

    expect(listed.statusCode).toBe(200)
    expect(campaignIds(listed.json()).sort()).toStrictEqual(['1', '11', '4', '6', '7', '8'])
    expect(deleted.statusCode).toBe(200)
    expect(campaignIds(deleted.json()).sort()).toStrictEqual(['11', '6', '7', '8'])
    expect(blockedDetail.statusCode).toBe(404)
    expect(blockedDetail.json()).toStrictEqual({ error: 'campaign not found' })
    expect(hiddenDetail.statusCode).toBe(404)
    expect(endedBlockedDetail.statusCode).toBe(404)
    expect(endedHiddenDetail.statusCode).toBe(404)
    expect(deletedBlockedDetail.statusCode).toBe(200)
    expect(deletedBlockedDetail.json()).toMatchObject({ app_id: '6', status: 'deleted', outcome: 'failed', raised: '500' })
    expect(deletedHiddenDetail.statusCode).toBe(200)
    expect(visibleDetail.statusCode).toBe(200)
    expect(visibleDetail.json()).toMatchObject({ app_id: '4', status: 'ended', outcome: 'funded' })
    expect(claimedDeletedDetail.statusCode).toBe(404)
    expect(zeroRaisedDeletedDetail.statusCode).toBe(404)
    expect(abortedDeletedDetail.statusCode).toBe(200)
    expect(unfundedDeletedDetail.statusCode).toBe(404)
    expect(missingDetail.statusCode).toBe(404)
  })

  it('enforces cached metadata bounds at the database boundary', async () => {
    await seedCampaign({
      appId: '1',
      description: 'x'.repeat(MAX_METADATA_DESCRIPTION),
      category: 'x'.repeat(MAX_METADATA_CATEGORY),
      image: `ipfs://${CID_V0}`,
    })
    await seedCampaign({ appId: '2', image: `ipfs://${CID_V1}` })
    await expect(seedCampaign({ appId: '3', description: 'x'.repeat(MAX_METADATA_DESCRIPTION + 1) })).rejects.toThrow()
    await expect(seedCampaign({ appId: '4', category: 'x'.repeat(MAX_METADATA_CATEGORY + 1) })).rejects.toThrow()
    await expect(seedCampaign({ appId: '5', image: 'ipfs://QmCover' })).rejects.toThrow()

    const { rows } = await testPool().query<{ app_id: string }>('SELECT app_id FROM campaign_catalog ORDER BY app_id')
    expect(rows.map((row) => row.app_id)).toStrictEqual(['1', '2'])
  })

  it('validates paging, filters, and campaign app IDs', async () => {
    const app = testApp()
    const invalidQueries = [
      'limit=0',
      'limit=51',
      'limit=abc',
      'limit=99999999999999999999',
      'offset=-1',
      'offset=abc',
      'offset=99999999999999999999',
      'status=bogus',
      'category=',
      'category=%20',
      `category=${'x'.repeat(65)}`,
      'search=',
      'search=%20',
      `search=${'x'.repeat(101)}`,
      'sort=bogus',
    ]

    for (const query of invalidQueries) {
      const response = await app.inject({ method: 'GET', url: `/campaigns?${query}` })
      expect(response.statusCode).toBe(400)
    }

    const invalidDetails = ['0', 'abc', '001', '18446744073709551616']
    for (const appId of invalidDetails) {
      const response = await app.inject({ method: 'GET', url: `/campaigns/${appId}` })
      expect(response.statusCode).toBe(400)
    }
    const maxAppId = await app.inject({ method: 'GET', url: '/campaigns/18446744073709551615' })
    expect(maxAppId.statusCode).toBe(404)
  })
})

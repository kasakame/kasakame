import { algorandFixture } from '@algorandfoundation/algokit-utils/testing'
import { MICRO_ALGOS_PER_ALGO } from '@kasakame/constants'
import type { BackerLeaf } from '@kasakame/sdk'
import { abortCampaign, cancelPledge, claim, deleteCampaign, pledge, refund } from '@kasakame/sdk'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { CatalogWatcherDeps } from '../src/catalog/watcher/types.ts'
import { testPool } from './utils/db.ts'
import { useIntegrationLifecycle } from './utils/harness.ts'
import type { LocalnetStack } from './utils/localnet.ts'
import {
  advancePastDeadline,
  createTestCampaign,
  createWatcherDeps,
  deployLocalnetStack,
  leavesOf,
  session,
  syncWatcher,
} from './utils/localnet.ts'

interface CatalogRow {
  app_id: string
  creator: string
  title: string
  metadata_uri: string
  description: string | null
  category: string | null
  image: string | null
  metadata_cached: boolean
  goal: string
  hard_cap: string | null
  starts_at: string | null
  deadline: string
  status: string
  outcome: string | null
  raised: string
  backer_count: number
}

useIntegrationLifecycle()

function leafAt(leaves: BackerLeaf[], position: number): BackerLeaf {
  const leaf = leaves.find((candidate) => candidate.position === position)
  if (leaf === undefined) throw new Error(`leaf ${position.toString()} missing`)
  return leaf
}

async function catalogRow(appId: bigint): Promise<CatalogRow> {
  const { rows } = await testPool().query<CatalogRow>(
    `SELECT app_id, creator, title, metadata_uri, description, category, image,
       metadata_fetched_at IS NOT NULL AS metadata_cached,
       goal::text AS goal, hard_cap::text AS hard_cap, starts_at::text AS starts_at, deadline::text AS deadline,
       status, outcome, raised::text AS raised, backer_count
     FROM campaign_catalog WHERE app_id = $1`,
    [appId.toString()],
  )
  const [row] = rows
  if (row === undefined) throw new Error(`catalog row ${appId.toString()} missing`)
  return row
}

async function eventTypes(appId: bigint): Promise<string[]> {
  const { rows } = await testPool().query<{ event_type: string }>('SELECT event_type FROM catalog_events WHERE app_id = $1 ORDER BY id', [
    appId.toString(),
  ])
  return rows.map((row) => row.event_type)
}

async function checkpointRound(): Promise<bigint> {
  const { rows } = await testPool().query<{ last_round: string }>(
    "SELECT last_round::text AS last_round FROM catalog_watcher_checkpoints WHERE name = 'catalog'",
  )
  const [row] = rows
  if (row === undefined) throw new Error('catalog watcher checkpoint missing')
  return BigInt(row.last_round)
}

async function rewindCheckpoint(round: bigint): Promise<void> {
  await testPool().query("UPDATE catalog_watcher_checkpoints SET last_round = $1::bigint WHERE name = 'catalog'", [round.toString()])
}

describe('backend catalog watcher (localnet)', () => {
  const fixture = algorandFixture()
  let stack: LocalnetStack
  let deps: CatalogWatcherDeps
  let bootstrapRound: bigint

  beforeAll(async () => {
    stack = await deployLocalnetStack(fixture)
  })

  beforeEach(async () => {
    deps = createWatcherDeps(testPool(), stack)
    await syncWatcher(deps)
    bootstrapRound = await checkpointRound()
  })

  it('BE-001 indexes a successful campaign through funding, claim, deletion, and replay', async () => {
    const creator = await session(fixture)
    const backer = await session(fixture)
    const goal = MICRO_ALGOS_PER_ALGO
    const { appId } = await createTestCampaign(creator, 'BE-001 success', 'https://example.invalid/be-001.json', goal)
    await syncWatcher(deps)

    const created = await catalogRow(appId)
    expect(created).toMatchObject({
      creator: creator.address,
      title: 'BE-001 success',
      metadata_uri: 'https://example.invalid/be-001.json',
      description: null,
      category: null,
      image: null,
      metadata_cached: true,
      goal: goal.toString(),
      hard_cap: null,
      starts_at: null,
      status: 'live',
      outcome: null,
      raised: '0',
      backer_count: 0,
    })
    expect(await eventTypes(appId)).toStrictEqual(['created'])

    await pledge(appId, backer, goal)
    await syncWatcher(deps)
    expect(await catalogRow(appId)).toMatchObject({
      status: 'live',
      outcome: null,
      raised: goal.toString(),
      backer_count: 1,
    })
    expect(await eventTypes(appId)).toStrictEqual(['created', 'pledged'])

    await advancePastDeadline(fixture, BigInt(created.deadline))
    await syncWatcher(deps)
    expect(await catalogRow(appId)).toMatchObject({
      status: 'ended',
      outcome: 'funded',
      raised: goal.toString(),
      backer_count: 1,
    })
    expect(await eventTypes(appId)).toStrictEqual(['created', 'pledged', 'funded', 'claimable'])

    await claim(appId, creator)
    await syncWatcher(deps)
    const claimed = await catalogRow(appId)
    expect(claimed).toMatchObject({ status: 'ended', outcome: 'claimed', raised: goal.toString(), backer_count: 1 })
    expect(await eventTypes(appId)).toStrictEqual(['created', 'pledged', 'funded', 'claimable', 'claimed'])

    // Rewind the checkpoint so the confirmed blocks replay through the existing catalog row.
    await rewindCheckpoint(bootstrapRound)
    await syncWatcher(deps)
    expect(await catalogRow(appId)).toStrictEqual(claimed)
    expect(await eventTypes(appId)).toStrictEqual(['created', 'pledged', 'funded', 'claimable', 'claimed'])

    await deleteCampaign(appId, creator)
    await syncWatcher(deps)
    expect(await catalogRow(appId)).toMatchObject({ status: 'deleted', outcome: 'claimed', raised: goal.toString() })
    expect(await eventTypes(appId)).toStrictEqual(['created', 'pledged', 'funded', 'claimable', 'claimed', 'deleted'])
  })

  it('BE-002 indexes a failed campaign through deadline, refund, and deletion', async () => {
    const creator = await session(fixture)
    const backer = await session(fixture)
    const goal = 10n * MICRO_ALGOS_PER_ALGO
    const amount = 3n * MICRO_ALGOS_PER_ALGO
    const { appId } = await createTestCampaign(creator, 'BE-002 failure', 'https://example.invalid/be-002.json', goal)
    await syncWatcher(deps)

    await pledge(appId, backer, amount)
    await syncWatcher(deps)
    const live = await catalogRow(appId)
    expect(live).toMatchObject({ status: 'live', outcome: null, raised: amount.toString(), backer_count: 1 })

    await advancePastDeadline(fixture, BigInt(live.deadline))
    await syncWatcher(deps)
    expect(await catalogRow(appId)).toMatchObject({
      status: 'ended',
      outcome: 'failed',
      raised: amount.toString(),
      backer_count: 1,
    })
    expect(await eventTypes(appId)).toStrictEqual(['created', 'pledged', 'failed'])

    const leaf = leafAt(await leavesOf(appId, backer.address), 0)
    await refund(appId, backer, leaf)
    await syncWatcher(deps)
    expect(await catalogRow(appId)).toMatchObject({
      status: 'ended',
      outcome: 'failed',
      raised: '0',
      backer_count: 0,
    })
    expect(await eventTypes(appId)).toStrictEqual(['created', 'pledged', 'failed', 'refunded'])

    await deleteCampaign(appId, creator)
    await syncWatcher(deps)
    expect(await catalogRow(appId)).toMatchObject({
      status: 'deleted',
      outcome: 'failed',
      raised: '0',
      backer_count: 0,
    })
    expect(await eventTypes(appId)).toStrictEqual(['created', 'pledged', 'failed', 'refunded', 'deleted'])
  })

  it('BE-003 indexes cancellation, abort, vault refund, and deletion', async () => {
    const creator = await session(fixture)
    const backer = await session(fixture)
    const goal = 10n * MICRO_ALGOS_PER_ALGO
    const amount = 2n * MICRO_ALGOS_PER_ALGO
    const { appId } = await createTestCampaign(creator, 'BE-003 abort', 'https://example.invalid/be-003.json', goal)
    await syncWatcher(deps)

    await pledge(appId, backer, amount)
    await syncWatcher(deps)
    const firstLeaf = leafAt(await leavesOf(appId, backer.address), 0)
    await cancelPledge(appId, backer, firstLeaf)
    await syncWatcher(deps)
    expect(await catalogRow(appId)).toMatchObject({
      status: 'live',
      outcome: null,
      raised: '0',
      backer_count: 0,
    })
    expect(await eventTypes(appId)).toStrictEqual(['created', 'pledged', 'cancelled'])

    await pledge(appId, backer, amount)
    await syncWatcher(deps)
    expect(await catalogRow(appId)).toMatchObject({
      status: 'live',
      outcome: null,
      raised: amount.toString(),
      backer_count: 1,
    })
    expect(await eventTypes(appId)).toStrictEqual(['created', 'pledged', 'cancelled', 'pledged'])

    await abortCampaign(appId, creator)
    await syncWatcher(deps)
    expect(await catalogRow(appId)).toMatchObject({
      status: 'ended',
      outcome: 'aborted',
      raised: amount.toString(),
      backer_count: 1,
    })
    expect(await eventTypes(appId)).toStrictEqual(['created', 'pledged', 'cancelled', 'pledged', 'aborted'])

    const secondLeaf = leafAt(await leavesOf(appId, backer.address), 1)
    await refund(appId, backer, secondLeaf)
    await syncWatcher(deps)
    expect(await catalogRow(appId)).toMatchObject({
      status: 'ended',
      outcome: 'aborted',
      raised: '0',
      backer_count: 0,
    })
    expect(await eventTypes(appId)).toStrictEqual(['created', 'pledged', 'cancelled', 'pledged', 'aborted', 'refunded'])

    await deleteCampaign(appId, creator)
    await syncWatcher(deps)
    expect(await catalogRow(appId)).toMatchObject({
      status: 'deleted',
      outcome: 'aborted',
      raised: '0',
      backer_count: 0,
    })
    expect(await eventTypes(appId)).toStrictEqual(['created', 'pledged', 'cancelled', 'pledged', 'aborted', 'refunded', 'deleted'])
  })
})

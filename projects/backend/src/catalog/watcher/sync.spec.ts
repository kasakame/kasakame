import { MAX_TREE_SIZE } from '@kasakame/constants'
import type { CampaignHeader } from '@kasakame/sdk'
import {
  SELECTOR_ABORT,
  SELECTOR_CAMPAIGN_CLAIM,
  SELECTOR_CANCEL,
  SELECTOR_CREATE,
  SELECTOR_DELETE,
  SELECTOR_PLEDGE,
  SELECTOR_REFUND,
  SELECTOR_REGISTER,
  SELECTOR_VAULT_REFUND,
} from '@kasakame/sdk'
import { Writable } from 'node:stream'
import { setTimeout as delay } from 'node:timers/promises'
import type { Pool } from 'pg'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLogger as createPinoLogger } from '../../log-redaction.ts'
import { CID_V0, CID_V1, testPool } from '../../test-fixtures.ts'
import type { CatalogChain } from './chain.ts'
import type { WatcherRequestCounts } from './counts.ts'
import { createWatcherRequestCounts } from './counts.ts'
import type { IndexerTransaction } from './events.ts'
import type { WatcherStatus } from './loop.ts'
import { readWatcherStatus, runCatalogWatcherLoop, startCatalogWatcher, watcherRetryDelayMs } from './loop.ts'
import type { CachedMetadata, MetadataFetchResult } from './metadata.ts'
import { getCatalogCounts, saveCheckpoint, withWatcherLock } from './store.ts'
import { runCatalogWatcherStep } from './sync.ts'
import type { CatalogWatcherDeps, WatcherLogger, WatcherStepResult } from './types.ts'

const VAULT_APP_ID = 900n
const REGISTRY_APP_ID = 901n
const SELECTORS = {
  create: SELECTOR_CREATE,
  pledge: SELECTOR_PLEDGE,
  cancel: SELECTOR_CANCEL,
  refund: SELECTOR_REFUND,
  claim: SELECTOR_CAMPAIGN_CLAIM,
  abort: SELECTOR_ABORT,
  delete: SELECTOR_DELETE,
  register: SELECTOR_REGISTER,
  vaultRefund: SELECTOR_VAULT_REFUND,
} as const

interface FakeChainState {
  round: bigint
  timestamp: bigint
  campaignIds: bigint[]
  headers: Map<bigint, CampaignHeader>
  pledges: Map<bigint, { backer: string }[]>
  spends: Map<bigint, { position: number }[]>
  blocks: Map<bigint, { timestamp: bigint; transactions: readonly IndexerTransaction[] }>
  abortHistory: Set<bigint>
  deleteTimestamps: Map<bigint, bigint>
  notDeploymentCampaign: Set<bigint>
  unindexedDeployment: Set<bigint>
  headerFetches: bigint[]
  deploymentChecks: bigint[]
  vaultBalances: Map<bigint, bigint>
  queryCalls: { appId: bigint; minRound: bigint; maxRound: bigint }[]
  blockTimestampReads: bigint[]
}

function createState(overrides: Partial<FakeChainState> = {}): FakeChainState {
  return {
    round: 10n,
    timestamp: 1_000n,
    campaignIds: [],
    headers: new Map(),
    pledges: new Map(),
    spends: new Map(),
    blocks: new Map(),
    abortHistory: new Set(),
    deleteTimestamps: new Map(),
    notDeploymentCampaign: new Set(),
    unindexedDeployment: new Set(),
    headerFetches: [],
    deploymentChecks: [],
    vaultBalances: new Map(),
    queryCalls: [],
    blockTimestampReads: [],
    ...overrides,
  }
}

const statusOf: CatalogChain['statusOf'] = (header, nowSeconds) => {
  if (header.deleted) return 'failed'
  if (header.status === 'claimed') return 'successful'
  if (header.status === 'failed') return 'failed'
  if (header.deadlineSeconds <= nowSeconds) return header.raisedMicroAlgos >= header.goalMicroAlgos ? 'successful' : 'failed'
  if ((header.n ?? 0n) >= MAX_TREE_SIZE && header.raisedMicroAlgos < header.goalMicroAlgos) return 'failed'
  return 'open'
}

function count(counts: WatcherRequestCounts | undefined, key: keyof WatcherRequestCounts): void {
  if (counts !== undefined) counts[key] += 1
}

function createChain(state: FakeChainState): CatalogChain {
  return {
    listCampaignIds: () => Promise.resolve([...state.campaignIds]),
    fetchHeader: (appId, counts) => {
      count(counts, 'sdkHeaderReads')
      state.headerFetches.push(appId)
      return Promise.resolve(state.headers.get(appId) ?? null)
    },
    fetchPledges: (appId, counts) => {
      count(counts, 'sdkPledgeReads')
      return Promise.resolve(state.pledges.get(appId) ?? [])
    },
    fetchSpends: (appId, counts) => {
      count(counts, 'sdkSpendReads')
      return Promise.resolve(state.spends.get(appId) ?? [])
    },
    statusOf,
    getIndexerRound: (counts) => {
      count(counts, 'indexerHealthChecks')
      return Promise.resolve(state.round)
    },
    getBlockTimestamp: (round, counts) => {
      count(counts, 'indexerBlockTimestampReads')
      state.blockTimestampReads.push(round)
      return Promise.resolve((state.blocks.get(round) ?? { timestamp: state.timestamp }).timestamp)
    },
    fetchAppTransactions: (appId, minRound, maxRound, counts) => {
      count(counts, 'indexerTxSearchQueries')
      count(counts, 'indexerTxSearchPages')
      state.queryCalls.push({ appId, minRound, maxRound })
      const transactions = [...state.blocks.entries()]
        .filter(([round]) => round >= minRound && round <= maxRound)
        .sort(([left], [right]) => (left < right ? -1 : 1))
        .flatMap(([round, block]) =>
          block.transactions.flatMap((transaction, index) =>
            transaction.applicationTransaction?.applicationId === appId
              ? [
                  {
                    ...transaction,
                    confirmedRound: round,
                    roundTime: Number(block.timestamp),
                    intraRoundOffset: index,
                  },
                ]
              : [],
          ),
        )
      return Promise.resolve(transactions)
    },
    hasAbortCall: (appId, counts) => {
      count(counts, 'indexerAbortHistoryPages')
      return Promise.resolve(state.abortHistory.has(appId))
    },
    getDeleteTimestamp: (appId, counts) => {
      count(counts, 'indexerApplicationLookups')
      return Promise.resolve(state.deleteTimestamps.get(appId) ?? null)
    },
    fetchVaultBalance: (appId, counts) => {
      count(counts, 'sdkVaultBalanceReads')
      return Promise.resolve(state.vaultBalances.get(appId) ?? null)
    },
    isRegistered: () => Promise.resolve(true),
    isDeploymentCampaign: (appId, counts) => {
      count(counts, 'indexerApplicationLookups')
      state.deploymentChecks.push(appId)
      return Promise.resolve(state.unindexedDeployment.has(appId) ? undefined : !state.notDeploymentCampaign.has(appId))
    },
  }
}

function campaignHeader(overrides: Partial<CampaignHeader> = {}): CampaignHeader {
  return {
    id: 42n,
    creator: 'CREATOR',
    title: 'Kyogre',
    metadataUri: `ipfs://${CID_V0}`,
    goalMicroAlgos: 1_000n,
    deadlineSeconds: 2_000n,
    raisedMicroAlgos: 0n,
    status: 'open',
    deleted: false,
    ...overrides,
  }
}

function createLogger() {
  return {
    debug: vi.fn<(details: Record<string, unknown>, message: string) => void>(),
    info: vi.fn<(details: Record<string, unknown>, message: string) => void>(),
    warn: vi.fn<(details: Record<string, unknown>, message: string) => void>(),
    error: vi.fn<(details: Record<string, unknown>, message: string) => void>(),
  }
}

function stepResult(overrides: Partial<WatcherStepResult> = {}): WatcherStepResult {
  return {
    bootstrapped: false,
    rounds: 0,
    campaigns: 0,
    checkpointRound: '10',
    indexerRound: '10',
    lockSkipped: false,
    ...overrides,
  }
}

function watcherStatus(overrides: Partial<WatcherStatus> = {}): WatcherStatus {
  return {
    checkpointRound: '10',
    indexerRound: '10',
    lag: '0',
    live: 0,
    metadataPending: 0,
    ...overrides,
  }
}

function zeroCounts(overrides: Partial<WatcherRequestCounts> = {}): WatcherRequestCounts {
  return { ...createWatcherRequestCounts(), ...overrides }
}

function okMetadata(overrides: Partial<CachedMetadata> = {}): MetadataFetchResult {
  return {
    status: 'ok',
    metadata: { description: 'A story', category: 'Games', image: `ipfs://${CID_V1}`, ...overrides },
  }
}

function watcherDeps(
  state: FakeChainState,
  metadata: (uri: string, signal?: AbortSignal) => Promise<MetadataFetchResult>,
  log: WatcherLogger = createLogger(),
): CatalogWatcherDeps {
  return {
    pool: testPool(),
    chain: createChain(state),
    registryAppId: REGISTRY_APP_ID,
    vaultAppId: VAULT_APP_ID,
    metadata,
    log,
  }
}

function uint64Arg(value: bigint): Uint8Array {
  const bytes = new Uint8Array(8)
  const view = new DataView(bytes.buffer)
  view.setBigUint64(0, value)
  return bytes
}

function appCallTx(id: string, selector: string, appId: bigint, extraArgs: Uint8Array[] = [], onCompletion = 'noop'): IndexerTransaction {
  return {
    id,
    applicationTransaction: { applicationId: appId, onCompletion, applicationArgs: [Buffer.from(selector, 'hex'), ...extraArgs] },
  }
}

function createTx(id: string, appId: bigint, vaultAppId = VAULT_APP_ID): IndexerTransaction {
  return {
    id,
    createdApplicationIndex: appId,
    applicationTransaction: {
      applicationId: 0n,
      onCompletion: 'noop',
      applicationArgs: [Buffer.from(SELECTORS.create, 'hex'), uint64Arg(vaultAppId)],
    },
  }
}

function registerTx(id: string, appId: bigint): IndexerTransaction {
  return appCallTx(id, SELECTORS.register, REGISTRY_APP_ID, [uint64Arg(appId)])
}

async function resetWatcherState(): Promise<void> {
  const pool = testPool()
  await pool.query('DELETE FROM catalog_campaign_cids')
  await pool.query('DELETE FROM catalog_events')
  await pool.query('DELETE FROM catalog_watcher_checkpoints')
  await pool.query('DELETE FROM campaign_catalog')
}

async function catalogRow(appId: string): Promise<Record<string, unknown> | undefined> {
  const { rows } = await testPool().query<Record<string, unknown>>(
    `SELECT app_id, creator, title, metadata_uri, description, category, image, goal::text AS goal,
       hard_cap::text AS hard_cap, starts_at::text AS starts_at, deadline::text AS deadline, status, outcome,
       raised::text AS raised, backer_count, metadata_fetched_at
     FROM campaign_catalog WHERE app_id = $1`,
    [appId],
  )
  return rows[0]
}

async function eventTypes(appId: string): Promise<string[]> {
  const { rows } = await testPool().query<{ event_type: string }>('SELECT event_type FROM catalog_events WHERE app_id = $1 ORDER BY id', [
    appId,
  ])
  return rows.map((row) => row.event_type)
}

async function eventPayload(appId: string, type: string): Promise<Record<string, string> | undefined> {
  const { rows } = await testPool().query<{ payload: Record<string, string> }>(
    'SELECT payload FROM catalog_events WHERE app_id = $1 AND event_type = $2 ORDER BY id LIMIT 1',
    [appId, type],
  )
  return rows[0]?.payload
}

async function cidRows(appId: string): Promise<{ cid: string; kind: string }[]> {
  const { rows } = await testPool().query<{ cid: string; kind: string }>(
    'SELECT cid, kind FROM catalog_campaign_cids WHERE app_id = $1 ORDER BY kind',
    [appId],
  )
  return rows
}

async function checkpoint(): Promise<string | undefined> {
  const { rows } = await testPool().query<{ last_round: string }>(
    "SELECT last_round::text AS last_round FROM catalog_watcher_checkpoints WHERE name = 'catalog'",
  )
  return rows[0]?.last_round
}

async function lastSyncedAt(): Promise<string | null> {
  const { rows } = await testPool().query<{ last_synced_at: Date | null }>(
    "SELECT last_synced_at FROM catalog_watcher_checkpoints WHERE name = 'catalog'",
  )
  return rows[0]?.last_synced_at?.toISOString() ?? null
}

describe('catalog watcher sync', () => {
  beforeEach(async () => {
    await resetWatcherState()
  })

  afterEach(async () => {
    await resetWatcherState()
  })

  it('bootstraps, syncs new blocks, and replays rounds idempotently', async () => {
    const state = createState({ round: 10n, timestamp: 1_000n, campaignIds: [42n] })
    state.headers.set(42n, campaignHeader({ id: 42n, raisedMicroAlgos: 500n, n: 1n }))
    state.pledges.set(42n, [{ backer: 'A' }, { backer: 'B' }])
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>().mockResolvedValue(okMetadata())
    const log = createLogger()

    await expect(runCatalogWatcherStep(watcherDeps(state, metadata, log))).resolves.toStrictEqual({
      bootstrapped: true,
      rounds: 0,
      campaigns: 1,
      checkpointRound: '10',
      indexerRound: '10',
      lockSkipped: false,
    })
    expect(await catalogRow('42')).toMatchObject({
      creator: 'CREATOR',
      title: 'Kyogre',
      description: 'A story',
      category: 'Games',
      image: `ipfs://${CID_V1}`,
      goal: '1000',
      hard_cap: null,
      starts_at: null,
      deadline: '2000',
      status: 'live',
      outcome: null,
      raised: '500',
      backer_count: 2,
    })
    expect((await catalogRow('42'))?.metadata_fetched_at).toBeInstanceOf(Date)
    expect(await cidRows('42')).toStrictEqual([
      { cid: CID_V1, kind: 'image' },
      { cid: CID_V0, kind: 'metadata' },
    ])
    expect(await checkpoint()).toBe('10')
    expect(await eventTypes('42')).toStrictEqual([])
    expect(log.info).toHaveBeenCalledWith(
      {
        round: '10',
        campaigns: 1,
        ...zeroCounts({
          indexerHealthChecks: 1,
          indexerBlockTimestampReads: 1,
          sdkHeaderReads: 1,
          sdkPledgeReads: 1,
          sdkSpendReads: 1,
        }),
      },
      'catalog watcher bootstrapped',
    )
    expect(log.debug).toHaveBeenCalledWith({ appId: '42', status: 'live', outcome: null, events: [] }, 'catalog campaign refreshed')

    state.round = 11n
    state.headers.set(42n, campaignHeader({ id: 42n, raisedMicroAlgos: 600n, n: 2n }))
    state.pledges.set(42n, [{ backer: 'A' }, { backer: 'B' }, { backer: 'C' }])
    state.blocks.set(11n, { timestamp: 1_001n, transactions: [appCallTx('tx-pledge', SELECTORS.pledge, 42n)] })

    await expect(runCatalogWatcherStep(watcherDeps(state, metadata, log))).resolves.toStrictEqual({
      bootstrapped: false,
      rounds: 1,
      campaigns: 1,
      checkpointRound: '11',
      indexerRound: '11',
      lockSkipped: false,
    })
    expect(await catalogRow('42')).toMatchObject({ raised: '600', backer_count: 3 })
    expect(await eventTypes('42')).toStrictEqual(['pledged'])
    expect(await checkpoint()).toBe('11')
    expect(log.debug).toHaveBeenCalledWith(
      { appId: '42', status: 'live', outcome: null, events: ['pledged'] },
      'catalog campaign refreshed',
    )

    await testPool().query("UPDATE catalog_watcher_checkpoints SET last_round = 10 WHERE name = 'catalog'")
    await expect(runCatalogWatcherStep(watcherDeps(state, metadata, log))).resolves.toStrictEqual({
      bootstrapped: false,
      rounds: 1,
      campaigns: 1,
      checkpointRound: '11',
      indexerRound: '11',
      lockSkipped: false,
    })
    expect(await catalogRow('42')).toMatchObject({ raised: '600', backer_count: 3 })
    expect(await eventTypes('42')).toStrictEqual(['pledged'])
    expect(metadata).toHaveBeenCalledTimes(1)

    state.round = 12n
    state.headers.set(42n, campaignHeader({ id: 42n, raisedMicroAlgos: 400n, n: 2n }))
    state.spends.set(42n, [{ position: 0 }])
    state.blocks.set(12n, { timestamp: 1_002n, transactions: [appCallTx('tx-cancel', SELECTORS.cancel, 42n)] })
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await catalogRow('42')).toMatchObject({ raised: '400', backer_count: 2 })
    expect(await eventTypes('42')).toStrictEqual(['pledged', 'cancelled'])
    expect(await checkpoint()).toBe('12')
  })

  it('counts indexer and SDK requests per watcher step', async () => {
    const state = createState({ round: 10n, timestamp: 1_000n, campaignIds: [42n, 43n] })
    state.headers.set(42n, campaignHeader({ id: 42n, status: 'failed' }))
    state.headers.set(43n, campaignHeader({ id: 43n, status: 'failed', deleted: true }))
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>().mockResolvedValue(okMetadata())

    const bootstrapCounts = createWatcherRequestCounts()
    await runCatalogWatcherStep(watcherDeps(state, metadata), bootstrapCounts)
    expect(bootstrapCounts).toStrictEqual(
      zeroCounts({
        indexerHealthChecks: 1,
        indexerBlockTimestampReads: 1,
        indexerAbortHistoryPages: 2,
        indexerApplicationLookups: 1,
        sdkHeaderReads: 2,
        sdkPledgeReads: 2,
        sdkSpendReads: 2,
        sdkVaultBalanceReads: 1,
      }),
    )

    state.round = 11n
    state.headers.set(44n, campaignHeader({ id: 44n }))
    state.blocks.set(11n, {
      timestamp: 1_001n,
      transactions: [createTx('create-44', 44n), registerTx('register-44', 44n)],
    })
    const counts = createWatcherRequestCounts()
    await runCatalogWatcherStep(watcherDeps(state, metadata), counts)
    expect(counts).toStrictEqual(
      zeroCounts({
        indexerHealthChecks: 1,
        indexerBlockTimestampReads: 1,
        indexerTxSearchQueries: 4,
        indexerTxSearchPages: 4,
        indexerApplicationLookups: 1,
        sdkHeaderReads: 1,
        sdkPledgeReads: 1,
        sdkSpendReads: 1,
      }),
    )
  })

  it('records last_synced_at only after successful watcher steps', async () => {
    const state = createState({ round: 10n, timestamp: 1_000n })
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>()
    const log = createLogger()
    expect(await lastSyncedAt()).toBeNull()

    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    const synced = await lastSyncedAt()
    expect(synced).not.toBeNull()

    const old = new Date('2020-01-01T00:00:00.000Z').toISOString()
    await testPool().query("UPDATE catalog_watcher_checkpoints SET last_synced_at = $1 WHERE name = 'catalog'", [old])
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await lastSyncedAt()).not.toBe(old)

    await testPool().query("UPDATE catalog_watcher_checkpoints SET last_synced_at = $1 WHERE name = 'catalog'", [old])
    state.round = 11n
    const failingDeps = watcherDeps(state, metadata, log)
    failingDeps.chain = { ...failingDeps.chain, getIndexerRound: () => Promise.reject(new Error('indexer down')) }
    await expect(runCatalogWatcherStep(failingDeps)).rejects.toThrow(/indexer down/u)
    expect(await lastSyncedAt()).toBe(old)
  })

  it('tracks lifecycle transitions, deadlines, cap saturation, deletes, and non-campaign calls', async () => {
    const state = createState({ round: 10n, timestamp: 1_000n })
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>().mockResolvedValue(okMetadata())
    const log = createLogger()
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))

    const appIds = [42n, 43n, 44n, 45n, 46n, 47n, 48n, 50n]
    state.round = 11n
    state.headers = new Map(
      appIds.map((appId) => [
        appId,
        campaignHeader({
          id: appId,
          creator: `CREATOR-${appId.toString()}`,
          deadlineSeconds: 3_000n,
          hardCapMicroAlgos: 5_000n,
          startsAtSeconds: 500n,
          n: 1n,
        }),
      ]),
    )
    state.headers.set(44n, campaignHeader({ id: 44n, deadlineSeconds: 1_500n, raisedMicroAlgos: 1_000n }))
    state.headers.set(45n, campaignHeader({ id: 45n, deadlineSeconds: 1_500n, raisedMicroAlgos: 500n }))
    state.pledges.set(42n, [{ backer: 'A' }, { backer: 'A' }, { backer: 'B' }])
    state.spends.set(42n, [{ position: 0 }])
    state.blocks.set(11n, {
      timestamp: 1_001n,
      transactions: [
        ...appIds.map((appId) => createTx(`create-${appId.toString()}`, appId)),
        ...appIds.map((appId) => registerTx(`register-${appId.toString()}`, appId)),
      ],
    })
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await catalogRow('42')).toMatchObject({ hard_cap: '5000', starts_at: '500', status: 'live', backer_count: 2 })

    state.round = 20n
    state.timestamp = 1_600n
    state.headers.set(42n, campaignHeader({ id: 42n, status: 'failed' }))
    state.headers.set(43n, campaignHeader({ id: 43n, status: 'claimed' }))
    state.headers.set(46n, campaignHeader({ id: 46n, n: MAX_TREE_SIZE, raisedMicroAlgos: 500n }))
    state.headers.set(47n, campaignHeader({ id: 47n, status: 'failed', deleted: true, raisedMicroAlgos: 500n }))
    state.headers.set(48n, campaignHeader({ id: 48n, status: 'open', deleted: true }))
    state.headers.set(50n, campaignHeader({ id: 50n, status: 'claimed', deleted: true }))
    state.blocks.set(20n, {
      timestamp: 1_600n,
      transactions: [
        appCallTx('abort-42', SELECTORS.abort, 42n),
        appCallTx('claim-43', SELECTORS.claim, 43n),
        appCallTx('pledge-46', SELECTORS.pledge, 46n),
        appCallTx('delete-47', SELECTORS.delete, 47n, [], 'delete'),
        appCallTx('delete-48', SELECTORS.delete, 48n, [], 'delete'),
        appCallTx('pledge-49', SELECTORS.pledge, 49n),
        appCallTx('delete-50', SELECTORS.delete, 50n, [], 'delete'),
      ],
    })
    await expect(runCatalogWatcherStep(watcherDeps(state, metadata, log))).resolves.toStrictEqual({
      bootstrapped: false,
      rounds: 9,
      campaigns: 8,
      checkpointRound: '20',
      indexerRound: '20',
      lockSkipped: false,
    })

    expect(await catalogRow('42')).toMatchObject({ status: 'ended', outcome: 'aborted' })
    expect(await eventTypes('42')).toStrictEqual(['created', 'aborted'])
    expect(await eventPayload('42', 'aborted')).toMatchObject({ round: '20', txId: 'abort-42' })
    expect(await catalogRow('43')).toMatchObject({ status: 'ended', outcome: 'claimed' })
    expect(await eventTypes('43')).toStrictEqual(['created', 'funded', 'claimable', 'claimed'])
    expect(await catalogRow('44')).toMatchObject({ status: 'ended', outcome: 'funded' })
    expect(await eventTypes('44')).toStrictEqual(['created', 'funded', 'claimable'])
    expect(await catalogRow('45')).toMatchObject({ status: 'ended', outcome: 'failed' })
    expect(await eventTypes('45')).toStrictEqual(['created', 'failed'])
    expect(await catalogRow('46')).toMatchObject({ status: 'ended', outcome: 'failed' })
    expect(await eventTypes('46')).toStrictEqual(['created', 'pledged', 'failed'])
    expect(await catalogRow('47')).toMatchObject({ status: 'deleted', outcome: 'failed' })
    expect(await eventTypes('47')).toStrictEqual(['created', 'failed', 'deleted'])
    expect(await catalogRow('48')).toMatchObject({ status: 'deleted', outcome: null })
    expect(await eventTypes('48')).toStrictEqual(['created', 'deleted'])
    expect(await catalogRow('49')).toBeUndefined()
    expect(state.headerFetches).not.toContain(49n)
    expect(await catalogRow('50')).toMatchObject({ status: 'deleted', outcome: 'claimed' })
    expect(await eventTypes('50')).toStrictEqual(['created', 'funded', 'claimable', 'deleted'])
    expect(await eventPayload('50', 'funded')).toMatchObject({ status: 'ended', outcome: 'claimed' })
    expect(await cidRows('47')).toHaveLength(2)

    state.round = 21n
    state.blocks.set(21n, { timestamp: 1_601n, transactions: [appCallTx('delete-42', SELECTORS.delete, 42n, [], 'delete')] })
    state.headers.set(42n, campaignHeader({ id: 42n, status: 'failed', deleted: true }))
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await catalogRow('42')).toMatchObject({ status: 'deleted', outcome: 'aborted' })
    expect(await eventTypes('42')).toStrictEqual(['created', 'aborted', 'deleted'])
  })

  it('retries unavailable metadata, reuses cached fields, and does not retry invalid metadata', async () => {
    const state = createState({ round: 10n, timestamp: 1_000n, campaignIds: [60n, 61n] })
    state.headers.set(60n, campaignHeader({ id: 60n }))
    state.headers.set(61n, campaignHeader({ id: 61n, metadataUri: `ipfs://${CID_V1}` }))
    state.headers.set(62n, campaignHeader({ id: 62n, metadataUri: 'https://example.com/meta.json' }))
    state.campaignIds.push(62n)
    const metadata = vi
      .fn<(uri: string) => Promise<MetadataFetchResult>>()
      .mockResolvedValueOnce({ status: 'unavailable' })
      .mockResolvedValueOnce({ status: 'invalid' })
      .mockResolvedValueOnce({ status: 'invalid' })
    const log = createLogger()

    await expect(runCatalogWatcherStep(watcherDeps(state, metadata, log))).resolves.toStrictEqual({
      bootstrapped: true,
      rounds: 0,
      campaigns: 3,
      checkpointRound: '10',
      indexerRound: '10',
      lockSkipped: false,
    })
    expect(await catalogRow('60')).toMatchObject({ description: null, category: null, image: null, metadata_fetched_at: null })
    expect(await cidRows('60')).toStrictEqual([{ cid: CID_V0, kind: 'metadata' }])
    expect(await catalogRow('61')).toMatchObject({ description: null })
    expect((await catalogRow('61'))?.metadata_fetched_at).toBeInstanceOf(Date)
    expect(await cidRows('61')).toStrictEqual([{ cid: CID_V1, kind: 'metadata' }])
    expect(await catalogRow('62')).toMatchObject({ description: null })
    expect((await catalogRow('62'))?.metadata_fetched_at).toBeInstanceOf(Date)
    expect(await cidRows('62')).toStrictEqual([])
    expect(log.warn).toHaveBeenCalledTimes(1)
    expect(log.warn).toHaveBeenCalledWith({ metadataUri: `ipfs://${CID_V0}` }, 'catalog metadata unavailable; will retry')

    await testPool().query("UPDATE campaign_catalog SET description = 'Old', category = 'OldCat', image = $1 WHERE app_id = '60'", [
      `ipfs://${CID_V1}`,
    ])
    metadata.mockResolvedValueOnce({ status: 'unavailable' })
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await catalogRow('60')).toMatchObject({ description: 'Old', category: 'OldCat', image: `ipfs://${CID_V1}` })
    expect(log.warn).toHaveBeenCalledTimes(1)
    expect(log.debug).toHaveBeenCalledWith({ metadataUri: `ipfs://${CID_V0}`, attempts: 2 }, 'catalog metadata still unavailable')

    metadata.mockResolvedValueOnce(okMetadata())
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await catalogRow('60')).toMatchObject({ description: 'A story', category: 'Games', image: `ipfs://${CID_V1}` })
    expect((await catalogRow('60'))?.metadata_fetched_at).toBeInstanceOf(Date)
    expect(await cidRows('60')).toStrictEqual([
      { cid: CID_V1, kind: 'image' },
      { cid: CID_V0, kind: 'metadata' },
    ])
    expect(log.info).toHaveBeenCalledWith({ metadataUri: `ipfs://${CID_V0}`, attempts: 2 }, 'catalog metadata recovered')

    metadata.mockResolvedValueOnce({ status: 'unavailable' })
    state.round = 11n
    state.headers.set(60n, campaignHeader({ id: 60n, metadataUri: `ipfs://${CID_V1}` }))
    state.blocks.set(11n, { timestamp: 1_001n, transactions: [appCallTx('pledge-60', SELECTORS.pledge, 60n)] })
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await catalogRow('60')).toMatchObject({ description: null, category: null, image: null, metadata_fetched_at: null })
    expect(log.warn).toHaveBeenCalledTimes(2)
    expect(log.warn).toHaveBeenLastCalledWith({ metadataUri: `ipfs://${CID_V1}` }, 'catalog metadata unavailable; will retry')

    metadata.mockResolvedValueOnce({ status: 'invalid' })
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect((await catalogRow('60'))?.metadata_fetched_at).toBeInstanceOf(Date)
    expect(log.info).not.toHaveBeenCalledWith({ metadataUri: `ipfs://${CID_V1}`, attempts: 1 }, 'catalog metadata recovered')
    expect(metadata).toHaveBeenCalledTimes(7)
  })

  it('catches up across missed rounds with app-scoped queries and handles steps without new rounds', async () => {
    const state = createState({ round: 10n })
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>().mockResolvedValue(okMetadata())
    const log = createLogger()
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    state.queryCalls.length = 0
    state.blockTimestampReads.length = 0

    state.round = 5_115n
    for (let round = 11n; round <= 5_115n; round += 1n) {
      state.blocks.set(round, { timestamp: round, transactions: [] })
    }
    await expect(runCatalogWatcherStep(watcherDeps(state, metadata, log))).resolves.toMatchObject({ rounds: 5_105 })
    expect(await checkpoint()).toBe('5115')
    expect(state.blockTimestampReads).toStrictEqual([5_115n])
    expect(state.queryCalls).toStrictEqual([
      { appId: REGISTRY_APP_ID, minRound: 11n, maxRound: 5_115n },
      { appId: VAULT_APP_ID, minRound: 11n, maxRound: 5_115n },
    ])
    await expect(runCatalogWatcherStep(watcherDeps(state, metadata, log))).resolves.toStrictEqual({
      bootstrapped: false,
      rounds: 0,
      campaigns: 0,
      checkpointRound: '5115',
      indexerRound: '5115',
      lockSkipped: false,
    })
    expect(await checkpoint()).toBe('5115')
    // Idle steps skip transaction searches.
    expect(state.queryCalls).toHaveLength(2)
  })

  it('queries non-terminal campaigns and includes newly registered activity in the same step', async () => {
    const state = createState({ round: 10n, timestamp: 1_000n, campaignIds: [200n, 201n] })
    state.headers.set(200n, campaignHeader({ id: 200n, deadlineSeconds: 3_000n }))
    state.headers.set(201n, campaignHeader({ id: 201n, deleted: true }))
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>().mockResolvedValue(okMetadata())
    const log = createLogger()
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await catalogRow('201')).toMatchObject({ status: 'deleted' })

    state.round = 11n
    state.queryCalls.length = 0
    state.headers.set(200n, campaignHeader({ id: 200n, deadlineSeconds: 3_000n, raisedMicroAlgos: 100n, n: 1n }))
    state.headers.set(202n, campaignHeader({ id: 202n, deadlineSeconds: 3_000n, raisedMicroAlgos: 500n, n: 1n }))
    state.pledges.set(202n, [{ backer: 'A' }])
    state.blocks.set(11n, {
      timestamp: 1_100n,
      transactions: [
        appCallTx('pledge-200', SELECTORS.pledge, 200n),
        appCallTx('vault-refund-201', SELECTORS.vaultRefund, VAULT_APP_ID, [uint64Arg(201n), uint64Arg(0n)]),
        registerTx('register-202', 202n),
        appCallTx('pledge-202', SELECTORS.pledge, 202n),
      ],
    })
    await expect(runCatalogWatcherStep(watcherDeps(state, metadata, log))).resolves.toMatchObject({ rounds: 1, campaigns: 3 })
    expect(state.queryCalls.map((call) => call.appId)).toStrictEqual([REGISTRY_APP_ID, VAULT_APP_ID, 200n, 202n])
    expect(state.queryCalls.every((call) => call.minRound === 11n && call.maxRound === 11n)).toBe(true)
    expect(await eventTypes('200')).toStrictEqual(['pledged'])
    expect(await eventTypes('201')).toStrictEqual(['refunded'])
    expect(await eventTypes('202')).toStrictEqual(['created', 'pledged'])
    expect(await catalogRow('202')).toMatchObject({ status: 'live', raised: '500', backer_count: 1 })
  })

  it('falls back to block timestamps once per round and handles id-less app transactions', async () => {
    const state = createState({ round: 10n, timestamp: 1_000n, campaignIds: [196n] })
    state.headers.set(196n, campaignHeader({ id: 196n, deadlineSeconds: 3_000n }))
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>().mockResolvedValue(okMetadata())
    const log = createLogger()
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    state.round = 11n
    state.blockTimestampReads.length = 0
    state.headers.set(196n, campaignHeader({ id: 196n, deadlineSeconds: 3_000n, raisedMicroAlgos: 500n, n: 1n }))
    state.blocks.set(11n, {
      timestamp: 1_100n,
      transactions: [
        appCallTx('unknown-196', 'deadbeef', 196n),
        appCallTx('pledge-196', SELECTORS.pledge, 196n),
        appCallTx('cancel-196', SELECTORS.cancel, 196n),
      ],
    })
    const deps = watcherDeps(state, metadata, log)
    const original = deps.chain.fetchAppTransactions
    deps.chain = {
      ...deps.chain,
      fetchAppTransactions: async (appId, minRound, maxRound) => {
        const transactions = await original(appId, minRound, maxRound)
        return transactions.map((transaction) => {
          if (transaction.id === 'unknown-196') return transaction
          const stripped = { ...transaction }
          delete stripped.roundTime
          delete stripped.intraRoundOffset
          if (transaction.id !== 'pledge-196') delete stripped.id
          return stripped
        })
      },
    }
    await runCatalogWatcherStep(deps)
    expect(await eventTypes('196')).toStrictEqual(['pledged', 'cancelled'])
    expect(await eventPayload('196', 'cancelled')).toMatchObject({ round: '11', txId: 'round-11-2' })
    expect(state.blockTimestampReads).toStrictEqual([11n, 11n])
  })

  it('fails a step when an app-scoped transaction has no confirmed round', async () => {
    const state = createState({ round: 10n, timestamp: 1_000n })
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>().mockResolvedValue(okMetadata())
    const log = createLogger()
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    state.round = 11n
    const deps = watcherDeps(state, metadata, log)
    deps.chain = {
      ...deps.chain,
      fetchAppTransactions: () => Promise.resolve([{ id: 'bad', applicationTransaction: { applicationId: REGISTRY_APP_ID } }]),
    }
    await expect(runCatalogWatcherStep(deps)).rejects.toThrow(/confirmed round/u)
    expect(await checkpoint()).toBe('10')
  })

  it('fails bootstrap when a campaign header is not indexed yet', async () => {
    const state = createState({ campaignIds: [99n] })
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>()
    await expect(runCatalogWatcherStep(watcherDeps(state, metadata))).rejects.toThrow(/header unavailable/u)
    expect(metadata).not.toHaveBeenCalled()
    expect(await checkpoint()).toBeUndefined()
  })

  it('does not emit historical events during bootstrap', async () => {
    const state = createState({ campaignIds: [70n] })
    state.headers.set(70n, campaignHeader({ id: 70n, status: 'claimed', deadlineSeconds: 500n, raisedMicroAlgos: 1_000n }))
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>().mockResolvedValue(okMetadata())
    await expect(runCatalogWatcherStep(watcherDeps(state, metadata))).resolves.toStrictEqual({
      bootstrapped: true,
      rounds: 0,
      campaigns: 1,
      checkpointRound: '10',
      indexerRound: '10',
      lockSkipped: false,
    })
    expect(await catalogRow('70')).toMatchObject({ status: 'ended', outcome: 'claimed' })
    expect(await eventTypes('70')).toStrictEqual([])
  })

  it('skips non-campaign headers during bootstrap', async () => {
    const state = createState({ campaignIds: [98n] })
    state.headers.set(98n, campaignHeader({ id: 98n, title: '' }))
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>()
    await expect(runCatalogWatcherStep(watcherDeps(state, metadata))).resolves.toStrictEqual({
      bootstrapped: true,
      rounds: 0,
      campaigns: 0,
      checkpointRound: '10',
      indexerRound: '10',
      lockSkipped: false,
    })
    expect(await catalogRow('98')).toBeUndefined()
    expect(await checkpoint()).toBe('10')
  })

  it('derives aborted, failed, deleted, and unknown outcomes from chain state at bootstrap', async () => {
    const state = createState({ round: 10n, timestamp: 1_000n })
    const entries: [bigint, Partial<CampaignHeader>][] = [
      [80n, { id: 80n, deadlineSeconds: 3_000n }],
      [81n, { id: 81n, status: 'failed', deleted: true }],
      [82n, { id: 82n, status: 'failed', deleted: true }],
      [83n, { id: 83n, status: 'failed', deleted: true }],
      [84n, { id: 84n, status: 'failed', deleted: true }],
      [85n, { id: 85n, status: 'failed', deadlineSeconds: 3_000n }],
      [86n, { id: 86n, status: 'failed', deadlineSeconds: 500n }],
      [87n, { id: 87n, status: 'failed', deadlineSeconds: 500n }],
      [88n, { id: 88n, status: 'claimed', deleted: true, raisedMicroAlgos: 1_000n }],
      [89n, { id: 89n, status: 'open', deleted: true }],
      [90n, { id: 90n, status: 'failed', deleted: true, raisedMicroAlgos: 500n }],
    ]
    state.campaignIds = entries.map(([id]) => id)
    for (const [id, overrides] of entries) state.headers.set(id, campaignHeader(overrides))
    state.deleteTimestamps.set(81n, 1_500n)
    state.deleteTimestamps.set(82n, 2_500n)
    state.abortHistory.add(84n)
    state.abortHistory.add(85n)
    state.abortHistory.add(86n)
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>().mockResolvedValue(okMetadata())

    await expect(runCatalogWatcherStep(watcherDeps(state, metadata))).resolves.toStrictEqual({
      bootstrapped: true,
      rounds: 0,
      campaigns: entries.length,
      checkpointRound: '10',
      indexerRound: '10',
      lockSkipped: false,
    })

    expect(await catalogRow('80')).toMatchObject({ status: 'live', outcome: null })
    expect(await catalogRow('81')).toMatchObject({ status: 'deleted', outcome: null })
    expect(await catalogRow('82')).toMatchObject({ status: 'deleted', outcome: 'failed' })
    expect(await catalogRow('83')).toMatchObject({ status: 'deleted', outcome: null })
    expect(await catalogRow('84')).toMatchObject({ status: 'deleted', outcome: 'aborted' })
    expect(await catalogRow('85')).toMatchObject({ status: 'ended', outcome: 'aborted' })
    expect(await catalogRow('86')).toMatchObject({ status: 'ended', outcome: 'aborted' })
    expect(await catalogRow('87')).toMatchObject({ status: 'ended', outcome: 'failed' })
    expect(await catalogRow('88')).toMatchObject({ status: 'deleted', outcome: 'claimed' })
    expect(await catalogRow('89')).toMatchObject({ status: 'deleted', outcome: null })
    expect(await catalogRow('90')).toMatchObject({ status: 'deleted', outcome: 'failed' })
    for (const [id] of entries) expect(await eventTypes(id.toString())).toStrictEqual([])
  })

  it('reconciles missed transitions, avoids duplicate events, and uses observed delete timing', async () => {
    const state = createState({ round: 10n, timestamp: 1_000n })
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>().mockResolvedValue(okMetadata())
    const log = createLogger()
    state.campaignIds = [100n, 101n, 102n, 103n]
    state.headers.set(100n, campaignHeader({ id: 100n, deadlineSeconds: 3_000n }))
    state.headers.set(101n, campaignHeader({ id: 101n, deadlineSeconds: 1_500n, raisedMicroAlgos: 500n }))
    state.headers.set(102n, campaignHeader({ id: 102n, deadlineSeconds: 3_000n }))
    state.headers.set(103n, campaignHeader({ id: 103n, deadlineSeconds: 3_000n }))
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))

    // No new blocks: head state changes are reconciled on the next step.
    state.headers.set(100n, campaignHeader({ id: 100n, status: 'failed', deadlineSeconds: 3_000n }))
    state.abortHistory.add(100n)
    state.timestamp = 1_600n
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await catalogRow('100')).toMatchObject({ status: 'ended', outcome: 'aborted' })
    expect(await eventTypes('100')).toStrictEqual(['aborted'])
    expect(await eventPayload('100', 'aborted')).toMatchObject({ outcome: 'aborted' })
    expect(await eventPayload('100', 'aborted')).not.toHaveProperty('round')
    expect(await catalogRow('101')).toMatchObject({ status: 'ended', outcome: 'failed' })
    expect(await eventTypes('101')).toStrictEqual(['failed'])

    // A refreshed failed row keeps its outcome without emitting another event.
    state.round = 11n
    state.headers.set(101n, campaignHeader({ id: 101n, status: 'failed', deadlineSeconds: 1_500n, raisedMicroAlgos: 500n }))
    state.headers.set(102n, campaignHeader({ id: 102n, status: 'failed', deleted: true }))
    state.blocks.set(11n, {
      timestamp: 1_600n,
      transactions: [
        appCallTx('abort-100', SELECTORS.abort, 100n),
        appCallTx('pledge-101', SELECTORS.pledge, 101n),
        appCallTx('delete-102', SELECTORS.delete, 102n, [], 'delete'),
        appCallTx('abort-103', SELECTORS.abort, 103n),
        appCallTx('delete-103', SELECTORS.delete, 103n, [], 'delete'),
      ],
    })
    state.headers.set(103n, campaignHeader({ id: 103n, status: 'failed', deleted: true }))
    state.deleteTimestamps.set(102n, 1_200n)
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await eventTypes('100')).toStrictEqual(['aborted'])
    expect(await eventPayload('100', 'aborted')).toMatchObject({ round: '11', txId: 'abort-100' })
    expect(await eventTypes('101')).toStrictEqual(['failed', 'pledged'])
    expect(await catalogRow('102')).toMatchObject({ status: 'deleted', outcome: null })
    expect(await eventTypes('102')).toStrictEqual(['deleted'])
    expect(await catalogRow('103')).toMatchObject({ status: 'deleted', outcome: 'aborted' })
    expect(await eventTypes('103')).toStrictEqual(['aborted', 'deleted'])
    expect(await eventPayload('103', 'aborted')).toMatchObject({ round: '11', txId: 'abort-103' })

    // Observed delete timing wins over the chain lookup.
    state.round = 12n
    state.headers.set(102n, campaignHeader({ id: 102n, status: 'failed', deleted: true }))
    state.deleteTimestamps.set(102n, 2_500n)
    state.blocks.set(12n, { timestamp: 1_200n, transactions: [appCallTx('delete-102', SELECTORS.delete, 102n, [], 'delete')] })
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await catalogRow('102')).toMatchObject({ status: 'deleted', outcome: null })
    expect(await eventTypes('102')).toStrictEqual(['deleted'])

    // Non-delete activity on a deleted campaign falls back to the recorded delete timestamp.
    state.round = 13n
    state.deleteTimestamps.set(102n, 1_500n)
    state.blocks.set(13n, {
      timestamp: 1_300n,
      transactions: [appCallTx('vault-refund-102', SELECTORS.vaultRefund, VAULT_APP_ID, [uint64Arg(102n), uint64Arg(0n)])],
    })
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await catalogRow('102')).toMatchObject({ status: 'deleted', outcome: null })
    expect(await eventTypes('102')).toStrictEqual(['deleted', 'refunded'])
  })

  it('ignores foreign calls and preserves rows for deleted campaigns without recovered fields', async () => {
    const state = createState({ round: 10n, timestamp: 1_000n })
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>().mockResolvedValue(okMetadata())
    const log = createLogger()
    state.campaignIds = [110n, 113n, 114n, 115n, 116n, 117n, 119n, 121n]
    for (const id of state.campaignIds) {
      let deadlineSeconds = 2_000n
      if (id === 115n) deadlineSeconds = 500n
      if (id === 119n) deadlineSeconds = 3_000n
      state.headers.set(
        id,
        campaignHeader({
          id,
          title: id === 115n ? 'Old failed' : 'Kyogre',
          status: id === 115n || id === 119n ? 'failed' : 'open',
          deadlineSeconds,
          raisedMicroAlgos: id === 121n ? 500n : 0n,
        }),
      )
    }
    state.abortHistory.add(119n)
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await catalogRow('119')).toMatchObject({ status: 'ended', outcome: 'aborted' })
    state.pledges.set(121n, [{ backer: 'A' }])

    state.round = 11n
    state.headers.set(111n, campaignHeader({ id: 111n, status: 'claimed' }))
    state.headers.set(112n, campaignHeader({ id: 112n, status: 'claimed' }))
    state.blocks.set(11n, {
      timestamp: 1_001n,
      transactions: [appCallTx('pledge-111', SELECTORS.pledge, 111n), appCallTx('claim-112', SELECTORS.claim, 112n)],
    })
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await catalogRow('111')).toBeUndefined()
    expect(await catalogRow('112')).toBeUndefined()
    expect(state.headerFetches).not.toContain(111n)
    expect(state.headerFetches).not.toContain(112n)

    state.round = 12n
    const missing = (id: bigint, overrides: Partial<CampaignHeader> = {}): CampaignHeader =>
      campaignHeader({ id, title: '', goalMicroAlgos: 0n, deadlineSeconds: 0n, deleted: true, status: 'failed', ...overrides })
    state.headers.set(110n, missing(110n))
    state.headers.set(113n, missing(113n, { status: 'claimed', raisedMicroAlgos: 500n }))
    state.headers.set(114n, missing(114n))
    state.headers.set(115n, missing(115n))
    state.headers.set(116n, missing(116n))
    state.headers.set(117n, campaignHeader({ id: 117n, title: '', goalMicroAlgos: 0n, deadlineSeconds: 0n }))
    state.headers.set(119n, missing(119n))
    state.headers.set(121n, missing(121n, { raisedMicroAlgos: 500n }))
    state.headers.set(122n, campaignHeader({ id: 122n }))
    state.notDeploymentCampaign.add(122n)
    state.abortHistory.add(116n)
    state.blocks.set(12n, {
      timestamp: 1_002n,
      transactions: [
        appCallTx('delete-110', SELECTORS.delete, 110n, [], 'delete'),
        appCallTx('delete-113', SELECTORS.delete, 113n, [], 'delete'),
        appCallTx('abort-114', SELECTORS.abort, 114n),
        appCallTx('delete-114', SELECTORS.delete, 114n, [], 'delete'),
        appCallTx('delete-115', SELECTORS.delete, 115n, [], 'delete'),
        appCallTx('delete-116', SELECTORS.delete, 116n, [], 'delete'),
        appCallTx('delete-119', SELECTORS.delete, 119n, [], 'delete'),
        appCallTx('delete-121', SELECTORS.delete, 121n, [], 'delete'),
        createTx('create-122', 122n),
        registerTx('register-122', 122n),
      ],
    })
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))

    expect(await catalogRow('110')).toMatchObject({
      title: 'Kyogre',
      metadata_uri: `ipfs://${CID_V0}`,
      goal: '1000',
      deadline: '2000',
      status: 'deleted',
      outcome: null,
    })
    expect(await cidRows('110')).toStrictEqual([
      { cid: CID_V1, kind: 'image' },
      { cid: CID_V0, kind: 'metadata' },
    ])
    expect(await catalogRow('113')).toMatchObject({ title: 'Kyogre', status: 'deleted', outcome: 'claimed' })
    expect(await catalogRow('114')).toMatchObject({ title: 'Kyogre', status: 'deleted', outcome: 'aborted' })
    expect(await catalogRow('115')).toMatchObject({ title: 'Old failed', status: 'deleted', outcome: 'failed' })
    expect(await catalogRow('116')).toMatchObject({ title: 'Kyogre', status: 'deleted', outcome: 'aborted' })
    expect(await catalogRow('117')).toMatchObject({ title: 'Kyogre', status: 'live' })
    expect(await catalogRow('119')).toMatchObject({ title: 'Kyogre', status: 'deleted', outcome: 'aborted' })
    expect(await catalogRow('121')).toMatchObject({ status: 'deleted', outcome: 'failed', raised: '500', backer_count: 1 })
    expect(await catalogRow('122')).toBeUndefined()
  })

  it('catalogs a campaign created and deleted while catching up blocks', async () => {
    const state = createState({ round: 10n, timestamp: 1_000n })
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>().mockResolvedValue(okMetadata())
    const log = createLogger()
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))

    state.round = 12n
    state.headers.set(123n, campaignHeader({ id: 123n, status: 'failed', deleted: true }))
    state.blocks.set(11n, {
      timestamp: 1_100n,
      transactions: [createTx('create-123', 123n), registerTx('register-123', 123n)],
    })
    state.blocks.set(12n, {
      timestamp: 1_200n,
      transactions: [appCallTx('delete-123', SELECTORS.delete, 123n, [], 'delete')],
    })
    await expect(runCatalogWatcherStep(watcherDeps(state, metadata, log))).resolves.toStrictEqual({
      bootstrapped: false,
      rounds: 2,
      campaigns: 1,
      checkpointRound: '12',
      indexerRound: '12',
      lockSkipped: false,
    })
    expect(await catalogRow('123')).toMatchObject({ status: 'deleted', outcome: null, raised: '0' })
    expect(await eventTypes('123')).toStrictEqual(['created', 'deleted'])
    expect(await cidRows('123')).toStrictEqual([
      { cid: CID_V1, kind: 'image' },
      { cid: CID_V0, kind: 'metadata' },
    ])
  })

  it('keeps a failed deleted outcome after refunds zero the vault box', async () => {
    const state = createState({ round: 10n, timestamp: 1_000n, campaignIds: [160n] })
    state.headers.set(160n, campaignHeader({ id: 160n, status: 'failed', deleted: true, raisedMicroAlgos: 500n }))
    state.deleteTimestamps.set(160n, 1_500n)
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>().mockResolvedValue(okMetadata())
    const log = createLogger()
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await catalogRow('160')).toMatchObject({ status: 'deleted', outcome: 'failed' })

    state.round = 11n
    state.headers.set(160n, campaignHeader({ id: 160n, status: 'failed', deleted: true, raisedMicroAlgos: 0n }))
    state.blocks.set(11n, {
      timestamp: 1_100n,
      transactions: [appCallTx('vault-refund-160', SELECTORS.vaultRefund, VAULT_APP_ID, [uint64Arg(160n), uint64Arg(0n)])],
    })
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await catalogRow('160')).toMatchObject({ status: 'deleted', outcome: 'failed' })
    expect(await eventTypes('160')).toStrictEqual(['refunded'])
  })

  it('tracks a created event for a campaign already present in the catalog', async () => {
    const state = createState({ round: 10n, timestamp: 1_000n, campaignIds: [153n] })
    state.headers.set(153n, campaignHeader({ id: 153n }))
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>().mockResolvedValue(okMetadata())
    const log = createLogger()
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    state.round = 11n
    state.blocks.set(11n, {
      timestamp: 1_100n,
      transactions: [createTx('create-153', 153n), registerTx('register-153', 153n)],
    })
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await eventTypes('153')).toStrictEqual(['created'])
  })

  it('emits derived events before terminal lifecycle events when catching up', async () => {
    const state = createState({ round: 10n, timestamp: 1_000n, campaignIds: [177n, 178n] })
    state.headers.set(177n, campaignHeader({ id: 177n, deadlineSeconds: 3_000n }))
    state.headers.set(178n, campaignHeader({ id: 178n, deadlineSeconds: 3_000n }))
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>().mockResolvedValue(okMetadata())
    const log = createLogger()
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    state.round = 11n
    state.headers.set(177n, campaignHeader({ id: 177n, status: 'failed', deadlineSeconds: 3_000n, raisedMicroAlgos: 500n }))
    state.headers.set(178n, campaignHeader({ id: 178n, status: 'claimed', deadlineSeconds: 3_000n, raisedMicroAlgos: 1_000n }))
    state.blocks.set(11n, {
      timestamp: 1_100n,
      transactions: [
        appCallTx('abort-177', SELECTORS.abort, 177n),
        appCallTx('refund-177', SELECTORS.refund, 177n),
        appCallTx('claim-178', SELECTORS.claim, 178n),
      ],
    })
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await eventTypes('177')).toStrictEqual(['aborted', 'refunded'])
    expect(await eventTypes('178')).toStrictEqual(['funded', 'claimable', 'claimed'])
  })

  it('emits transition events for blocks whose state bootstrap already folded in', async () => {
    const state = createState({ round: 10n, timestamp: 1_000n, campaignIds: [179n] })
    state.headers.set(179n, campaignHeader({ id: 179n, status: 'claimed', deadlineSeconds: 900n, raisedMicroAlgos: 1_000n }))
    state.blocks.set(11n, { timestamp: 1_100n, transactions: [appCallTx('claim-179', SELECTORS.claim, 179n)] })
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>().mockResolvedValue(okMetadata())
    const log = createLogger()
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await eventTypes('179')).toStrictEqual([])
    state.round = 11n
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await eventTypes('179')).toStrictEqual(['funded', 'claimable', 'claimed'])
  })

  it('updates backer_count to zero when every pledge on a deleted campaign was refunded', async () => {
    const state = createState({ round: 10n, timestamp: 1_000n, campaignIds: [124n] })
    state.headers.set(124n, campaignHeader({ id: 124n, raisedMicroAlgos: 500n }))
    state.pledges.set(124n, [{ backer: 'A' }])
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>().mockResolvedValue(okMetadata())
    const log = createLogger()
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await catalogRow('124')).toMatchObject({ backer_count: 1 })

    state.round = 11n
    state.headers.set(
      124n,
      campaignHeader({ id: 124n, title: '', goalMicroAlgos: 0n, deadlineSeconds: 0n, deleted: true, status: 'failed' }),
    )
    state.pledges.clear()
    state.blocks.set(11n, {
      timestamp: 2_500n,
      transactions: [appCallTx('delete-124', SELECTORS.delete, 124n, [], 'delete')],
    })
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await catalogRow('124')).toMatchObject({ status: 'deleted', outcome: 'failed', raised: '0', backer_count: 0 })
  })

  it('retries metadata for deleted campaigns and indexes their image CID', async () => {
    const state = createState({ round: 10n, timestamp: 1_000n, campaignIds: [150n, 151n] })
    state.headers.set(150n, campaignHeader({ id: 150n }))
    state.headers.set(151n, campaignHeader({ id: 151n }))
    const metadata = vi
      .fn<(uri: string) => Promise<MetadataFetchResult>>()
      .mockResolvedValueOnce({ status: 'unavailable' })
      .mockResolvedValueOnce({ status: 'unavailable' })
      .mockResolvedValueOnce({ status: 'unavailable' })
      .mockResolvedValueOnce({ status: 'unavailable' })
      .mockResolvedValue(okMetadata())
    const log = createLogger()
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await catalogRow('150')).toMatchObject({ metadata_fetched_at: null })
    expect(await catalogRow('151')).toMatchObject({ metadata_fetched_at: null })

    state.round = 11n
    state.headers.set(150n, campaignHeader({ id: 150n, status: 'failed', deleted: true }))
    state.headers.set(
      151n,
      campaignHeader({ id: 151n, title: '', goalMicroAlgos: 0n, deadlineSeconds: 0n, status: 'failed', deleted: true }),
    )
    state.blocks.set(11n, {
      timestamp: 1_100n,
      transactions: [
        appCallTx('delete-150', SELECTORS.delete, 150n, [], 'delete'),
        appCallTx('delete-151', SELECTORS.delete, 151n, [], 'delete'),
      ],
    })
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await catalogRow('150')).toMatchObject({ status: 'deleted', outcome: null, metadata_fetched_at: null })
    expect(await catalogRow('151')).toMatchObject({ status: 'deleted', outcome: null, metadata_fetched_at: null })

    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    for (const appId of ['150', '151']) {
      expect((await catalogRow(appId))?.metadata_fetched_at).toBeInstanceOf(Date)
      expect(await cidRows(appId)).toStrictEqual([
        { cid: CID_V1, kind: 'image' },
        { cid: CID_V0, kind: 'metadata' },
      ])
    }
  })

  it('does not treat a head failed state as an abort when the scanned timestamp predates the deadline', async () => {
    const state = createState({ round: 10n, timestamp: 1_000n, campaignIds: [152n] })
    state.headers.set(152n, campaignHeader({ id: 152n, deadlineSeconds: 1_500n }))
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>().mockResolvedValue(okMetadata())
    const log = createLogger()
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))

    state.headers.set(152n, campaignHeader({ id: 152n, status: 'failed', deadlineSeconds: 1_500n, raisedMicroAlgos: 500n }))
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await catalogRow('152')).toMatchObject({ status: 'ended', outcome: 'failed' })
    expect(await eventTypes('152')).toStrictEqual(['failed'])
  })

  it('fails a step without advancing the checkpoint when a lifecycle campaign header is unavailable', async () => {
    const state = createState({ round: 10n, timestamp: 1_000n, campaignIds: [130n] })
    state.headers.set(130n, campaignHeader({ id: 130n }))
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>().mockResolvedValue(okMetadata())
    const log = createLogger()
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    state.round = 11n
    state.headers.delete(130n)
    state.blocks.set(11n, { timestamp: 1_001n, transactions: [appCallTx('pledge-130', SELECTORS.pledge, 130n)] })
    await expect(runCatalogWatcherStep(watcherDeps(state, metadata, log))).rejects.toThrow(/header unavailable/u)
    expect(await checkpoint()).toBe('10')
    expect(await eventTypes('130')).toStrictEqual([])
  })

  it('fails a step when a created campaign is not indexed yet and retries on the next poll', async () => {
    const state = createState({ round: 10n, timestamp: 1_000n })
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>().mockResolvedValue(okMetadata())
    const log = createLogger()
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    state.round = 11n
    state.unindexedDeployment.add(133n)
    state.headers.set(133n, campaignHeader({ id: 133n }))
    state.blocks.set(11n, {
      timestamp: 1_100n,
      transactions: [createTx('create-133', 133n), registerTx('register-133', 133n)],
    })
    await expect(runCatalogWatcherStep(watcherDeps(state, metadata, log))).rejects.toThrow(/not indexed yet/u)
    expect(await checkpoint()).toBe('10')
    expect(await catalogRow('133')).toBeUndefined()
  })

  it('discovers a campaign registered after bootstrap without emitting a registered event', async () => {
    const state = createState({ round: 10n, timestamp: 1_000n })
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>().mockResolvedValue(okMetadata())
    const log = createLogger()
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    state.round = 11n
    state.headers.set(170n, campaignHeader({ id: 170n }))
    state.blocks.set(11n, {
      timestamp: 1_100n,
      transactions: [createTx('create-170', 170n), appCallTx('register-170', SELECTORS.register, REGISTRY_APP_ID, [uint64Arg(170n)])],
    })
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await catalogRow('170')).toMatchObject({ status: 'live', outcome: null })
    expect(await eventTypes('170')).toStrictEqual(['created'])
    expect(state.deploymentChecks).toStrictEqual([170n])
  })

  it('replaces a failed event when a cap-saturated campaign is aborted', async () => {
    const state = createState({ round: 10n, timestamp: 1_000n, campaignIds: [171n] })
    state.headers.set(171n, campaignHeader({ id: 171n, n: MAX_TREE_SIZE, raisedMicroAlgos: 500n }))
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>().mockResolvedValue(okMetadata())
    const log = createLogger()
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    state.round = 11n
    state.headers.set(171n, campaignHeader({ id: 171n, status: 'failed', raisedMicroAlgos: 500n }))
    state.blocks.set(11n, { timestamp: 1_100n, transactions: [appCallTx('abort-171', SELECTORS.abort, 171n)] })
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await catalogRow('171')).toMatchObject({ status: 'ended', outcome: 'aborted' })
    expect(await eventTypes('171')).toStrictEqual(['aborted'])
  })

  it('classifies a deleted campaign without recovered fields by delete timing', async () => {
    const state = createState({ round: 10n, timestamp: 1_000n, campaignIds: [172n] })
    state.headers.set(172n, campaignHeader({ id: 172n, deadlineSeconds: 1_500n }))
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>().mockResolvedValue(okMetadata())
    const log = createLogger()
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    state.round = 11n
    state.headers.set(
      172n,
      campaignHeader({ id: 172n, title: '', goalMicroAlgos: 0n, deadlineSeconds: 0n, deleted: true, status: 'failed' }),
    )
    state.deleteTimestamps.set(172n, 1_500n)
    state.blocks.set(11n, { timestamp: 1_500n, transactions: [appCallTx('delete-172', SELECTORS.delete, 172n, [], 'delete')] })
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await catalogRow('172')).toMatchObject({ status: 'deleted', outcome: 'failed' })
  })

  it('fails a step when the Registry program hash is unavailable and retries on the next poll', async () => {
    const state = createState({ round: 10n, timestamp: 1_000n })
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>().mockResolvedValue(okMetadata())
    const log = createLogger()
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    state.round = 11n
    state.unindexedDeployment.add(174n)
    state.headers.set(174n, campaignHeader({ id: 174n }))
    state.blocks.set(11n, {
      timestamp: 1_100n,
      transactions: [createTx('create-174', 174n), registerTx('register-174', 174n)],
    })
    await expect(runCatalogWatcherStep(watcherDeps(state, metadata, log))).rejects.toThrow(/not indexed yet/u)
    expect(await checkpoint()).toBe('10')
    state.unindexedDeployment.delete(174n)
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await catalogRow('174')).toMatchObject({ status: 'live' })
  })

  it('stores arbitrary on-chain header text safely and retries trimmed metadata URIs', async () => {
    const state = createState({ round: 10n, timestamp: 1_000n, campaignIds: [175n, 176n] })
    state.headers.set(175n, campaignHeader({ id: 175n, title: 'Bad\u0000Title', metadataUri: ` ipfs://${CID_V0} ` }))
    state.headers.set(176n, campaignHeader({ id: 176n, metadataUri: 'ipfs://\u0000' }))
    const metadata = vi
      .fn<(uri: string) => Promise<MetadataFetchResult>>()
      .mockResolvedValueOnce({ status: 'unavailable' })
      .mockResolvedValue(okMetadata())
    const log = createLogger()
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await catalogRow('175')).toMatchObject({
      title: 'Bad\uFFFDTitle',
      metadata_uri: `ipfs://${CID_V0}`,
      metadata_fetched_at: null,
    })
    expect(await catalogRow('176')).toMatchObject({ metadata_uri: 'ipfs://\uFFFD' })
    expect(await catalogRow('176')).toHaveProperty('metadata_fetched_at')

    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await catalogRow('175')).toHaveProperty('metadata_fetched_at')
    expect(await cidRows('175')).toStrictEqual([
      { cid: CID_V1, kind: 'image' },
      { cid: CID_V0, kind: 'metadata' },
    ])
    expect(metadata).toHaveBeenCalledTimes(3)
  })

  it('keeps failed deleted outcomes for cap-saturated campaigns before their deadline', async () => {
    const sharedPledge = { backer: 'A' }
    const capPledges = Array.from({ length: Number(MAX_TREE_SIZE) }, () => sharedPledge)
    const state = createState({ round: 10n, timestamp: 1_000n, campaignIds: [180n, 181n] })
    state.headers.set(180n, campaignHeader({ id: 180n, status: 'failed', deleted: true, deadlineSeconds: 2_000n }))
    state.headers.set(181n, campaignHeader({ id: 181n, deadlineSeconds: 2_000n }))
    state.deleteTimestamps.set(180n, 1_500n)
    state.pledges.set(180n, capPledges)
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>().mockResolvedValue(okMetadata())
    const log = createLogger()
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await catalogRow('180')).toMatchObject({ status: 'deleted', outcome: 'failed' })

    state.round = 11n
    state.headers.set(
      181n,
      campaignHeader({ id: 181n, title: '', goalMicroAlgos: 0n, deadlineSeconds: 0n, status: 'failed', deleted: true }),
    )
    state.pledges.set(181n, capPledges)
    state.deleteTimestamps.set(181n, 1_500n)
    state.blocks.set(11n, {
      timestamp: 1_500n,
      transactions: [appCallTx('delete-181', SELECTORS.delete, 181n, [], 'delete')],
    })
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await catalogRow('181')).toMatchObject({ status: 'deleted', outcome: 'failed' })
  })

  it('leaves a deleted campaign without recovered fields or delete timing outcome null', async () => {
    const state = createState({ round: 10n, timestamp: 1_000n, campaignIds: [173n] })
    state.headers.set(173n, campaignHeader({ id: 173n }))
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>().mockResolvedValue(okMetadata())
    const log = createLogger()
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    state.round = 11n
    state.headers.set(
      173n,
      campaignHeader({ id: 173n, title: '', goalMicroAlgos: 0n, deadlineSeconds: 0n, deleted: true, status: 'failed' }),
    )
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await catalogRow('173')).toMatchObject({ status: 'deleted', outcome: null })
  })

  it('emits failed events for refund-triggered failures folded into bootstrap without re-emitting historical failures', async () => {
    const state = createState({ round: 10n, timestamp: 1_000n, campaignIds: [182n, 183n, 184n] })
    state.headers.set(182n, campaignHeader({ id: 182n, status: 'failed', deadlineSeconds: 1_500n }))
    state.headers.set(183n, campaignHeader({ id: 183n, deadlineSeconds: 900n, raisedMicroAlgos: 500n }))
    state.headers.set(184n, campaignHeader({ id: 184n, deadlineSeconds: 1_500n, n: MAX_TREE_SIZE, raisedMicroAlgos: 500n }))
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>().mockResolvedValue(okMetadata())
    const log = createLogger()
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    for (const appId of ['182', '183', '184']) expect(await eventTypes(appId)).toStrictEqual([])

    state.round = 11n
    const sharedPledge = { backer: 'A' }
    state.pledges.set(
      184n,
      Array.from({ length: Number(MAX_TREE_SIZE) }, () => sharedPledge),
    )
    state.headers.set(185n, campaignHeader({ id: 185n, status: 'failed', deadlineSeconds: 1_500n }))
    state.blocks.set(11n, {
      timestamp: 1_600n,
      transactions: [
        appCallTx('refund-182', SELECTORS.refund, 182n),
        appCallTx('refund-183', SELECTORS.refund, 183n),
        appCallTx('refund-184', SELECTORS.refund, 184n),
        createTx('create-185', 185n),
        registerTx('register-185', 185n),
        appCallTx('refund-185', SELECTORS.refund, 185n),
      ],
    })
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await eventTypes('182')).toStrictEqual(['failed', 'refunded'])
    expect(await eventTypes('183')).toStrictEqual(['refunded'])
    expect(await eventTypes('184')).toStrictEqual(['refunded'])
    expect(await eventTypes('185')).toStrictEqual(['created', 'failed', 'refunded'])
  })

  it('updates raised from the vault balance for settled non-deleted aborted campaigns', async () => {
    const state = createState({ round: 10n, timestamp: 1_000n, campaignIds: [190n] })
    state.headers.set(190n, campaignHeader({ id: 190n, status: 'failed', deadlineSeconds: 3_000n, raisedMicroAlgos: 1_000n }))
    state.abortHistory.add(190n)
    state.pledges.set(190n, [{ backer: 'A' }])
    state.vaultBalances.set(190n, 1_000n)
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>().mockResolvedValue(okMetadata())
    const log = createLogger()
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await catalogRow('190')).toMatchObject({ status: 'ended', outcome: 'aborted', raised: '1000', backer_count: 1 })

    state.round = 11n
    state.spends.set(190n, [{ position: 0 }])
    state.vaultBalances.set(190n, 400n)
    state.blocks.set(11n, {
      timestamp: 1_100n,
      transactions: [appCallTx('vault-refund-190', SELECTORS.vaultRefund, VAULT_APP_ID, [uint64Arg(190n), uint64Arg(0n)])],
    })
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await catalogRow('190')).toMatchObject({ status: 'ended', outcome: 'aborted', raised: '400', backer_count: 0 })
    expect(await eventTypes('190')).toStrictEqual(['refunded'])
  })

  it('retries when a deleted campaign header history is unavailable during bootstrap', async () => {
    const state = createState({ round: 10n, timestamp: 1_000n, campaignIds: [189n] })
    state.headers.set(
      189n,
      campaignHeader({ id: 189n, title: '', goalMicroAlgos: 0n, deadlineSeconds: 0n, deleted: true, status: 'failed' }),
    )
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>().mockResolvedValue(okMetadata())
    const log = createLogger()
    await expect(runCatalogWatcherStep(watcherDeps(state, metadata, log))).rejects.toThrow(/header unavailable/u)
    expect(await checkpoint()).toBeUndefined()
    state.headers.set(189n, campaignHeader({ id: 189n, status: 'failed', deleted: true, deadlineSeconds: 2_000n }))
    state.deleteTimestamps.set(189n, 1_500n)
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await catalogRow('189')).toMatchObject({ status: 'deleted', outcome: null })
  })

  it('fails a step when a newly created deleted campaign header history is unavailable and retries', async () => {
    const state = createState({ round: 10n, timestamp: 1_000n })
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>().mockResolvedValue(okMetadata())
    const log = createLogger()
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    state.round = 11n
    state.headers.set(
      191n,
      campaignHeader({ id: 191n, title: '', goalMicroAlgos: 0n, deadlineSeconds: 0n, deleted: true, status: 'failed' }),
    )
    state.blocks.set(11n, {
      timestamp: 1_100n,
      transactions: [createTx('create-191', 191n), registerTx('register-191', 191n)],
    })
    await expect(runCatalogWatcherStep(watcherDeps(state, metadata, log))).rejects.toThrow(/header unavailable/u)
    expect(await checkpoint()).toBe('10')
    expect(await catalogRow('191')).toBeUndefined()
    state.headers.set(191n, campaignHeader({ id: 191n, status: 'failed', deleted: true, deadlineSeconds: 2_000n }))
    state.deleteTimestamps.set(191n, 1_500n)
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await catalogRow('191')).toMatchObject({ status: 'deleted', outcome: null })
    expect(await checkpoint()).toBe('11')
  })

  it('does not emit historical funded events when a bootstrap-funded campaign is claimed later', async () => {
    const state = createState({ round: 10n, timestamp: 1_000n, campaignIds: [186n] })
    state.headers.set(186n, campaignHeader({ id: 186n, deadlineSeconds: 900n, raisedMicroAlgos: 1_000n }))
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>().mockResolvedValue(okMetadata())
    const log = createLogger()
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await catalogRow('186')).toMatchObject({ status: 'ended', outcome: 'funded' })
    state.round = 11n
    state.headers.set(186n, campaignHeader({ id: 186n, status: 'claimed', deadlineSeconds: 900n, raisedMicroAlgos: 1_000n }))
    state.blocks.set(11n, { timestamp: 1_100n, transactions: [appCallTx('claim-186', SELECTORS.claim, 186n)] })
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await catalogRow('186')).toMatchObject({ status: 'ended', outcome: 'claimed' })
    expect(await eventTypes('186')).toStrictEqual(['claimed'])
  })

  it('preserves a claimed outcome when a deleted campaign header falls back to failed', async () => {
    const state = createState({ round: 10n, timestamp: 1_000n, campaignIds: [187n, 193n] })
    state.headers.set(187n, campaignHeader({ id: 187n, status: 'claimed', deadlineSeconds: 900n, raisedMicroAlgos: 1_000n }))
    state.headers.set(193n, campaignHeader({ id: 193n, status: 'claimed', deadlineSeconds: 900n, raisedMicroAlgos: 1_000n }))
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>().mockResolvedValue(okMetadata())
    const log = createLogger()
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    state.round = 11n
    state.headers.set(187n, campaignHeader({ id: 187n, status: 'failed', deleted: true, deadlineSeconds: 900n, raisedMicroAlgos: 0n }))
    state.headers.set(
      193n,
      campaignHeader({
        id: 193n,
        title: '',
        goalMicroAlgos: 0n,
        deadlineSeconds: 0n,
        status: 'failed',
        deleted: true,
        raisedMicroAlgos: 0n,
      }),
    )
    state.blocks.set(11n, {
      timestamp: 1_100n,
      transactions: [
        appCallTx('delete-187', SELECTORS.delete, 187n, [], 'delete'),
        appCallTx('delete-193', SELECTORS.delete, 193n, [], 'delete'),
      ],
    })
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await catalogRow('187')).toMatchObject({ status: 'deleted', outcome: 'claimed', raised: '1000' })
    expect(await catalogRow('193')).toMatchObject({ status: 'deleted', outcome: 'claimed', raised: '1000' })
    expect(await eventTypes('187')).toStrictEqual(['deleted'])
    expect(await eventTypes('193')).toStrictEqual(['deleted'])
  })

  it('emits failed for a replayed refund after the checkpoint passes the deadline', async () => {
    const state = createState({ round: 10n, timestamp: 1_000n, campaignIds: [192n] })
    state.headers.set(192n, campaignHeader({ id: 192n, status: 'failed', deadlineSeconds: 1_500n }))
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>().mockResolvedValue(okMetadata())
    const log = createLogger()
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    state.round = 110n
    state.timestamp = 2_000n
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await checkpoint()).toBe('110')
    state.round = 111n
    state.blocks.set(111n, {
      timestamp: 1_600n,
      transactions: [appCallTx('refund-192', SELECTORS.refund, 192n)],
    })
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await eventTypes('192')).toStrictEqual(['failed', 'refunded'])
  })

  it('sets raised to zero when a failed campaign vault box is gone', async () => {
    const state = createState({ round: 10n, timestamp: 1_000n, campaignIds: [194n] })
    state.headers.set(194n, campaignHeader({ id: 194n, status: 'failed', deadlineSeconds: 3_000n, raisedMicroAlgos: 1_000n }))
    state.abortHistory.add(194n)
    state.vaultBalances.set(194n, 500n)
    const metadata = vi
      .fn<(uri: string) => Promise<MetadataFetchResult>>()
      .mockResolvedValueOnce({ status: 'unavailable' })
      .mockResolvedValue(okMetadata())
    const log = createLogger()
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await catalogRow('194')).toMatchObject({ status: 'ended', outcome: 'aborted', raised: '500', metadata_fetched_at: null })

    state.round = 11n
    state.vaultBalances.delete(194n)
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    expect(await catalogRow('194')).toMatchObject({ status: 'ended', outcome: 'aborted', raised: '0' })
    expect((await catalogRow('194'))?.metadata_fetched_at).toBeInstanceOf(Date)
  })

  it('resumes from a persisted checkpoint with a fresh watcher instance', async () => {
    const state = createState({ round: 10n, timestamp: 1_000n, campaignIds: [140n] })
    state.headers.set(140n, campaignHeader({ id: 140n }))
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>().mockResolvedValue(okMetadata())
    const log = createLogger()
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))
    state.round = 11n
    state.headers.set(140n, campaignHeader({ id: 140n, raisedMicroAlgos: 500n, n: 1n }))
    state.pledges.set(140n, [{ backer: 'A' }])
    state.blocks.set(11n, { timestamp: 1_001n, transactions: [appCallTx('pledge-140', SELECTORS.pledge, 140n)] })
    const restartedState = state
    const deps: CatalogWatcherDeps = {
      pool: testPool(),
      chain: createChain(restartedState),
      registryAppId: REGISTRY_APP_ID,
      vaultAppId: VAULT_APP_ID,
      metadata: vi.fn<(uri: string) => Promise<MetadataFetchResult>>().mockResolvedValue(okMetadata()),
      log: createLogger(),
    }
    await expect(runCatalogWatcherStep(deps)).resolves.toStrictEqual({
      bootstrapped: false,
      rounds: 1,
      campaigns: 1,
      checkpointRound: '11',
      indexerRound: '11',
      lockSkipped: false,
    })
    expect(await catalogRow('140')).toMatchObject({ raised: '500', backer_count: 1 })
    expect(await checkpoint()).toBe('11')
  })

  it('skips when another process holds the watcher lock and never moves the checkpoint backwards', async () => {
    const state = createState({ round: 10n })
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>().mockResolvedValue(okMetadata())
    const log = createLogger()
    await runCatalogWatcherStep(watcherDeps(state, metadata, log))

    const client = await testPool().connect()
    try {
      await client.query("SELECT pg_advisory_lock(hashtextextended('kasakame_catalog_watcher', 0))")
      state.round = 11n
      await expect(runCatalogWatcherStep(watcherDeps(state, metadata, log))).resolves.toStrictEqual({
        bootstrapped: false,
        rounds: 0,
        campaigns: 0,
        checkpointRound: null,
        indexerRound: null,
        lockSkipped: true,
      })
      expect(await checkpoint()).toBe('10')
    } finally {
      await client.query("SELECT pg_advisory_unlock(hashtextextended('kasakame_catalog_watcher', 0))")
      client.release()
    }

    const releaseClient = await testPool().connect()
    try {
      await saveCheckpoint(releaseClient, 5n)
    } finally {
      releaseClient.release()
    }
    expect(await checkpoint()).toBe('10')
  })

  it('destroys the lock connection when the lock query fails', async () => {
    const release = vi.fn<(error?: Error | boolean) => void>()
    const query = vi.fn<() => Promise<unknown>>().mockRejectedValueOnce(new Error('lock failed'))
    // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion, no-restricted-syntax -- minimal pool stub for the lock failure path
    const pool = { connect: () => Promise.resolve({ query, release }) } as unknown as Pool
    await expect(withWatcherLock(pool, () => Promise.resolve('ok'))).rejects.toThrow(/lock failed/u)
    expect(release).toHaveBeenCalledWith(true)
  })

  it('destroys the lock connection when unlocking fails', async () => {
    const release = vi.fn<(error?: Error | boolean) => void>()
    const query = vi
      .fn<() => Promise<unknown>>()
      .mockResolvedValueOnce({ rows: [{ locked: true }] })
      .mockRejectedValueOnce(new Error('unlock failed'))
    // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion, no-restricted-syntax -- minimal pool stub for the unlock failure path
    const pool = { connect: () => Promise.resolve({ query, release }) } as unknown as Pool
    await expect(withWatcherLock(pool, () => Promise.resolve('ok'))).resolves.toBe('ok')
    expect(release).toHaveBeenCalledWith(true)
  })

  it('stops a step when its abort signal fires', async () => {
    const state = createState({ round: 10n })
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>()
    const deps = { ...watcherDeps(state, metadata), signal: AbortSignal.abort() }
    await expect(runCatalogWatcherStep(deps)).rejects.toThrow(/catalog watcher aborted/u)
  })

  it('aborts an in-flight metadata fetch when the watcher stops', async () => {
    const state = createState({ round: 10n, campaignIds: [120n] })
    state.headers.set(120n, campaignHeader({ id: 120n }))
    const signals: (AbortSignal | undefined)[] = []
    const metadata = vi.fn<(uri: string, signal?: AbortSignal) => Promise<MetadataFetchResult>>((_uri, signal) => {
      signals.push(signal)
      return new Promise((resolve) => {
        signal?.addEventListener(
          'abort',
          () => {
            resolve({ status: 'unavailable' })
          },
          { once: true },
        )
      })
    })
    const log = createLogger()
    const stop = startCatalogWatcher(watcherDeps(state, metadata, log), 1_000)
    for (let attempt = 0; attempt < 100 && metadata.mock.calls.length === 0; attempt += 1) {
      await delay(5)
    }
    await stop()
    expect(signals[0]).toBeInstanceOf(AbortSignal)
    expect(metadata).toHaveBeenCalledTimes(1)
    expect(await checkpoint()).toBeUndefined()
  })

  it('reports checkpoint, indexer lag, and catalog counts for heartbeats', async () => {
    const state = createState({ round: 10n })
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>()
    const deps = watcherDeps(state, metadata)
    await expect(readWatcherStatus(deps)).resolves.toStrictEqual({
      checkpointRound: null,
      indexerRound: '10',
      lag: null,
      live: 0,
      metadataPending: 0,
    })

    const client = await testPool().connect()
    try {
      await saveCheckpoint(client, 15n)
    } finally {
      client.release()
    }
    await testPool().query(
      `INSERT INTO campaign_catalog
         (app_id, creator, title, metadata_uri, goal, deadline, status, outcome, metadata_fetched_at)
       VALUES
         ('1', 'CREATOR', 'Live pending', $1, 1000, 2000, 'live', NULL, NULL),
         ('2', 'CREATOR', 'Live fetched', $1, 1000, 2000, 'live', NULL, now()),
         ('3', 'CREATOR', 'Live external', 'https://example.com/meta.json', 1000, 2000, 'live', NULL, NULL),
         ('4', 'CREATOR', 'Ended pending', $1, 1000, 2000, 'ended', 'funded', NULL)`,
      [`ipfs://${CID_V0}`],
    )

    state.round = 20n
    await expect(readWatcherStatus(deps)).resolves.toStrictEqual({
      checkpointRound: '15',
      indexerRound: '20',
      lag: '5',
      live: 3,
      metadataPending: 2,
    })

    state.round = 12n
    await expect(readWatcherStatus(deps)).resolves.toStrictEqual({
      checkpointRound: '15',
      indexerRound: '12',
      lag: '0',
      live: 3,
      metadataPending: 2,
    })
  })

  it('defaults catalog counts when the aggregate returns no row', async () => {
    const query = vi.fn<() => Promise<{ rows: [] }>>().mockResolvedValue({ rows: [] })
    // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion, no-restricted-syntax -- minimal pool stub for the empty aggregate row
    const pool = { query } as unknown as Pool

    await expect(getCatalogCounts(pool)).resolves.toStrictEqual({ live: 0, metadataPending: 0 })
  })

  it('redacts sensitive watcher log strings through Pino', async () => {
    const lines: string[] = []
    const stream = new Writable({
      write(chunk: Buffer, _encoding, callback) {
        lines.push(chunk.toString())
        callback()
      },
    })
    const log = createPinoLogger('debug', stream)
    const state = createState({ round: 10n, campaignIds: [42n] })
    state.headers.set(42n, campaignHeader({ id: 42n, metadataUri: 'ipfs://token=metadata-secret' }))
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>().mockResolvedValue({ status: 'unavailable' })

    await runCatalogWatcherStep(watcherDeps(state, metadata, log))

    const output = lines.join('')
    expect(output).toContain('catalog metadata unavailable; will retry')
    expect(output).toContain('catalog campaign refreshed')
    expect(output).not.toContain('metadata-secret')
    expect(output).toContain('[Redacted]')
  })
})

describe('catalog watcher loop', () => {
  it('backs off consecutive failures, keeps last progress, and resets after a successful step', async () => {
    const log = createLogger()
    const controller = new AbortController()
    const firstError = new Error('boom-1')
    const secondError = new Error('boom-2')
    const thirdError = new Error('boom-3')
    const readStatus = vi.fn<() => Promise<WatcherStatus>>().mockResolvedValue(watcherStatus())
    let calls = 0
    await runCatalogWatcherLoop({
      runStep: () => {
        calls += 1
        if (calls === 1) return Promise.reject(firstError)
        if (calls === 2) return Promise.reject(secondError)
        if (calls === 3) return Promise.resolve(stepResult({ checkpointRound: '10', indexerRound: '12' }))
        if (calls === 4) return Promise.reject(thirdError)
        controller.abort()
        return Promise.reject(new Error('stopped'))
      },
      readStatus,
      pollIntervalMs: 1,
      heartbeatIntervalMs: 60_000,
      signal: controller.signal,
      log,
    })
    expect(calls).toBe(5)
    expect(readStatus).not.toHaveBeenCalled()
    expect(log.error).toHaveBeenCalledTimes(3)
    expect(log.error).toHaveBeenNthCalledWith(
      1,
      {
        err: firstError,
        consecutiveFailures: 1,
        retryInMs: 1,
        checkpointRound: null,
        indexerRound: null,
        lag: null,
        ...zeroCounts(),
      },
      'catalog watcher step failed',
    )
    expect(log.error).toHaveBeenNthCalledWith(
      2,
      {
        err: secondError,
        consecutiveFailures: 2,
        retryInMs: 2,
        checkpointRound: null,
        indexerRound: null,
        lag: null,
        ...zeroCounts(),
      },
      'catalog watcher step failed',
    )
    expect(log.error).toHaveBeenNthCalledWith(
      3,
      {
        err: thirdError,
        consecutiveFailures: 1,
        retryInMs: 1,
        checkpointRound: '10',
        indexerRound: '12',
        lag: '2',
        ...zeroCounts(),
      },
      'catalog watcher step failed',
    )
  })

  it('logs per-attempt request counts and reports recent counts on heartbeats', async () => {
    const log = createLogger()
    const controller = new AbortController()
    const status = watcherStatus({ checkpointRound: '11', indexerRound: '11', lag: '0', live: 2, metadataPending: 1 })
    const failure = new Error('boom')
    const readStatus = vi.fn<(counts: WatcherRequestCounts) => Promise<WatcherStatus>>().mockImplementation((counts) => {
      counts.indexerHealthChecks += 1
      return Promise.resolve(status)
    })
    let calls = 0
    await runCatalogWatcherLoop({
      runStep: (counts) => {
        calls += 1
        if (calls === 1) {
          counts.indexerHealthChecks += 1
          counts.sdkHeaderReads += 2
          return Promise.resolve(stepResult({ rounds: 1, checkpointRound: '11', indexerRound: '11' }))
        }
        if (calls === 2) {
          counts.indexerTxSearchPages += 3
          return Promise.reject(failure)
        }
        if (calls === 3) {
          counts.sdkPledgeReads += 1
          return Promise.resolve(stepResult({ rounds: 1, checkpointRound: '11', indexerRound: '11' }))
        }
        controller.abort()
        return Promise.reject(new Error('stopped'))
      },
      readStatus,
      pollIntervalMs: 1,
      heartbeatIntervalMs: 0,
      signal: controller.signal,
      log,
    })
    expect(readStatus).toHaveBeenCalledTimes(2)
    expect(log.info).toHaveBeenCalledTimes(4)
    expect(log.info).toHaveBeenNthCalledWith(
      1,
      {
        rounds: 1,
        campaigns: 0,
        checkpointRound: '11',
        indexerRound: '11',
        lag: '0',
        ...zeroCounts({ indexerHealthChecks: 1, sdkHeaderReads: 2 }),
      },
      'catalog watcher step completed',
    )
    expect(log.info).toHaveBeenNthCalledWith(
      2,
      { ...status, ...zeroCounts({ indexerHealthChecks: 2, sdkHeaderReads: 2 }) },
      'catalog watcher heartbeat',
    )
    expect(log.error).toHaveBeenCalledWith(
      {
        err: failure,
        consecutiveFailures: 1,
        retryInMs: 1,
        checkpointRound: '11',
        indexerRound: '11',
        lag: '0',
        ...zeroCounts({ indexerTxSearchPages: 3 }),
      },
      'catalog watcher step failed',
    )
    expect(log.info).toHaveBeenNthCalledWith(
      3,
      {
        rounds: 1,
        campaigns: 0,
        checkpointRound: '11',
        indexerRound: '11',
        lag: '0',
        ...zeroCounts({ sdkPledgeReads: 1 }),
      },
      'catalog watcher step completed',
    )
    expect(log.info).toHaveBeenNthCalledWith(
      4,
      { ...status, ...zeroCounts({ indexerHealthChecks: 1, indexerTxSearchPages: 3, sdkPledgeReads: 1 }) },
      'catalog watcher heartbeat',
    )
  })

  it('caps exponential backoff at fifteen minutes', () => {
    expect(watcherRetryDelayMs(60_000, 1)).toBe(60_000)
    expect(watcherRetryDelayMs(60_000, 2)).toBe(120_000)
    expect(watcherRetryDelayMs(60_000, 5)).toBe(900_000)
    expect(watcherRetryDelayMs(60_000, 50)).toBe(900_000)
  })

  it('skips heartbeats while failures are active and resumes after success', async () => {
    const log = createLogger()
    const controller = new AbortController()
    const readStatus = vi.fn<() => Promise<WatcherStatus>>().mockResolvedValue(watcherStatus())
    let calls = 0
    await runCatalogWatcherLoop({
      runStep: () => {
        calls += 1
        if (calls <= 2) return Promise.reject(new Error(`boom-${calls.toString()}`))
        if (calls === 3) return Promise.resolve(stepResult())
        controller.abort()
        return Promise.reject(new Error('stopped'))
      },
      readStatus,
      pollIntervalMs: 1,
      heartbeatIntervalMs: 0,
      signal: controller.signal,
      log,
    })
    expect(calls).toBe(4)
    expect(readStatus).toHaveBeenCalledTimes(1)
    expect(log.warn).not.toHaveBeenCalled()
  })

  it('returns quietly when a failing step aborts the loop', async () => {
    const log = createLogger()
    const controller = new AbortController()
    let calls = 0
    await runCatalogWatcherLoop({
      runStep: () => {
        calls += 1
        controller.abort()
        return Promise.reject(new Error('stopped'))
      },
      readStatus: () => Promise.resolve(watcherStatus()),
      pollIntervalMs: 1,
      heartbeatIntervalMs: 60_000,
      signal: controller.signal,
      log,
    })
    expect(calls).toBe(1)
    expect(log.error).not.toHaveBeenCalled()
  })

  it('logs active steps and idle polls at the right levels without duplicating bootstrap', async () => {
    const log = createLogger()
    const controller = new AbortController()
    const results: WatcherStepResult[] = [
      stepResult({ bootstrapped: true }),
      stepResult({ rounds: 2, campaigns: 1, checkpointRound: '12', indexerRound: '15' }),
      stepResult({ campaigns: 2, checkpointRound: '15', indexerRound: '15' }),
      stepResult({ checkpointRound: '15', indexerRound: '15' }),
    ]
    let calls = 0
    await runCatalogWatcherLoop({
      runStep: () => {
        const result = results[calls]
        calls += 1
        if (result === undefined) {
          controller.abort()
          return Promise.reject(new Error('stopped'))
        }
        return Promise.resolve(result)
      },
      readStatus: () => Promise.resolve(watcherStatus()),
      pollIntervalMs: 1,
      heartbeatIntervalMs: 60_000,
      signal: controller.signal,
      log,
    })
    expect(calls).toBe(5)
    expect(log.info).toHaveBeenCalledTimes(3)
    expect(log.info).toHaveBeenNthCalledWith(
      1,
      { rounds: 0, campaigns: 0, checkpointRound: '10', indexerRound: '10', lag: '0', ...zeroCounts() },
      'catalog watcher step completed',
    )
    expect(log.info).toHaveBeenNthCalledWith(
      2,
      { rounds: 2, campaigns: 1, checkpointRound: '12', indexerRound: '15', lag: '3', ...zeroCounts() },
      'catalog watcher step completed',
    )
    expect(log.info).toHaveBeenNthCalledWith(
      3,
      { rounds: 0, campaigns: 2, checkpointRound: '15', indexerRound: '15', lag: '0', ...zeroCounts() },
      'catalog watcher step completed',
    )
    expect(log.debug).toHaveBeenCalledWith(
      { checkpointRound: '15', indexerRound: '15', lag: '0', ...zeroCounts() },
      'catalog watcher step idle',
    )
  })

  it('logs advisory lock skips distinctly and notes when the lock is acquired', async () => {
    const log = createLogger()
    const controller = new AbortController()
    const results: WatcherStepResult[] = [
      stepResult({ lockSkipped: true, checkpointRound: null, indexerRound: null }),
      stepResult({ lockSkipped: true, checkpointRound: null, indexerRound: null }),
      stepResult(),
    ]
    let calls = 0
    await runCatalogWatcherLoop({
      runStep: () => {
        const result = results[calls]
        calls += 1
        if (result === undefined) {
          controller.abort()
          return Promise.reject(new Error('stopped'))
        }
        return Promise.resolve(result)
      },
      readStatus: () => Promise.resolve(watcherStatus()),
      pollIntervalMs: 1,
      heartbeatIntervalMs: 60_000,
      signal: controller.signal,
      log,
    })
    expect(log.warn).toHaveBeenCalledWith({ retryInMs: 1 }, 'catalog watcher step skipped; advisory lock held')
    expect(log.debug).toHaveBeenCalledWith({ skippedPolls: 2, retryInMs: 1 }, 'catalog watcher step skipped; advisory lock still held')
    expect(log.debug).toHaveBeenCalledWith(
      { checkpointRound: '10', indexerRound: '10', lag: '0', ...zeroCounts() },
      'catalog watcher step idle',
    )
    expect(log.info).toHaveBeenCalledWith({ skippedPolls: 2 }, 'catalog watcher lock acquired')
  })

  it('logs periodic heartbeats with progress and catalog counts', async () => {
    const log = createLogger()
    const controller = new AbortController()
    const status = watcherStatus({ checkpointRound: '10', indexerRound: '14', lag: '4', live: 5, metadataPending: 2 })
    const readStatus = vi.fn<() => Promise<WatcherStatus>>().mockImplementation(() => {
      controller.abort()
      return Promise.resolve(status)
    })
    await runCatalogWatcherLoop({
      runStep: () => Promise.resolve(stepResult()),
      readStatus,
      pollIntervalMs: 1,
      heartbeatIntervalMs: 0,
      signal: controller.signal,
      log,
    })
    expect(readStatus).toHaveBeenCalledTimes(1)
    expect(log.info).toHaveBeenCalledWith({ ...status, ...zeroCounts() }, 'catalog watcher heartbeat')
    expect(log.warn).not.toHaveBeenCalled()
  })

  it('logs heartbeat failures and continues polling', async () => {
    const log = createLogger()
    const controller = new AbortController()
    const failure = new Error('status down')
    const readStatus = vi.fn<() => Promise<WatcherStatus>>().mockRejectedValue(failure)
    let calls = 0
    await runCatalogWatcherLoop({
      runStep: () => {
        calls += 1
        if (calls === 2) controller.abort()
        return Promise.resolve(stepResult())
      },
      readStatus,
      pollIntervalMs: 1,
      heartbeatIntervalMs: 0,
      signal: controller.signal,
      log,
    })
    expect(calls).toBe(2)
    expect(log.warn).toHaveBeenCalledWith({ err: failure, heartbeatIntervalMs: 0 }, 'catalog watcher heartbeat failed')
    expect(log.error).not.toHaveBeenCalled()
  })

  it('stops when aborted while waiting for the next poll', async () => {
    const log = createLogger()
    const controller = new AbortController()
    let calls = 0
    const loop = runCatalogWatcherLoop({
      runStep: () => {
        calls += 1
        return Promise.resolve(stepResult())
      },
      readStatus: () => Promise.resolve(watcherStatus()),
      pollIntervalMs: 1_000,
      heartbeatIntervalMs: 60_000,
      signal: controller.signal,
      log,
    })
    await delay(5)
    controller.abort()
    await loop
    expect(calls).toBe(1)
  })

  it('starts and stops the watcher through its public wrapper', async () => {
    const state = createState({ round: 10n })
    const metadata = vi.fn<(uri: string) => Promise<MetadataFetchResult>>()
    const log = createLogger()
    const stop = startCatalogWatcher(watcherDeps(state, metadata, log), 1, 0)
    for (let attempt = 0; attempt < 100; attempt += 1) {
      if (log.info.mock.calls.some(([, message]) => message === 'catalog watcher heartbeat')) break
      await delay(5)
    }
    await stop()
    expect(await checkpoint()).toBe('10')
    expect(log.info).toHaveBeenCalledWith(
      {
        checkpointRound: '10',
        indexerRound: '10',
        lag: '0',
        live: 0,
        metadataPending: 0,
        ...zeroCounts({ indexerHealthChecks: 2, indexerBlockTimestampReads: 1 }),
      },
      'catalog watcher heartbeat',
    )
  })
})

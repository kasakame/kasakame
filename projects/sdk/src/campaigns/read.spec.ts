import { REGISTRY_BOX_PREFIX } from '@kasakame/constants'
import algosdk from 'algosdk'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { VAULT_BOX_STATUS } from '../chain/vault.js'
import { getSdkConfig } from '../runtime/config.js'
import { setSdkLogger } from '../runtime/log.js'
import { campaignApp, kv, tealUint } from '../test/campaigns.js'
import type { TransactionQuery } from '../test/chain.js'
import { algodApplication, fakeAlgorand, missingApplication, transactionSearch } from '../test/chain.js'
import { loggerMock } from '../test/logger.js'
import { configureTestSdk } from '../test/sdk.js'
import { campaignBoxValueMock, vaultBox } from '../transactions/test-fixtures.js'
import { clearCachedCampaigns, fetchCampaign, fetchMyPledgeTotal, getCachedCampaigns, listCampaigns } from './index.js'

const algodMock = vi.hoisted(() => ({
  getApplicationByID: vi.fn<(id: bigint) => unknown>(),
}))

const indexerMock = vi.hoisted(() => ({
  lookupApplications: vi.fn<(id: bigint) => unknown>(),
  searchForApplications: vi.fn<(...args: unknown[]) => unknown>(),
  searchForApplicationBoxes: vi.fn<(...args: unknown[]) => unknown>(),
  searchForTransactions: vi.fn<(...args: unknown[]) => unknown>(),
}))

const CAMPAIGN_ID = 42n
const OTHER_CAMPAIGN_ID = 44n
const loadMyLeavesMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => unknown>())

// Boundary: list aggregation is tested with a stubbed leaf reader; replay is covered in claim-tree specs.
vi.mock('../claim-tree/indexer/load.js', async () => {
  const actual = await vi.importActual('../claim-tree/indexer/load.js')
  return { ...actual, loadMyLeaves: (...args: unknown[]) => loadMyLeavesMock(...args) }
})

const ZERO_ADDRESS = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAY5HFKQ'

// A chainable indexer builder for lookup endpoints.
function lookupBuilder(response: unknown, throws = false): unknown {
  const builder = {
    assetId: () => builder,
    includeAll: () => builder,
    do: () => (throws ? Promise.reject(new Error('not found')) : Promise.resolve(response)),
  }
  return builder
}

function rejectingBuilder(reason: unknown): unknown {
  // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- a non-Error rejection exercises the stringified log path
  const builder = { includeAll: () => builder, do: () => Promise.reject(reason) }
  return builder
}

const searchQueries: TransactionQuery[] = []

function mockAlgodApp(app: unknown): void {
  algodMock.getApplicationByID.mockImplementation(() => algodApplication(app))
}

function mockAlgodApps(app: (id: bigint) => unknown): void {
  algodMock.getApplicationByID.mockImplementation((id: bigint) => algodApplication(app(id)))
}

function searchBuilder(getApplications: () => algosdk.indexerModels.Application[]): unknown {
  return {
    limit: () => searchBuilder(getApplications),
    do: () => ({ applications: getApplications() }),
  }
}

function boxSearchBuilder(getBoxes: () => { name: Uint8Array }[]): unknown {
  return {
    limit: () => boxSearchBuilder(getBoxes),
    nextToken: () => boxSearchBuilder(getBoxes),
    do: () => ({ boxes: getBoxes(), nextToken: undefined }),
  }
}

/**
 * A Registry registration box name: 'r' + the 8-byte big-endian app id.
 *
 * @param appId The campaign app id to encode.
 * @returns The 9-byte box name.
 */
function registrationBoxName(appId: bigint): Uint8Array {
  const name = new Uint8Array(9)
  name[0] = REGISTRY_BOX_PREFIX.charCodeAt(0)
  let value = appId
  for (let i = 8; i >= 1; i--) {
    name[i] = Number(value & 0xffn)
    value >>= 8n
  }
  return name
}

/**
 * Ascending campaign app ids for a list fixture.
 *
 * @param count How many ids to generate.
 * @returns The ids.
 */
function registeredIds(count: number): bigint[] {
  return Array.from({ length: count }, (_, index) => 100n + BigInt(index))
}

/**
 * Point the Registry box and lookup mocks at the given campaign ids.
 *
 * @param ids Registered ids.
 * @param app Campaign fixture for one id; defaults to an open campaign.
 */
function mockRegistry(ids: readonly bigint[], app: (id: bigint) => algosdk.indexerModels.Application = (id) => campaignApp({ id })): void {
  indexerMock.searchForApplicationBoxes.mockImplementation(() =>
    boxSearchBuilder(() => ids.map((id) => ({ name: registrationBoxName(id) }))),
  )
  mockAlgodApps(app)
}

beforeEach(() => {
  clearCachedCampaigns()
  campaignBoxValueMock.mockResolvedValue(undefined)
  algodMock.getApplicationByID.mockReset()
  algodMock.getApplicationByID.mockImplementation(() => ({ do: () => Promise.reject(missingApplication()) }))
  indexerMock.searchForTransactions.mockReset()
  searchQueries.length = 0
  indexerMock.searchForTransactions.mockImplementation(() => transactionSearch(() => ({ transactions: [] }), searchQueries))
  configureTestSdk({
    algorand: fakeAlgorand({
      algod: { getApplicationByID: algodMock.getApplicationByID },
      indexer: indexerMock,
    }),
  })
})

describe('cached base list', () => {
  it('stores the listed campaigns for instant paint', async () => {
    indexerMock.searchForApplicationBoxes.mockImplementation(() => boxSearchBuilder(() => [{ name: registrationBoxName(CAMPAIGN_ID) }]))
    mockAlgodApp(campaignApp({ id: CAMPAIGN_ID }))

    await listCampaigns()
    expect(getCachedCampaigns()?.campaigns.map((c) => c.id)).toStrictEqual([CAMPAIGN_ID])
  })

  it('keeps the viewer pledge out of the shared cache', async () => {
    configureTestSdk({ algorand: fakeAlgorand({ indexer: indexerMock }), registryAppId: 0n })
    indexerMock.searchForApplications.mockImplementation(() => searchBuilder(() => [campaignApp({ id: CAMPAIGN_ID })]))
    loadMyLeavesMock.mockResolvedValue([{ position: 0, amount: 250_000n, txidHex: 'aa' }])

    const result = await listCampaigns('ADDRESS')

    expect(result.campaigns[0]?.myPledgeMicroAlgos).toBe(250_000n)
    expect(getCachedCampaigns()?.campaigns[0]?.myPledgeMicroAlgos).toBeUndefined()
  })

  it('clears the cached list', async () => {
    indexerMock.searchForApplicationBoxes.mockImplementation(() => boxSearchBuilder(() => [{ name: registrationBoxName(CAMPAIGN_ID) }]))
    mockAlgodApp(campaignApp({ id: CAMPAIGN_ID }))

    await listCampaigns()
    clearCachedCampaigns()
    expect(getCachedCampaigns()).toBeUndefined()
  })
})

describe('fetchMyPledgeTotal', () => {
  it('sums the viewer’s live leaves', async () => {
    const { debug } = loggerMock
    setSdkLogger(loggerMock)
    loadMyLeavesMock.mockResolvedValue([
      { position: 0, amount: 600_000n, txidHex: 'aa' },
      { position: 2, amount: 400_000n, txidHex: 'bb' },
    ])
    expect(await fetchMyPledgeTotal(CAMPAIGN_ID, 'ADDRESS')).toBe(1_000_000n)
    expect(loadMyLeavesMock).toHaveBeenCalledWith(CAMPAIGN_ID, 'ADDRESS', {})
    const readLog = debug.mock.calls.find(([event]) => event === 'pledge.read')?.[1]
    expect(readLog).toMatchObject({ appId: '42', hasPledge: true, amount: '1000000' })
    expect(readLog?.durationMs).toStrictEqual(expect.any(Number))
  })

  it('returns zero when the viewer has no live leaves', async () => {
    const { debug } = loggerMock
    setSdkLogger(loggerMock)
    loadMyLeavesMock.mockResolvedValue([])
    expect(await fetchMyPledgeTotal(CAMPAIGN_ID, 'ADDRESS')).toBe(0n)
    const readLog = debug.mock.calls.find(([event]) => event === 'pledge.read')?.[1]
    expect(readLog).toMatchObject({ appId: '42', hasPledge: false, amount: '0' })
    expect(readLog?.durationMs).toStrictEqual(expect.any(Number))
  })
})

describe('listCampaigns', () => {
  it('lists registered campaigns by direct lookup without scanning', async () => {
    indexerMock.searchForApplicationBoxes.mockImplementation(() => boxSearchBuilder(() => [{ name: registrationBoxName(CAMPAIGN_ID) }]))
    mockAlgodApp(campaignApp({ id: CAMPAIGN_ID }))

    const { campaigns, truncated } = await listCampaigns()
    expect(campaigns.map((c) => c.id)).toStrictEqual([CAMPAIGN_ID])
    expect(truncated).toBe(false)
    expect(algodMock.getApplicationByID).toHaveBeenCalledWith(CAMPAIGN_ID)
    expect(indexerMock.lookupApplications).not.toHaveBeenCalled()
    expect(indexerMock.searchForApplications).not.toHaveBeenCalled()
  })

  it('skips deleted campaigns', async () => {
    const deleted = new algosdk.indexerModels.Application({
      id: OTHER_CAMPAIGN_ID,
      deleted: true,
      params: new algosdk.indexerModels.ApplicationParams({
        approvalProgram: new Uint8Array(),
        clearStateProgram: new Uint8Array(),
      }),
    })
    indexerMock.searchForApplicationBoxes.mockImplementation(() =>
      boxSearchBuilder(() => [{ name: registrationBoxName(OTHER_CAMPAIGN_ID) }]),
    )
    indexerMock.lookupApplications.mockImplementation(() => lookupBuilder({ application: deleted }))

    expect((await listCampaigns()).campaigns).toStrictEqual([])
  })

  it('attaches the viewer pledge to live registered campaigns', async () => {
    indexerMock.searchForApplicationBoxes.mockImplementation(() => boxSearchBuilder(() => [{ name: registrationBoxName(CAMPAIGN_ID) }]))
    mockAlgodApp(campaignApp({ id: CAMPAIGN_ID }))
    loadMyLeavesMock.mockResolvedValue([{ position: 0, amount: 250_000n, txidHex: 'aa' }])

    const { campaigns } = await listCampaigns('ADDRESS')

    expect(campaigns[0]?.myPledgeMicroAlgos).toBe(250_000n)
    expect(loadMyLeavesMock).toHaveBeenCalledWith(CAMPAIGN_ID, 'ADDRESS', { vaultFallback: false })
  })

  it('does not replay pledges for deleted campaigns in a viewer list', async () => {
    const deleted = new algosdk.indexerModels.Application({
      id: OTHER_CAMPAIGN_ID,
      deleted: true,
      params: new algosdk.indexerModels.ApplicationParams({
        approvalProgram: new Uint8Array(),
        clearStateProgram: new Uint8Array(),
      }),
    })
    indexerMock.searchForApplicationBoxes.mockImplementation(() =>
      boxSearchBuilder(() => [{ name: registrationBoxName(OTHER_CAMPAIGN_ID) }]),
    )
    indexerMock.lookupApplications.mockImplementation(() => lookupBuilder({ application: deleted }))
    loadMyLeavesMock.mockResolvedValue([{ position: 0, amount: 250_000n, txidHex: 'aa' }])

    const { campaigns } = await listCampaigns('ADDRESS')

    expect(campaigns).toStrictEqual([])
    expect(loadMyLeavesMock).not.toHaveBeenCalled()
  })

  it('keeps readable campaigns when one registered lookup fails', async () => {
    const { debug } = loggerMock
    setSdkLogger(loggerMock)
    indexerMock.searchForApplicationBoxes.mockImplementation(() =>
      boxSearchBuilder(() => [{ name: registrationBoxName(CAMPAIGN_ID) }, { name: registrationBoxName(43n) }]),
    )
    indexerMock.lookupApplications.mockImplementation((id: bigint) =>
      id === 43n ? lookupBuilder({}, true) : lookupBuilder({ application: campaignApp({ id }) }),
    )

    const { campaigns } = await listCampaigns()
    expect(campaigns.map((campaign) => campaign.id)).toStrictEqual([CAMPAIGN_ID])
    expect(debug).toHaveBeenCalledWith('campaign.read.skipped', { appId: '43', reason: 'lookup' })
    const list = debug.mock.calls.find(([event]) => event === 'campaigns.list')?.[1]
    expect(list).toMatchObject({ registryAppId: '1001', registeredCount: 2, returnedCount: 1, failedCount: 0 })
    expect(list?.durationMs).toStrictEqual(expect.any(Number))
  })

  it('logs a non-Error lookup failure and skips a missing application', async () => {
    const { error } = loggerMock
    setSdkLogger(loggerMock)
    indexerMock.searchForApplicationBoxes.mockImplementation(() =>
      boxSearchBuilder(() => [{ name: registrationBoxName(OTHER_CAMPAIGN_ID) }, { name: registrationBoxName(45n) }]),
    )
    indexerMock.lookupApplications.mockImplementation((id) => (id === 45n ? rejectingBuilder('offline') : lookupBuilder({})))

    const { campaigns, failures } = await listCampaigns()
    expect(campaigns).toStrictEqual([])
    expect(failures).toStrictEqual([{ appId: 45n, type: 'unknown' }])
    expect(error).toHaveBeenCalledWith(
      'campaign.read.failed',
      expect.objectContaining({
        appId: '45',
        error: { type: 'unknown', message: 'offline', name: 'SdkError' },
      }),
    )
  })

  it('keeps the classified code of a failed registered read', async () => {
    indexerMock.searchForApplicationBoxes.mockImplementation(() => boxSearchBuilder(() => [{ name: registrationBoxName(46n) }]))
    indexerMock.lookupApplications.mockImplementation(() =>
      rejectingBuilder(new Error('transaction rejected: amount must be greater than zero')),
    )

    const { failures } = await listCampaigns()
    expect(failures).toStrictEqual([{ appId: 46n, type: 'contract', code: 'amount-must-be-greater-than-zero' }])
  })

  it('falls back to the full scan without a registry', async () => {
    configureTestSdk({ algorand: fakeAlgorand({ indexer: indexerMock }), registryAppId: 0n })
    const official = campaignApp({ id: CAMPAIGN_ID })
    const unrelated = new algosdk.indexerModels.Application({
      id: OTHER_CAMPAIGN_ID,
      params: new algosdk.indexerModels.ApplicationParams({
        approvalProgram: new Uint8Array(),
        clearStateProgram: new Uint8Array(),
        globalState: [kv('nope', tealUint(1n))],
      }),
    })
    indexerMock.searchForApplications.mockImplementation(() => searchBuilder(() => [official, unrelated]))

    const { campaigns } = await listCampaigns()
    expect(campaigns.map((c) => c.id)).toStrictEqual([CAMPAIGN_ID])
    expect(indexerMock.searchForApplicationBoxes).not.toHaveBeenCalled()
  })

  it('follows application scan pages without a registry', async () => {
    configureTestSdk({ algorand: fakeAlgorand({ indexer: indexerMock }), registryAppId: 0n })
    const pages = [{ applications: [campaignApp({ id: CAMPAIGN_ID })], nextToken: 't' }, { applications: [campaignApp({ id: 43n })] }]
    indexerMock.searchForApplications.mockImplementation(() => ({
      limit: () => ({
        nextToken: () => ({
          do: () => Promise.resolve(pages.shift() ?? { applications: [] }),
        }),
        do: () => Promise.resolve(pages.shift() ?? { applications: [] }),
      }),
    }))

    const { campaigns } = await listCampaigns()
    expect(campaigns.map((c) => c.id)).toStrictEqual([CAMPAIGN_ID, 43n])
  })

  it('throws campaign-not-found when the indexer reports not found', async () => {
    const { debug } = loggerMock
    setSdkLogger(loggerMock)
    indexerMock.lookupApplications.mockImplementation(() => rejectingBuilder(new Error('application 44 not found')))

    await expect(fetchCampaign(OTHER_CAMPAIGN_ID, 3_000n)).rejects.toMatchObject({
      type: 'lookup',
      code: 'campaign-not-found',
      operation: 'fetchCampaign',
      appId: OTHER_CAMPAIGN_ID,
    })
    expect(algodMock.getApplicationByID).toHaveBeenCalledWith(OTHER_CAMPAIGN_ID)
    expect(indexerMock.lookupApplications).toHaveBeenCalledWith(OTHER_CAMPAIGN_ID)
    expect(debug).toHaveBeenCalledWith('campaign.read.skipped', { appId: '44', reason: 'lookup' })
  })

  it('throws campaign-not-indexed for a missing application and logs the skip', async () => {
    const { debug } = loggerMock
    setSdkLogger(loggerMock)
    indexerMock.lookupApplications.mockImplementation(() => lookupBuilder({}))

    await expect(fetchCampaign(OTHER_CAMPAIGN_ID, 3_000n)).rejects.toMatchObject({
      type: 'lookup',
      code: 'campaign-not-indexed',
      operation: 'fetchCampaign',
      appId: OTHER_CAMPAIGN_ID,
    })
    expect(algodMock.getApplicationByID).toHaveBeenCalledWith(OTHER_CAMPAIGN_ID)
    expect(debug).toHaveBeenCalledWith('campaign.read.skipped', { appId: '44', reason: 'not-indexed' })
  })

  it('includes viewer pledges in the full scan without a registry', async () => {
    configureTestSdk({ algorand: fakeAlgorand({ indexer: indexerMock }), registryAppId: 0n })
    indexerMock.searchForApplications.mockImplementation(() => searchBuilder(() => [campaignApp({ id: CAMPAIGN_ID })]))
    loadMyLeavesMock.mockResolvedValue([{ position: 0, amount: 250_000n, txidHex: 'aa' }])

    const { campaigns } = await listCampaigns('ADDRESS')
    expect(campaigns[0]?.myPledgeMicroAlgos).toBe(250_000n)
    expect(loadMyLeavesMock).toHaveBeenCalledWith(CAMPAIGN_ID, 'ADDRESS', { vaultFallback: false })
  })

  it('uses the vault fallback for a failed campaign in the full scan', async () => {
    configureTestSdk({ algorand: fakeAlgorand({ indexer: indexerMock }), registryAppId: 0n })
    indexerMock.searchForApplications.mockImplementation(() => searchBuilder(() => [campaignApp({ id: CAMPAIGN_ID, deadline: 500n })]))
    campaignBoxValueMock.mockResolvedValue(vaultBox(0n, 0n, 2, 1n))
    loadMyLeavesMock.mockResolvedValue([])

    const { campaigns } = await listCampaigns('ADDRESS')
    expect(campaigns[0]?.status).toBe('failed')
    expect(loadMyLeavesMock).toHaveBeenCalledWith(CAMPAIGN_ID, 'ADDRESS', { vaultFallback: true })
  })

  it('caps the unfiltered scan after ten pages', async () => {
    configureTestSdk({ algorand: fakeAlgorand({ indexer: indexerMock }), registryAppId: 0n })
    let pages = 0
    indexerMock.searchForApplications.mockImplementation(() => {
      const builder = {
        limit: () => builder,
        nextToken: () => builder,
        do: () => {
          pages += 1
          return Promise.resolve({ applications: [], nextToken: String(pages) })
        },
      }
      return builder
    })

    const { truncated } = await listCampaigns()

    expect(pages).toBe(10)
    expect(truncated).toBe(true)
  })

  it('bounds registered reads to sixteen in flight', async () => {
    const ids = Array.from({ length: 40 }, (_, index) => 100n + BigInt(index))
    indexerMock.searchForApplicationBoxes.mockImplementation(() =>
      boxSearchBuilder(() => ids.map((id) => ({ name: registrationBoxName(id) }))),
    )
    let inFlight = 0
    let peak = 0
    algodMock.getApplicationByID.mockImplementation((id: bigint) => ({
      do: async () => {
        inFlight += 1
        peak = Math.max(peak, inFlight)
        await new Promise((resolve) => {
          setTimeout(resolve, 0)
        })
        inFlight -= 1
        return campaignApp({ id })
      },
    }))

    const { campaigns } = await listCampaigns()

    expect(campaigns).toHaveLength(ids.length)
    expect(peak).toBeLessThanOrEqual(16)
    expect(indexerMock.lookupApplications).not.toHaveBeenCalled()
  })

  it('retries a rate-limited registered read with backoff', async () => {
    const { error } = loggerMock
    setSdkLogger(loggerMock)
    vi.useFakeTimers()
    try {
      indexerMock.searchForApplicationBoxes.mockImplementation(() => boxSearchBuilder(() => [{ name: registrationBoxName(CAMPAIGN_ID) }]))
      let attempts = 0
      algodMock.getApplicationByID.mockImplementation(() => ({
        do: () => {
          attempts += 1
          if (attempts === 1) {
            // Mirrors an algod HTTP failure carrying its status.
            return Promise.reject(Object.assign(new Error('too many requests'), { status: 429 }))
          }
          return Promise.resolve(campaignApp({ id: CAMPAIGN_ID }))
        },
      }))

      const pending = listCampaigns()
      await vi.runAllTimersAsync()
      const { campaigns } = await pending

      expect(campaigns).toHaveLength(1)
      expect(attempts).toBe(2)
      expect(indexerMock.lookupApplications).not.toHaveBeenCalled()
      expect(error).not.toHaveBeenCalledWith('campaign.read.failed', expect.objectContaining({ appId: '42' }))
    } finally {
      vi.useRealTimers()
    }
  })

  it('pages registered ids and reports the next offset', async () => {
    const ids = registeredIds(30)
    mockRegistry(ids)

    const first = await listCampaigns(undefined, { limit: 10 })
    expect(first.campaigns.map((campaign) => campaign.id)).toStrictEqual(ids.slice(0, 10))
    expect(first.nextOffset).toBe(10)

    const second = await listCampaigns(undefined, { offset: 10, limit: 10 })
    expect(second.campaigns.map((campaign) => campaign.id)).toStrictEqual(ids.slice(10, 20))
    expect(second.nextOffset).toBe(20)

    const last = await listCampaigns(undefined, { offset: 20, limit: 10 })
    expect(last.campaigns.map((campaign) => campaign.id)).toStrictEqual(ids.slice(20))
    expect(last.nextOffset).toBeUndefined()
  })

  it('does not drop or repeat ids when a page fills mid-batch', async () => {
    const ids = registeredIds(20)
    mockRegistry(ids)

    const listed: bigint[] = []
    let offset = 0
    for (;;) {
      const page = await listCampaigns(undefined, { offset, limit: 3 })
      listed.push(...page.campaigns.map((campaign) => campaign.id))
      if (page.nextOffset === undefined) break
      offset = page.nextOffset
    }

    expect(listed).toStrictEqual(ids)
  })

  it('filters by display status and scans past non-matches', async () => {
    const ids = registeredIds(30)
    mockRegistry(ids, (id) => campaignApp({ id, status: id >= 110n ? 2n : 0n }))

    const page = await listCampaigns(undefined, { limit: 5, status: 'successful' })

    expect(page.campaigns.map((campaign) => campaign.id)).toStrictEqual([110n, 111n, 112n, 113n, 114n])
    expect(page.nextOffset).toBe(15)
    expect(algodMock.getApplicationByID).toHaveBeenCalledTimes(16)
  })

  it('stops a filtered page at four times its size', async () => {
    mockRegistry(registeredIds(30))

    const page = await listCampaigns(undefined, { limit: 5, status: 'failed' })

    expect(page.campaigns).toStrictEqual([])
    expect(page.nextOffset).toBe(20)
    expect(algodMock.getApplicationByID).toHaveBeenCalledTimes(20)
  })

  it('lists nothing when the offset is past the end', async () => {
    mockRegistry(registeredIds(5))

    const page = await listCampaigns(undefined, { offset: 100, limit: 10 })

    expect(page.campaigns).toStrictEqual([])
    expect(page.nextOffset).toBeUndefined()
    expect(algodMock.getApplicationByID).not.toHaveBeenCalled()
  })

  it('caps the page size at fifty campaigns and one campaign per page below one', async () => {
    mockRegistry(registeredIds(60))

    const capped = await listCampaigns(undefined, { limit: 100 })
    expect(capped.campaigns).toHaveLength(50)
    expect(capped.nextOffset).toBe(50)

    const floor = await listCampaigns(undefined, { limit: 0 })
    expect(floor.campaigns).toHaveLength(1)
    expect(floor.nextOffset).toBe(1)
  })

  it('does not emit a phantom nextOffset when the registry has exactly the scan bound', async () => {
    mockRegistry(registeredIds(20))

    const page = await listCampaigns(undefined, { limit: 5, status: 'failed' })

    expect(page.campaigns).toStrictEqual([])
    expect(page.nextOffset).toBeUndefined()
  })

  it('does not cache a filtered or later page for instant paint', async () => {
    mockRegistry(registeredIds(30))

    await listCampaigns(undefined, { offset: 10, limit: 5 })
    expect(getCachedCampaigns()).toBeUndefined()

    await listCampaigns(undefined, { status: 'open', limit: 5 })
    expect(getCachedCampaigns()).toBeUndefined()

    await listCampaigns(undefined, { limit: 5, hiddenCreators: [] })
    expect(getCachedCampaigns()).toBeUndefined()

    await listCampaigns(undefined, { hiddenCreators: [ZERO_ADDRESS] })
    expect(getCachedCampaigns()).toBeUndefined()
  })

  it('keeps the default first-page cache when a filtered or small-limit call runs', async () => {
    mockRegistry(registeredIds(30))

    await listCampaigns(undefined, { offset: 0, limit: 24 })
    const baseline = getCachedCampaigns()
    expect(baseline?.campaigns.map((campaign) => campaign.id)).toStrictEqual(registeredIds(24))

    await listCampaigns(undefined, { offset: 0, limit: 24, hiddenCreators: [ZERO_ADDRESS] })
    expect(getCachedCampaigns()).toStrictEqual(baseline)

    await listCampaigns(undefined, { offset: 0, limit: 5 })
    expect(getCachedCampaigns()).toStrictEqual(baseline)

    clearCachedCampaigns()
    await listCampaigns(undefined, { offset: 0, limit: 24, hiddenCreators: [] })
    expect(getCachedCampaigns()?.campaigns.map((campaign) => campaign.id)).toStrictEqual(registeredIds(24))
  })

  it('bounds the viewer pledge replay to one indexer chunk', async () => {
    mockRegistry(registeredIds(30))
    loadMyLeavesMock.mockResolvedValue([{ position: 0, amount: 250_000n, txidHex: 'aa' }])

    const page = await listCampaigns('ADDRESS', { limit: 5 })

    expect(page.campaigns).toHaveLength(5)
    // A page reads at most one 16-id chunk, so a flooded registry cannot trigger a pledge replay per registration.
    expect(loadMyLeavesMock).toHaveBeenCalledTimes(16)
  })

  it('pages and filters the registry-less application scan', async () => {
    configureTestSdk({ algorand: fakeAlgorand({ indexer: indexerMock }), registryAppId: 0n })
    indexerMock.searchForApplications.mockImplementation(() =>
      searchBuilder(() => [campaignApp({ id: 101n, status: 1n }), campaignApp({ id: 102n }), campaignApp({ id: 103n, status: 1n })]),
    )

    const first = await listCampaigns(undefined, { limit: 1, status: 'failed' })
    expect(first.campaigns.map((campaign) => campaign.id)).toStrictEqual([101n])
    expect(first.nextOffset).toBe(1)

    const second = await listCampaigns(undefined, { offset: 1, limit: 1, status: 'failed' })
    expect(second.campaigns.map((campaign) => campaign.id)).toStrictEqual([103n])
    expect(second.nextOffset).toBeUndefined()
  })

  it('scans no more registry boxes than the page can reach', async () => {
    const ids = registeredIds(30)
    let boxCalls = 0
    indexerMock.searchForApplicationBoxes.mockImplementation(() => {
      const builder = {
        limit: () => builder,
        nextToken: () => builder,
        do: () => {
          const start = boxCalls * 10
          boxCalls += 1
          const boxes = ids.slice(start, start + 10).map((id) => ({ name: registrationBoxName(id) }))
          return Promise.resolve({ boxes, nextToken: start + 10 < ids.length ? String(start + 10) : undefined })
        },
      }
      return builder
    })
    mockAlgodApps((id) => campaignApp({ id }))

    const page = await listCampaigns(undefined, { limit: 5 })

    expect(page.campaigns.map((campaign) => campaign.id)).toStrictEqual(ids.slice(0, 5))
    expect(page.nextOffset).toBe(5)
    expect(boxCalls).toBe(2)
  })

  it('hides blocked creators before filling the page', async () => {
    const ids = registeredIds(20)
    const hiddenCreator = algosdk.encodeAddress(new Uint8Array(32).fill(1))
    mockRegistry(ids, (id) => campaignApp({ id, creator: id < 105n ? hiddenCreator : ZERO_ADDRESS }))

    const page = await listCampaigns(undefined, { limit: 5, hiddenCreators: [hiddenCreator] })

    expect(page.campaigns.map((campaign) => campaign.id)).toStrictEqual([105n, 106n, 107n, 108n, 109n])
    expect(page.nextOffset).toBe(10)
  })

  it('hides blocked creators in the registry-less scan', async () => {
    configureTestSdk({ algorand: fakeAlgorand({ indexer: indexerMock }), registryAppId: 0n })
    const hiddenCreator = algosdk.encodeAddress(new Uint8Array(32).fill(1))
    indexerMock.searchForApplications.mockImplementation(() =>
      searchBuilder(() => [campaignApp({ id: 101n, creator: hiddenCreator }), campaignApp({ id: 102n })]),
    )

    const { campaigns } = await listCampaigns(undefined, { hiddenCreators: [hiddenCreator] })

    expect(campaigns.map((campaign) => campaign.id)).toStrictEqual([102n])
  })

  it('sorts registered ids so page offsets stay stable', async () => {
    mockRegistry([120n, 100n, 110n])

    const page = await listCampaigns(undefined, { limit: 1 })

    expect(page.campaigns.map((campaign) => campaign.id)).toStrictEqual([100n])
    expect(page.nextOffset).toBe(1)
  })
})

describe('fetchCampaign', () => {
  it('returns the campaign with the viewer pledge', async () => {
    mockAlgodApp(campaignApp())
    campaignBoxValueMock.mockResolvedValue(vaultBox(0n, 0n, 2, 1n))
    loadMyLeavesMock.mockResolvedValue([{ position: 0, amount: 250_000n, txidHex: 'aa' }])
    const vm = await fetchCampaign(CAMPAIGN_ID, 3_000n, 'ADDRESS')
    expect(vm.id).toBe(CAMPAIGN_ID)
    expect(vm.myPledgeMicroAlgos).toBe(250_000n)
    expect(algodMock.getApplicationByID).toHaveBeenCalledWith(CAMPAIGN_ID)
    expect(indexerMock.lookupApplications).not.toHaveBeenCalled()
    expect(loadMyLeavesMock).toHaveBeenCalledWith(CAMPAIGN_ID, 'ADDRESS', { vaultFallback: true })
  })

  it('logs campaign.read with the derived status', async () => {
    const { debug } = loggerMock
    setSdkLogger(loggerMock)
    mockAlgodApp(campaignApp({ deadline: 5_000n }))

    await fetchCampaign(CAMPAIGN_ID, 3_000n)
    const read = debug.mock.calls.find(([event]) => event === 'campaign.read')?.[1]
    expect(read).toMatchObject({ appId: '42', deleted: false, status: 'open' })
    expect(read?.durationMs).toStrictEqual(expect.any(Number))
  })

  it('propagates a non-lookup algod error without rotating the indexer', async () => {
    const failingAlgod = {
      getApplicationByID: () => ({ do: () => Promise.reject(new Error('socket hang up')) }),
    }
    const first = fakeAlgorand({ algod: failingAlgod, indexer: indexerMock })
    const second = fakeAlgorand({ algod: failingAlgod, indexer: indexerMock })
    configureTestSdk({ algorand: first, indexerClients: [first, second] })

    await expect(fetchCampaign(CAMPAIGN_ID, 3_000n)).rejects.toThrow('socket hang up')
    expect(getSdkConfig().algorand).toBe(first)
    expect(indexerMock.lookupApplications).not.toHaveBeenCalled()
  })

  it('propagates a non-lookup vault box error for a failed campaign', async () => {
    mockAlgodApp(campaignApp())
    campaignBoxValueMock.mockRejectedValue(new Error('socket hang up'))
    await expect(fetchCampaign(CAMPAIGN_ID, 3_000n, 'ADDRESS')).rejects.toThrow('socket hang up')
  })

  it('skips the vault fallback for a failed campaign without a settled box', async () => {
    mockAlgodApp(campaignApp())
    loadMyLeavesMock.mockResolvedValue([{ position: 0, amount: 250_000n, txidHex: 'aa' }])

    const vm = await fetchCampaign(CAMPAIGN_ID, 3_000n, 'ADDRESS')
    expect(vm.status).toBe('failed')
    expect(loadMyLeavesMock).toHaveBeenCalledWith(CAMPAIGN_ID, 'ADDRESS', { vaultFallback: false })
  })

  it('skips the vault fallback for an open campaign', async () => {
    mockAlgodApp(campaignApp({ deadline: 5_000n }))
    loadMyLeavesMock.mockResolvedValue([{ position: 0, amount: 250_000n, txidHex: 'aa' }])

    const vm = await fetchCampaign(CAMPAIGN_ID, 3_000n, 'ADDRESS')
    expect(vm.status).toBe('open')
    expect(loadMyLeavesMock).toHaveBeenCalledWith(CAMPAIGN_ID, 'ADDRESS', { vaultFallback: false })
  })

  it('leaves the pledge unset when the viewer has no live leaves', async () => {
    mockAlgodApp(campaignApp({ deadline: 5_000n }))
    loadMyLeavesMock.mockResolvedValue([])

    const vm = await fetchCampaign(CAMPAIGN_ID, 3_000n, 'ADDRESS')
    expect(vm.myPledgeMicroAlgos).toBeUndefined()
  })

  it('recovers a deleted campaign from its creation transaction and vault box', async () => {
    const { debug } = loggerMock
    setSdkLogger(loggerMock)
    const deleted = new algosdk.indexerModels.Application({
      id: OTHER_CAMPAIGN_ID,
      deleted: true,
      createdAtRound: 100n,
      params: new algosdk.indexerModels.ApplicationParams({
        creator: ZERO_ADDRESS,
        approvalProgram: new Uint8Array(),
        clearStateProgram: new Uint8Array(),
      }),
    })
    indexerMock.lookupApplications.mockImplementation(() => lookupBuilder({ application: deleted }))
    indexerMock.searchForTransactions.mockImplementation(() =>
      transactionSearch(
        () => ({
          transactions: [
            {
              id: 'tx-create',
              sender: 'SENDER',
              createdApplicationIndex: OTHER_CAMPAIGN_ID,
              applicationTransaction: {
                applicationId: 0n,
                // Selector, then the ARC-56 tuple: vault uint64, title, metadataUri, goal, deadline.
                applicationArgs: [
                  new Uint8Array([0xaa, 0xbb, 0xcc, 0xdd]),
                  new Uint8Array([0, 0, 0, 0, 0, 0, 0, 1]),
                  new Uint8Array([0, 16, ...new TextEncoder().encode('Deleted campaign')]),
                  new Uint8Array([0, 8, ...new TextEncoder().encode('ipfs://x')]),
                  new Uint8Array([0, 0, 0, 0, 0, 0x98, 0x96, 0x80]),
                  new Uint8Array([0, 0, 0, 0, 0, 0, 0x07, 0xd0]),
                ],
              },
            },
          ],
        }),
        searchQueries,
      ),
    )
    campaignBoxValueMock.mockResolvedValue(vaultBox(7_000_000n, 1_000_000n, VAULT_BOX_STATUS.claimed, 1_500n))
    loadMyLeavesMock.mockResolvedValue([{ position: 0, amount: 250_000n, txidHex: 'aa' }])

    expect(await fetchCampaign(OTHER_CAMPAIGN_ID, 3_000n, 'ADDRESS')).toStrictEqual({
      id: OTHER_CAMPAIGN_ID,
      creator: ZERO_ADDRESS,
      title: 'Deleted campaign',
      metadataUri: 'ipfs://x',
      goalMicroAlgos: 10_000_000n,
      raisedMicroAlgos: 6_000_000n,
      deadlineSeconds: 2_000n,
      status: 'successful',
      claimed: true,
      myPledgeMicroAlgos: 250_000n,
      deleted: true,
    })
    expect(algodMock.getApplicationByID).toHaveBeenCalledWith(OTHER_CAMPAIGN_ID)
    expect(indexerMock.lookupApplications).toHaveBeenCalledWith(OTHER_CAMPAIGN_ID)
    expect(indexerMock.searchForTransactions).toHaveBeenCalledOnce()
    expect(searchQueries).toStrictEqual([{ address: ZERO_ADDRESS, addressRole: 'sender', minRound: 100n, maxRound: 100n, limit: 1000 }])
    expect(campaignBoxValueMock).toHaveBeenCalledWith(OTHER_CAMPAIGN_ID)
    expect(loadMyLeavesMock).toHaveBeenCalledWith(OTHER_CAMPAIGN_ID, 'ADDRESS', { vaultFallback: false })
    const read = debug.mock.calls.find(([event]) => event === 'campaign.read')?.[1]
    expect(read).toMatchObject({ appId: '44', deleted: true, status: 'successful' })
    expect(read?.durationMs).toStrictEqual(expect.any(Number))
  })

  it('does not nest retries when a deleted campaign creation search keeps failing', async () => {
    vi.useFakeTimers()
    try {
      const deleted = new algosdk.indexerModels.Application({
        id: OTHER_CAMPAIGN_ID,
        deleted: true,
        createdAtRound: 100n,
        params: new algosdk.indexerModels.ApplicationParams({
          creator: ZERO_ADDRESS,
          approvalProgram: new Uint8Array(),
          clearStateProgram: new Uint8Array(),
        }),
      })
      let appLookups = 0
      let searchCalls = 0
      indexerMock.lookupApplications.mockImplementation(() => ({
        includeAll: () => ({
          do: () => {
            appLookups += 1
            return Promise.resolve({ application: deleted })
          },
        }),
      }))
      indexerMock.searchForTransactions.mockImplementation(() =>
        transactionSearch(() => {
          searchCalls += 1
          return Promise.reject(Object.assign(new Error('service unavailable'), { status: 503 }))
        }, searchQueries),
      )

      const failed = fetchCampaign(OTHER_CAMPAIGN_ID, 3_000n).catch((error: unknown) => error)
      await vi.runAllTimersAsync()
      await expect(failed).resolves.toMatchObject({ type: 'network', code: 'server-error' })
      expect(appLookups).toBe(1)
      expect(searchCalls).toBe(3)
    } finally {
      vi.useRealTimers()
    }
  })

  it('uses the vault fallback for a deleted failed campaign', async () => {
    const deleted = new algosdk.indexerModels.Application({
      id: OTHER_CAMPAIGN_ID,
      deleted: true,
      params: new algosdk.indexerModels.ApplicationParams({
        creator: ZERO_ADDRESS,
        approvalProgram: new Uint8Array(),
        clearStateProgram: new Uint8Array(),
      }),
    })
    indexerMock.lookupApplications.mockImplementation(() => lookupBuilder({ application: deleted }))
    campaignBoxValueMock.mockResolvedValue(vaultBox(7_000_000n, 1_000_000n, 2, 1_500n))
    loadMyLeavesMock.mockResolvedValue([{ position: 0, amount: 250_000n, txidHex: 'aa' }])

    const vm = await fetchCampaign(OTHER_CAMPAIGN_ID, 3_000n, 'ADDRESS')

    expect(vm.status).toBe('failed')
    expect(vm.myPledgeMicroAlgos).toBe(250_000n)
    expect(loadMyLeavesMock).toHaveBeenCalledWith(OTHER_CAMPAIGN_ID, 'ADDRESS', { vaultFallback: true })
  })

  it('throws not-a-campaign for an unrelated app and logs the skip', async () => {
    const { debug } = loggerMock
    setSdkLogger(loggerMock)
    const unrelated = new algosdk.indexerModels.Application({
      id: OTHER_CAMPAIGN_ID,
      params: new algosdk.indexerModels.ApplicationParams({
        approvalProgram: new Uint8Array(),
        clearStateProgram: new Uint8Array(),
        globalState: [kv('nope', tealUint(1n))],
      }),
    })
    mockAlgodApp(unrelated)

    await expect(fetchCampaign(OTHER_CAMPAIGN_ID, 3_000n)).rejects.toMatchObject({
      type: 'lookup',
      code: 'not-a-campaign',
      operation: 'fetchCampaign',
      appId: OTHER_CAMPAIGN_ID,
    })
    expect(indexerMock.lookupApplications).not.toHaveBeenCalled()
    expect(debug).toHaveBeenCalledWith('campaign.read.skipped', { appId: '44', reason: 'not-campaign' })
  })
})

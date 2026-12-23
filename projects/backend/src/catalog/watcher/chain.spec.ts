import type { CampaignHeader, CampaignStatus } from '@kasakame/sdk'
import { getApplicationAddress } from 'algosdk'
import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { IndexerApplication, IndexerClientLike, SearchTransactionsLike } from './chain.ts'
import { createSdkChain } from './chain.ts'
import { createWatcherRequestCounts } from './counts.ts'
import type { IndexerTransaction } from './events.ts'

const sdkMocks = vi.hoisted(() => {
  class SdkError extends Error {
    readonly code: string | undefined
    constructor(message: string, code?: string) {
      super(message)
      this.name = 'SdkError'
      this.code = code
    }
  }
  return {
    campaignStatus: vi.fn<(header: unknown, now: bigint) => CampaignStatus>(),
    fetchCampaignHeader: vi.fn<(appId: bigint) => Promise<CampaignHeader>>(),
    fetchCampaignIds: vi.fn<() => Promise<Set<bigint>>>(),
    fetchPledges: vi.fn<(appId: bigint, vaultAddress: string) => Promise<{ backer: string }[]>>(),
    fetchSpends: vi.fn<(appId: bigint, vaultId: bigint) => Promise<{ position: number }[]>>(),
    fetchVaultBoxOrUndefined:
      vi.fn<(appId: bigint) => Promise<{ paidIn: bigint; paidOut: bigint; status: number; settledAt: bigint } | undefined>>(),
    isRegistered: vi.fn<(appId: bigint) => Promise<boolean>>(),
    LOOKUP_CODES: {
      campaignNotFound: 'campaign-not-found',
      campaignNotIndexed: 'campaign-not-indexed',
    },
    SdkError,
  }
})

vi.mock('@kasakame/sdk', () => sdkMocks)

const REGISTRY_APP_ID = 800n
const VAULT_APP_ID = 900n
const ABORT_SELECTOR = Buffer.from('3441bbdf', 'hex')

function chainConfig(indexerEndpoint: { server: string; port?: string; token?: string }) {
  return {
    registryAppId: REGISTRY_APP_ID,
    vaultAppId: VAULT_APP_ID,
    indexer: { port: '80', ...indexerEndpoint },
  }
}

function header(overrides: Partial<CampaignHeader> = {}): CampaignHeader {
  return {
    id: 42n,
    creator: 'CREATOR',
    title: 'Kyogre',
    metadataUri: 'ipfs://QmMeta',
    goalMicroAlgos: 1_000n,
    deadlineSeconds: 2_000n,
    raisedMicroAlgos: 0n,
    status: 'open',
    deleted: false,
    ...overrides,
  }
}

function searchBuilder(pages: { transactions?: IndexerTransaction[]; nextToken?: string }[]): SearchTransactionsLike {
  let page = 0
  const builder: SearchTransactionsLike = {
    applicationID: () => builder,
    txType: () => builder,
    minRound: () => builder,
    maxRound: () => builder,
    limit: () => builder,
    nextToken: () => {
      page += 1
      return builder
    },
    do: () => Promise.resolve(pages[page] ?? {}),
  }
  return builder
}

function indexer(overrides: Partial<IndexerClientLike> = {}): IndexerClientLike {
  return {
    makeHealthCheck: () => ({ do: () => Promise.resolve({ round: 7n }) }),
    lookupBlock: (round) => ({
      do: () =>
        Promise.resolve(round === 7n ? { timestamp: 123, transactions: [{ id: 'tx', createdApplicationIndex: 42n }] } : { timestamp: 124 }),
      headerOnly: () => ({ do: () => Promise.resolve({ timestamp: 125 }) }),
    }),
    lookupApplications: () => ({
      includeAll: () => ({ do: () => Promise.resolve({ application: { deletedAtRound: 7n } }) }),
    }),
    searchForTransactions: () => searchBuilder([{ transactions: [] }]),
    ...overrides,
  }
}

function applicationResponse(application: IndexerApplication) {
  return { includeAll: () => ({ do: () => Promise.resolve({ application }) }) }
}

function programHash(approval: Uint8Array, clear: Uint8Array): Uint8Array {
  const prefix = Buffer.alloc(8)
  prefix.writeBigUInt64BE(BigInt(approval.length))
  return createHash('sha256').update(prefix).update(approval).update(clear).digest()
}

describe('createSdkChain', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('builds the indexer client with the startup-resolved port', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockImplementation(() =>
        Promise.resolve(new Response(JSON.stringify({ round: 7 }), { status: 200, headers: { 'content-type': 'application/json' } })),
      )
    vi.stubGlobal('fetch', fetchMock)
    for (const [server, port, expected] of [
      ['https://indexer.example', '443', 'https://indexer.example/health'],
      ['http://localhost', '80', 'http://localhost/health'],
      ['http://localhost:8980', '8980', 'http://localhost:8980/health'],
      ['http://localhost', '8980', 'http://localhost:8980/health'],
    ] as const) {
      const chain = createSdkChain(chainConfig({ server, port }))
      await expect(chain.getIndexerRound()).resolves.toBe(7n)
      const [url] = fetchMock.mock.calls.at(-1) ?? []
      expect(url).toBe(expected)
    }
  })

  it('reads and sorts campaign ids, headers, pledges, spends, status, and timestamps', async () => {
    sdkMocks.fetchCampaignIds.mockResolvedValueOnce(new Set([3n, 1n, 2n]))
    sdkMocks.fetchCampaignHeader.mockResolvedValueOnce(header())
    sdkMocks.fetchPledges.mockResolvedValueOnce([{ backer: 'A' }])
    sdkMocks.fetchSpends.mockResolvedValueOnce([{ position: 0 }])
    sdkMocks.campaignStatus.mockReturnValueOnce('successful')

    const chain = createSdkChain(chainConfig({ server: 'http://localhost' }), indexer())

    await expect(chain.listCampaignIds()).resolves.toStrictEqual([1n, 2n, 3n])
    await expect(chain.fetchHeader(42n)).resolves.toStrictEqual(header())
    await expect(chain.fetchPledges(42n)).resolves.toStrictEqual([{ backer: 'A' }])
    await expect(chain.fetchSpends(42n)).resolves.toStrictEqual([{ position: 0 }])
    expect(chain.statusOf(header(), 2_000n)).toBe('successful')
    await expect(chain.getIndexerRound()).resolves.toBe(7n)
    await expect(chain.getBlockTimestamp(7n)).resolves.toBe(125n)
    sdkMocks.fetchVaultBoxOrUndefined.mockResolvedValueOnce({ paidIn: 1_000n, paidOut: 400n, status: 2, settledAt: 10n })
    await expect(chain.fetchVaultBalance(42n)).resolves.toBe(600n)
    sdkMocks.fetchVaultBoxOrUndefined.mockResolvedValueOnce(undefined)
    await expect(chain.fetchVaultBalance(42n)).resolves.toBeNull()
    sdkMocks.isRegistered.mockResolvedValueOnce(true)
    await expect(chain.isRegistered(42n)).resolves.toBe(true)
    expect(sdkMocks.isRegistered).toHaveBeenCalledWith(42n)
    expect(sdkMocks.fetchPledges).toHaveBeenCalledWith(42n, getApplicationAddress(VAULT_APP_ID).toString())
    expect(sdkMocks.fetchSpends).toHaveBeenCalledWith(42n, VAULT_APP_ID)
    expect(sdkMocks.campaignStatus).toHaveBeenCalledWith(header(), 2_000n)
  })

  it('returns null for missing campaign lookups and rethrows other failures', async () => {
    const chain = createSdkChain(chainConfig({ server: 'http://localhost' }), indexer())
    for (const code of [sdkMocks.LOOKUP_CODES.campaignNotFound, sdkMocks.LOOKUP_CODES.campaignNotIndexed]) {
      sdkMocks.fetchCampaignHeader.mockRejectedValueOnce(new sdkMocks.SdkError('missing', code))
      await expect(chain.fetchHeader(42n)).resolves.toBeNull()
    }
    const failure = new Error('indexer down')
    sdkMocks.fetchCampaignHeader.mockRejectedValueOnce(failure)
    await expect(chain.fetchHeader(42n)).rejects.toBe(failure)
    sdkMocks.fetchCampaignHeader.mockRejectedValueOnce(new sdkMocks.SdkError('unknown', 'other'))
    await expect(chain.fetchHeader(42n)).rejects.toMatchObject({ code: 'other' })
  })

  it('pages app-scoped transactions within round bounds and keeps direct calls', async () => {
    const queries: Record<string, unknown>[] = []
    const direct = { id: 'direct', applicationTransaction: { applicationId: 42n, onCompletion: 'noop' } }
    const foreign = { id: 'foreign', applicationTransaction: { applicationId: 43n, onCompletion: 'noop' } }
    const missing = { id: 'missing' }
    const second = { id: 'second', applicationTransaction: { applicationId: 42n, onCompletion: 'noop' } }
    const pages = [{ transactions: [direct, foreign, missing], nextToken: 'next' }, { transactions: [second] }]
    let page = 0
    const builder: SearchTransactionsLike = {
      applicationID: (appId) => {
        queries.push({ applicationID: appId })
        return builder
      },
      txType: (type) => {
        queries.push({ txType: type })
        return builder
      },
      minRound: (round) => {
        queries.push({ minRound: round })
        return builder
      },
      maxRound: (round) => {
        queries.push({ maxRound: round })
        return builder
      },
      limit: (limit) => {
        queries.push({ limit })
        return builder
      },
      nextToken: (token) => {
        queries.push({ nextToken: token })
        return builder
      },
      do: () => Promise.resolve(pages[page++] ?? {}),
    }
    const chain = createSdkChain(chainConfig({ server: 'http://localhost' }), indexer({ searchForTransactions: () => builder }))

    await expect(chain.fetchAppTransactions(42n, 10n, 20n)).resolves.toStrictEqual([direct, second])
    expect(queries).toStrictEqual([
      { applicationID: 42n },
      { txType: 'appl' },
      { limit: 1000 },
      { minRound: 10n },
      { maxRound: 20n },
      { applicationID: 42n },
      { txType: 'appl' },
      { limit: 1000 },
      { minRound: 10n },
      { maxRound: 20n },
      { nextToken: 'next' },
    ])
  })

  it('pages abort history and reads delete timestamps', async () => {
    const abortTx: IndexerTransaction = {
      applicationTransaction: { applicationId: 42n, onCompletion: 'noop', applicationArgs: [ABORT_SELECTOR] },
    }
    const pages = [
      {
        transactions: [{ applicationTransaction: { applicationId: 42n, onCompletion: 'noop', applicationArgs: [new Uint8Array(4)] } }],
        nextToken: 'p2',
      },
      { transactions: [abortTx] },
    ]
    const chain = createSdkChain(
      chainConfig({ server: 'http://localhost' }),
      indexer({ searchForTransactions: () => searchBuilder(pages) }),
    )
    await expect(chain.hasAbortCall(42n)).resolves.toBe(true)
    const noAbort = createSdkChain(
      chainConfig({ server: 'http://localhost' }),
      indexer({ searchForTransactions: () => searchBuilder([{ transactions: [] }]) }),
    )
    await expect(noAbort.hasAbortCall(42n)).resolves.toBe(false)
    await expect(chain.getDeleteTimestamp(42n)).resolves.toBe(125n)
    const repeatedBuilder: SearchTransactionsLike = {
      applicationID: () => repeatedBuilder,
      txType: () => repeatedBuilder,
      minRound: () => repeatedBuilder,
      maxRound: () => repeatedBuilder,
      limit: () => repeatedBuilder,
      nextToken: () => repeatedBuilder,
      do: () => Promise.resolve({ transactions: [], nextToken: 'same' }),
    }
    const stuck = createSdkChain(chainConfig({ server: 'http://localhost' }), indexer({ searchForTransactions: () => repeatedBuilder }))
    await expect(stuck.hasAbortCall(42n)).rejects.toThrow(/pagination did not advance/u)
    const emptyTokenBuilder: SearchTransactionsLike = {
      applicationID: () => emptyTokenBuilder,
      txType: () => emptyTokenBuilder,
      minRound: () => emptyTokenBuilder,
      maxRound: () => emptyTokenBuilder,
      limit: () => emptyTokenBuilder,
      nextToken: () => emptyTokenBuilder,
      do: () => Promise.resolve({ transactions: [], nextToken: '' }),
    }
    const emptyToken = createSdkChain(
      chainConfig({ server: 'http://localhost' }),
      indexer({ searchForTransactions: () => emptyTokenBuilder }),
    )
    await expect(emptyToken.hasAbortCall(42n)).resolves.toBe(false)
    const live = createSdkChain(chainConfig({ server: 'http://localhost' }), indexer({ lookupApplications: () => applicationResponse({}) }))
    await expect(live.getDeleteTimestamp(42n)).resolves.toBeNull()
  })

  it('verifies campaign programs against the Registry hash', async () => {
    const approval = new Uint8Array([1, 2, 3])
    const clear = new Uint8Array([4, 5])
    const expected = programHash(approval, clear)
    const registryState = [
      { key: Buffer.from('other'), value: {} },
      { key: Buffer.from('campaignProgramHash'), value: { bytes: expected } },
    ]
    const applications = new Map<bigint, IndexerApplication>([
      [42n, { params: { approvalProgram: approval, clearStateProgram: clear } }],
      [43n, { params: { approvalProgram: new Uint8Array([9]), clearStateProgram: clear } }],
      [44n, { params: { clearStateProgram: clear } }],
      [45n, { params: { approvalProgram: approval } }],
      [46n, {}],
    ])
    let registryLookups = 0
    const chain = createSdkChain(
      chainConfig({ server: 'http://localhost' }),
      indexer({
        lookupApplications: (appId) => {
          if (appId === REGISTRY_APP_ID) {
            registryLookups += 1
            return applicationResponse({ params: { globalState: registryState } })
          }
          const application = applications.get(appId)
          return application === undefined ? applicationResponse({}) : applicationResponse(application)
        },
      }),
    )
    await expect(chain.isDeploymentCampaign(42n)).resolves.toBe(true)
    await expect(chain.isDeploymentCampaign(43n)).resolves.toBe(false)
    for (const appId of [44n, 45n, 46n, 47n]) {
      await expect(chain.isDeploymentCampaign(appId)).resolves.toBeUndefined()
    }
    expect(registryLookups).toBe(1)
    const noRegistryHash = createSdkChain(
      chainConfig({ server: 'http://localhost' }),
      indexer({ lookupApplications: () => applicationResponse({ params: { globalState: [] } }) }),
    )
    await expect(noRegistryHash.isDeploymentCampaign(42n)).resolves.toBeUndefined()
    const noRegistryParams = createSdkChain(
      chainConfig({ server: 'http://localhost' }),
      indexer({ lookupApplications: () => applicationResponse({}) }),
    )
    await expect(noRegistryParams.isDeploymentCampaign(42n)).resolves.toBeUndefined()
  })

  it('retries the registry hash lookup after a transient failure', async () => {
    const approval = new Uint8Array([1, 2, 3])
    const clear = new Uint8Array([4, 5])
    const expected = programHash(approval, clear)
    let registryCalls = 0
    const chain = createSdkChain(
      chainConfig({ server: 'http://localhost' }),
      indexer({
        lookupApplications: (appId) => {
          if (appId === REGISTRY_APP_ID) {
            registryCalls += 1
            if (registryCalls === 1) throw new Error('indexer unavailable')
            return applicationResponse({
              params: { globalState: [{ key: Buffer.from('campaignProgramHash'), value: { bytes: expected } }] },
            })
          }
          return applicationResponse({ params: { approvalProgram: approval, clearStateProgram: clear } })
        },
      }),
    )
    await expect(chain.isDeploymentCampaign(42n)).rejects.toThrow(/indexer unavailable/u)
    await expect(chain.isDeploymentCampaign(42n)).resolves.toBe(true)
    expect(registryCalls).toBe(2)
  })

  it('counts SDK refresh reads and indexer requests per call', async () => {
    const counts = createWatcherRequestCounts()
    sdkMocks.fetchCampaignHeader.mockResolvedValueOnce(header())
    sdkMocks.fetchCampaignHeader.mockRejectedValueOnce(new sdkMocks.SdkError('missing', sdkMocks.LOOKUP_CODES.campaignNotFound))
    sdkMocks.fetchPledges.mockResolvedValueOnce([])
    sdkMocks.fetchSpends.mockResolvedValueOnce([])
    sdkMocks.fetchVaultBoxOrUndefined.mockResolvedValueOnce(undefined)
    const chain = createSdkChain(chainConfig({ server: 'http://localhost' }), indexer())

    await expect(chain.fetchHeader(42n, counts)).resolves.toStrictEqual(header())
    await expect(chain.fetchHeader(43n, counts)).resolves.toBeNull()
    await chain.fetchPledges(42n, counts)
    await chain.fetchSpends(42n, counts)
    await chain.fetchVaultBalance(42n, counts)
    await chain.getIndexerRound(counts)
    await chain.getBlockTimestamp(7n, counts)
    expect(counts).toStrictEqual({
      ...createWatcherRequestCounts(),
      indexerHealthChecks: 1,
      indexerBlockTimestampReads: 1,
      sdkHeaderReads: 2,
      sdkPledgeReads: 1,
      sdkSpendReads: 1,
      sdkVaultBalanceReads: 1,
    })
  })

  it('counts transaction search queries, search pages, and abort-history pages', async () => {
    const pages = [{ transactions: [], nextToken: 'p2' }, { transactions: [] }]
    const chain = createSdkChain(
      chainConfig({ server: 'http://localhost' }),
      indexer({ searchForTransactions: () => searchBuilder(pages) }),
    )
    const counts = createWatcherRequestCounts()
    await expect(chain.fetchAppTransactions(42n, 10n, 20n, counts)).resolves.toStrictEqual([])
    expect(counts).toStrictEqual({
      ...createWatcherRequestCounts(),
      indexerTxSearchQueries: 1,
      indexerTxSearchPages: 2,
    })
    const abortChain = createSdkChain(
      chainConfig({ server: 'http://localhost' }),
      indexer({ searchForTransactions: () => searchBuilder(pages) }),
    )
    await expect(abortChain.hasAbortCall(42n, counts)).resolves.toBe(false)
    expect(counts).toStrictEqual({
      ...createWatcherRequestCounts(),
      indexerTxSearchQueries: 1,
      indexerTxSearchPages: 2,
      indexerAbortHistoryPages: 2,
    })
  })

  it('counts delete-timestamp, deployment-check, and registry hash lookups', async () => {
    const approval = new Uint8Array([1, 2, 3])
    const clear = new Uint8Array([4, 5])
    const expected = programHash(approval, clear)
    let registryLookups = 0
    const chain = createSdkChain(
      chainConfig({ server: 'http://localhost' }),
      indexer({
        lookupApplications: (appId) => {
          if (appId === REGISTRY_APP_ID) {
            registryLookups += 1
            return applicationResponse({
              params: { globalState: [{ key: Buffer.from('campaignProgramHash'), value: { bytes: expected } }] },
            })
          }
          if (appId === 43n) return applicationResponse({})
          return applicationResponse({ deletedAtRound: 7n, params: { approvalProgram: approval, clearStateProgram: clear } })
        },
      }),
    )
    const counts = createWatcherRequestCounts()

    await expect(chain.getDeleteTimestamp(42n, counts)).resolves.toBe(125n)
    await expect(chain.getDeleteTimestamp(43n, counts)).resolves.toBeNull()
    await expect(chain.isDeploymentCampaign(44n, counts)).resolves.toBe(true)
    await expect(chain.isDeploymentCampaign(44n, counts)).resolves.toBe(true)
    expect(registryLookups).toBe(1)
    expect(counts).toStrictEqual({
      ...createWatcherRequestCounts(),
      indexerBlockTimestampReads: 1,
      indexerApplicationLookups: 5,
    })
  })
})

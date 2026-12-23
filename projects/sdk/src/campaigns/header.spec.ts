import algosdk from 'algosdk'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SELECTOR_CAMPAIGN_CLAIM, SELECTOR_VAULT_NOTIFY_DELETE, SELECTOR_VAULT_PAY_CLAIM } from '../chain/selectors.js'
import { VAULT_BOX_STATUS } from '../chain/vault.js'
import { getSdkConfig } from '../runtime/config.js'
import { setSdkLogger } from '../runtime/log.js'
import { kv, tealBytes, tealUint } from '../test/campaigns.js'
import type { TransactionQuery, TransactionSearchResponder } from '../test/chain.js'
import { fakeAlgorand, missingApplication, transactionSearch } from '../test/chain.js'
import { loggerMock } from '../test/logger.js'
import { configureTestSdk } from '../test/sdk.js'
import { campaignBoxValueMock, vaultBox as packedVaultBox } from '../transactions/test-fixtures.js'
import { fetchCampaignHeader } from './index.js'

const CAMPAIGN_ID = 42n
const VAULT_APP_ID = 2002n
const REGISTRY_APP_ID = 1001n
const ZERO_ADDRESS = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAY5HFKQ'

const { getApplicationByIDMock, lookupApplicationsMock, searchForTransactionsMock } = vi.hoisted(() => ({
  getApplicationByIDMock: vi.fn<(appId: bigint) => unknown>(),
  lookupApplicationsMock: vi.fn<(...args: unknown[]) => unknown>(),
  searchForTransactionsMock: vi.fn<(...args: unknown[]) => unknown>(),
}))

function hexBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2)
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16)
  }
  return bytes
}

function selectorArg(selector: string, appId: bigint = VAULT_APP_ID): { applicationId: bigint; applicationArgs: Uint8Array[] } {
  return { applicationId: appId, applicationArgs: [hexBytes(selector)] }
}

const searchQueries: TransactionQuery[] = []

function deletedApplication(overrides: { createdAtRound?: bigint; deletedAtRound?: bigint } = {}) {
  return {
    id: CAMPAIGN_ID,
    deleted: true,
    ...(overrides.createdAtRound === undefined ? {} : { createdAtRound: overrides.createdAtRound }),
    ...(overrides.deletedAtRound === undefined ? {} : { deletedAtRound: overrides.deletedAtRound }),
    params: { creator: 'SENDER', approvalProgram: new Uint8Array(), clearStateProgram: new Uint8Array(), globalState: [] },
  }
}

const CREATION_ARGS = [
  new Uint8Array([0xaa, 0xbb, 0xcc, 0xdd]),
  new Uint8Array([0, 0, 0, 0, 0, 0, 0, 1]),
  new Uint8Array([0, 16, ...new TextEncoder().encode('Deleted campaign')]),
  new Uint8Array([0, 8, ...new TextEncoder().encode('ipfs://x')]),
  new Uint8Array([0, 0, 0, 0, 0, 0x98, 0x96, 0x80]),
  new Uint8Array([0, 0, 0, 0, 0, 0, 0x07, 0xd0]),
]

function creationTransaction(args: Uint8Array[] = CREATION_ARGS): unknown {
  return {
    id: 'tx-create',
    sender: 'SENDER',
    createdApplicationIndex: CAMPAIGN_ID,
    applicationTransaction: {
      applicationId: 0n,
      applicationArgs: args,
    },
  }
}

function deletionTransaction(innerTxns: unknown[]): unknown {
  return { applicationTransaction: { applicationId: CAMPAIGN_ID, onCompletion: 'delete' }, innerTxns }
}

const LIVE_GLOBAL_STATE = [
  kv('title', tealBytes(new TextEncoder().encode('My first novel'))),
  kv('metadataUri', tealBytes(new TextEncoder().encode('ipfs://QmExample'))),
  kv('goal', tealUint(10_000_000n)),
  kv('deadline', tealUint(2_000n)),
  kv('raised', tealUint(5_000_000n)),
  kv('status', tealUint(0n)),
  kv('n', tealUint(3n)),
]

function liveApplication(globalState: unknown[] = LIVE_GLOBAL_STATE) {
  return {
    id: CAMPAIGN_ID,
    deleted: false,
    params: {
      creator: 'SENDER',
      approvalProgram: new Uint8Array(),
      clearStateProgram: new Uint8Array(),
      globalState,
    },
  }
}

describe('fetchCampaignHeader', () => {
  let getApplicationDoMock: ReturnType<typeof vi.fn>
  let lookupApplicationsDoMock: ReturnType<typeof vi.fn>

  function mockLive(application: unknown = liveApplication()): void {
    getApplicationDoMock.mockResolvedValue(application)
  }

  function mockDeletedCampaign(options: { createdAtRound?: bigint; deletedAtRound?: bigint } = {}): void {
    getApplicationDoMock.mockRejectedValue(missingApplication())
    lookupApplicationsDoMock.mockResolvedValue({ application: deletedApplication(options) })
    campaignBoxValueMock.mockResolvedValue(undefined)
  }

  function mockSearch(responder: TransactionSearchResponder): void {
    searchForTransactionsMock.mockImplementation(() => transactionSearch(responder, searchQueries))
  }

  beforeEach(() => {
    searchQueries.length = 0
    getApplicationByIDMock.mockReset()
    lookupApplicationsMock.mockReset()
    searchForTransactionsMock.mockReset()
    getApplicationDoMock = vi.fn<(...args: unknown[]) => unknown>()
    getApplicationDoMock.mockRejectedValue(missingApplication())
    getApplicationByIDMock.mockImplementation(() => ({ do: getApplicationDoMock }))
    lookupApplicationsDoMock = vi.fn<(...args: unknown[]) => unknown>()
    lookupApplicationsDoMock.mockResolvedValue({ application: liveApplication() })
    const lookupApplicationChain = { includeAll: () => lookupApplicationChain, do: lookupApplicationsDoMock }
    lookupApplicationsMock.mockImplementation(() => lookupApplicationChain)
    searchForTransactionsMock.mockImplementation(() => transactionSearch(() => ({ transactions: [] }), searchQueries))
    campaignBoxValueMock.mockResolvedValue(undefined)
    configureTestSdk({
      algorand: fakeAlgorand({
        algod: { getApplicationByID: getApplicationByIDMock },
        indexer: {
          lookupApplications: lookupApplicationsMock,
          searchForTransactions: searchForTransactionsMock,
        },
      }),
      registryAppId: REGISTRY_APP_ID,
    })
  })

  it('reads a live campaign from algod without querying the indexer', async () => {
    const { debug } = loggerMock
    setSdkLogger(loggerMock)
    mockLive()
    const header = await fetchCampaignHeader(CAMPAIGN_ID)
    const headerLog = debug.mock.calls.find(([event]) => event === 'campaign.header')?.[1]
    expect(headerLog).toMatchObject({ appId: '42', deleted: false, status: 'open' })
    expect(headerLog?.durationMs).toStrictEqual(expect.any(Number))
    expect(header).toStrictEqual({
      id: CAMPAIGN_ID,
      creator: 'SENDER',
      title: 'My first novel',
      metadataUri: 'ipfs://QmExample',
      goalMicroAlgos: 10_000_000n,
      deadlineSeconds: 2_000n,
      raisedMicroAlgos: 5_000_000n,
      status: 'open',
      n: 3n,
      deleted: false,
    })
    expect(getApplicationByIDMock).toHaveBeenCalledWith(CAMPAIGN_ID)
    expect(lookupApplicationsMock).not.toHaveBeenCalled()
  })

  it('reads hardCapMicroAlgos from global state when non-zero', async () => {
    const app = liveApplication()
    app.params.globalState = [...app.params.globalState, kv('hardCap', tealUint(25_000_000n))]
    mockLive(app)

    const header = await fetchCampaignHeader(CAMPAIGN_ID)
    expect(header.hardCapMicroAlgos).toBe(25_000_000n)
  })

  it('reads an algod Address creator', async () => {
    const creator = algosdk.decodeAddress(ZERO_ADDRESS)
    mockLive({
      id: CAMPAIGN_ID,
      params: {
        creator,
        approvalProgram: new Uint8Array(),
        clearStateProgram: new Uint8Array(),
        globalState: LIVE_GLOBAL_STATE,
      },
    })

    const header = await fetchCampaignHeader(CAMPAIGN_ID)
    expect(header.creator).toBe(ZERO_ADDRESS)
  })

  it('live campaign with missing global-state keys falls back to zero/empty', async () => {
    mockLive({
      id: CAMPAIGN_ID,
      deleted: false,
      params: { creator: 'SENDER', approvalProgram: new Uint8Array(), clearStateProgram: new Uint8Array() },
    })
    const header = await fetchCampaignHeader(CAMPAIGN_ID)
    expect(header).toStrictEqual({
      id: CAMPAIGN_ID,
      creator: 'SENDER',
      title: '',
      metadataUri: '',
      goalMicroAlgos: 0n,
      deadlineSeconds: 0n,
      raisedMicroAlgos: 0n,
      status: 'open',
      deleted: false,
    })
  })

  it('live campaign with no params falls back to empty fields', async () => {
    mockLive({ id: CAMPAIGN_ID })
    const header = await fetchCampaignHeader(CAMPAIGN_ID)
    expect(header).toStrictEqual({
      id: CAMPAIGN_ID,
      creator: '',
      title: '',
      metadataUri: '',
      goalMicroAlgos: 0n,
      deadlineSeconds: 0n,
      raisedMicroAlgos: 0n,
      status: 'open',
      deleted: false,
    })
  })

  it('live campaign with failed status maps to failed', async () => {
    mockLive({
      id: CAMPAIGN_ID,
      deleted: false,
      params: {
        creator: 'SENDER',
        approvalProgram: new Uint8Array(),
        clearStateProgram: new Uint8Array(),
        globalState: [kv('status', tealUint(1n))],
      },
    })
    const header = await fetchCampaignHeader(CAMPAIGN_ID)
    expect(header).toStrictEqual(expect.objectContaining({ status: 'failed' }))
  })

  it('live campaign with claimed status maps to claimed', async () => {
    mockLive({
      id: CAMPAIGN_ID,
      deleted: false,
      params: {
        creator: 'SENDER',
        approvalProgram: new Uint8Array(),
        clearStateProgram: new Uint8Array(),
        globalState: [kv('status', tealUint(2n))],
      },
    })
    const header = await fetchCampaignHeader(CAMPAIGN_ID)
    expect(header).toStrictEqual(expect.objectContaining({ status: 'claimed' }))
  })

  it('decodes a deleted campaign from its creation transaction and vault box', async () => {
    const { debug } = loggerMock
    setSdkLogger(loggerMock)
    getApplicationDoMock.mockRejectedValue(missingApplication())
    lookupApplicationsDoMock.mockResolvedValue({ application: deletedApplication({ createdAtRound: 100n }) })
    mockSearch(() => ({ transactions: [creationTransaction()] }))
    campaignBoxValueMock.mockResolvedValue(packedVaultBox(7_000_000n, 1_000_000n, VAULT_BOX_STATUS.claimed, 1_500n))

    const header = await fetchCampaignHeader(CAMPAIGN_ID)
    expect(header).toStrictEqual({
      id: CAMPAIGN_ID,
      creator: 'SENDER',
      title: 'Deleted campaign',
      metadataUri: 'ipfs://x',
      goalMicroAlgos: 10_000_000n,
      deadlineSeconds: 2_000n,
      raisedMicroAlgos: 6_000_000n,
      status: 'claimed',
      deleted: true,
    })
    expect(getApplicationByIDMock).toHaveBeenCalledWith(CAMPAIGN_ID)
    expect(lookupApplicationsMock).toHaveBeenCalledWith(CAMPAIGN_ID)
    expect(searchQueries).toStrictEqual([{ address: 'SENDER', addressRole: 'sender', minRound: 100n, maxRound: 100n, limit: 1000 }])
    expect(campaignBoxValueMock).toHaveBeenCalledWith(CAMPAIGN_ID)
    expect(debug).toHaveBeenCalledWith('campaign.recovered', {
      appId: '42',
      source: 'vault-box',
      status: 'claimed',
      raisedMicroAlgos: '6000000',
    })
  })

  it('returns a deleted campaign with no vault box as failed with zero raised', async () => {
    getApplicationDoMock.mockRejectedValue(missingApplication())
    lookupApplicationsDoMock.mockResolvedValue({ application: deletedApplication({ createdAtRound: 100n }) })
    mockSearch(() => ({ transactions: [creationTransaction()] }))
    campaignBoxValueMock.mockResolvedValue(undefined)

    const header = await fetchCampaignHeader(CAMPAIGN_ID)
    expect(header).toStrictEqual({
      id: CAMPAIGN_ID,
      creator: 'SENDER',
      title: 'Deleted campaign',
      metadataUri: 'ipfs://x',
      goalMicroAlgos: 10_000_000n,
      deadlineSeconds: 2_000n,
      raisedMicroAlgos: 0n,
      status: 'failed',
      deleted: true,
    })
    expect(searchQueries).toHaveLength(1)
  })

  it('throws campaign-not-indexed for an unknown app id', async () => {
    lookupApplicationsDoMock.mockResolvedValue({ application: undefined })
    await expect(fetchCampaignHeader(999n)).rejects.toMatchObject({
      type: 'lookup',
      code: 'campaign-not-indexed',
      operation: 'fetchCampaignHeader',
      appId: 999n,
    })
    expect(getApplicationByIDMock).toHaveBeenCalledWith(999n)
    expect(lookupApplicationsMock).toHaveBeenCalledWith(999n)
  })

  it('throws campaign-not-found when the indexer reports not found', async () => {
    lookupApplicationsDoMock.mockRejectedValue(new Error('application 999 not found'))
    await expect(fetchCampaignHeader(999n)).rejects.toMatchObject({
      type: 'lookup',
      code: 'campaign-not-found',
      operation: 'fetchCampaignHeader',
      appId: 999n,
    })
    expect(getApplicationByIDMock).toHaveBeenCalledWith(999n)
    expect(lookupApplicationsMock).toHaveBeenCalledWith(999n)
  })

  it('propagates a non-lookup algod error without querying the indexer', async () => {
    getApplicationDoMock.mockRejectedValue(new Error('socket hang up'))
    await expect(fetchCampaignHeader(CAMPAIGN_ID)).rejects.toThrow('socket hang up')
    expect(lookupApplicationsMock).not.toHaveBeenCalled()
  })

  it('does not rotate the indexer when algod fails a live read', async () => {
    let attempts = 0
    const failingAlgod = {
      getApplicationByID: () => ({
        do: () => {
          attempts += 1
          return Promise.reject(new Error('socket hang up'))
        },
      }),
    }
    const first = fakeAlgorand({ algod: failingAlgod, indexer: { lookupApplications: lookupApplicationsMock } })
    const second = fakeAlgorand({ algod: failingAlgod, indexer: { lookupApplications: lookupApplicationsMock } })
    configureTestSdk({ algorand: first, indexerClients: [first, second], registryAppId: REGISTRY_APP_ID })

    await expect(fetchCampaignHeader(CAMPAIGN_ID)).rejects.toThrow('socket hang up')
    expect(attempts).toBe(1)
    expect(getSdkConfig().algorand).toBe(first)
    expect(lookupApplicationsMock).not.toHaveBeenCalled()
  })

  it('rotates to the next indexer when the fallback lookup fails', async () => {
    const firstLookup = vi.fn<(...args: unknown[]) => unknown>()
    firstLookup.mockImplementation(() => ({
      includeAll: () => ({ do: () => Promise.reject(new Error('socket hang up')) }),
    }))
    const secondLookup = vi.fn<(...args: unknown[]) => unknown>()
    secondLookup.mockImplementation(() => ({
      includeAll: () => ({ do: () => Promise.resolve({ application: deletedApplication() }) }),
    }))
    const first = fakeAlgorand({ indexer: { lookupApplications: firstLookup } })
    const second = fakeAlgorand({ indexer: { lookupApplications: secondLookup } })
    configureTestSdk({ algorand: first, indexerClients: [first, second], registryAppId: REGISTRY_APP_ID })
    campaignBoxValueMock.mockResolvedValue(packedVaultBox(3_000_000n, 0n, VAULT_BOX_STATUS.open, 0n))

    const header = await fetchCampaignHeader(CAMPAIGN_ID)
    expect(header).toStrictEqual(expect.objectContaining({ id: CAMPAIGN_ID, deleted: true, raisedMicroAlgos: 3_000_000n }))
    expect(firstLookup).toHaveBeenCalledWith(CAMPAIGN_ID)
    expect(secondLookup).toHaveBeenCalledWith(CAMPAIGN_ID)
    expect(getSdkConfig().algorand).toBe(second)
  })

  it('propagates a non-lookup vault box error for a deleted campaign', async () => {
    mockDeletedCampaign()
    campaignBoxValueMock.mockRejectedValue(new Error('socket hang up'))
    await expect(fetchCampaignHeader(CAMPAIGN_ID)).rejects.toThrow('socket hang up')
  })

  it('deleted campaign without a creation round falls back to indexer creator and open status', async () => {
    getApplicationDoMock.mockRejectedValue(missingApplication())
    lookupApplicationsDoMock.mockResolvedValue({
      application: {
        id: CAMPAIGN_ID,
        deleted: true,
        params: { approvalProgram: new Uint8Array(), clearStateProgram: new Uint8Array() },
      },
    })
    campaignBoxValueMock.mockResolvedValue(packedVaultBox(3_000_000n, 0n, VAULT_BOX_STATUS.open, 0n))

    const header = await fetchCampaignHeader(CAMPAIGN_ID)
    expect(header).toStrictEqual({
      id: CAMPAIGN_ID,
      creator: '',
      title: '',
      metadataUri: '',
      goalMicroAlgos: 0n,
      deadlineSeconds: 0n,
      raisedMicroAlgos: 3_000_000n,
      status: 'open',
      deleted: true,
    })
    expect(searchForTransactionsMock).not.toHaveBeenCalled()
    expect(campaignBoxValueMock).toHaveBeenCalledWith(CAMPAIGN_ID)
  })

  it('deleted campaign with a creation round but no creator skips the creation search', async () => {
    getApplicationDoMock.mockRejectedValue(missingApplication())
    lookupApplicationsDoMock.mockResolvedValue({
      application: {
        id: CAMPAIGN_ID,
        deleted: true,
        createdAtRound: 100n,
        params: { approvalProgram: new Uint8Array(), clearStateProgram: new Uint8Array() },
      },
    })
    campaignBoxValueMock.mockResolvedValue(packedVaultBox(3_000_000n, 0n, VAULT_BOX_STATUS.open, 0n))

    const header = await fetchCampaignHeader(CAMPAIGN_ID)
    expect(header).toStrictEqual(expect.objectContaining({ creator: '', title: '', deleted: true, raisedMicroAlgos: 3_000_000n }))
    expect(searchForTransactionsMock).not.toHaveBeenCalled()
  })

  it('deleted campaign whose creation tx is missing from search falls back to the vault box', async () => {
    getApplicationDoMock.mockRejectedValue(missingApplication())
    lookupApplicationsDoMock.mockResolvedValue({
      application: {
        id: CAMPAIGN_ID,
        deleted: true,
        createdAtRound: 100n,
        params: { creator: 'SENDER', approvalProgram: new Uint8Array(), clearStateProgram: new Uint8Array() },
      },
    })
    mockSearch(() => ({ transactions: [] }))
    campaignBoxValueMock.mockResolvedValue(packedVaultBox(5_000_000n, 1_000_000n, VAULT_BOX_STATUS.failed, 0n))

    const header = await fetchCampaignHeader(CAMPAIGN_ID)
    expect(header).toStrictEqual({
      id: CAMPAIGN_ID,
      creator: 'SENDER',
      title: '',
      metadataUri: '',
      goalMicroAlgos: 0n,
      deadlineSeconds: 0n,
      raisedMicroAlgos: 4_000_000n,
      status: 'failed',
      deleted: true,
    })
    expect(searchQueries).toStrictEqual([{ address: 'SENDER', addressRole: 'sender', minRound: 100n, maxRound: 100n, limit: 1000 }])
  })

  it('deleted campaign whose creation tx has no args falls back to failed with zero raised', async () => {
    const { debug } = loggerMock
    setSdkLogger(loggerMock)
    getApplicationDoMock.mockRejectedValue(missingApplication())
    lookupApplicationsDoMock.mockResolvedValue({
      application: {
        id: CAMPAIGN_ID,
        deleted: true,
        createdAtRound: 100n,
        params: { creator: 'SENDER', approvalProgram: new Uint8Array(), clearStateProgram: new Uint8Array() },
      },
    })
    mockSearch(() => ({ transactions: [creationTransaction([])] }))
    campaignBoxValueMock.mockResolvedValue(undefined)

    const header = await fetchCampaignHeader(CAMPAIGN_ID)
    expect(header).toStrictEqual({
      id: CAMPAIGN_ID,
      creator: 'SENDER',
      title: '',
      metadataUri: '',
      goalMicroAlgos: 0n,
      deadlineSeconds: 0n,
      raisedMicroAlgos: 0n,
      status: 'failed',
      deleted: true,
    })
    expect(searchQueries).toHaveLength(1)
    expect(campaignBoxValueMock).toHaveBeenCalledWith(CAMPAIGN_ID)
    expect(debug).toHaveBeenCalledWith('campaign.recovered', {
      appId: '42',
      source: 'fallback',
      status: 'failed',
      raisedMicroAlgos: '0',
    })
  })

  it('recovers a claimed campaign from its delete and claim transactions when the vault box is gone', async () => {
    const { debug } = loggerMock
    setSdkLogger(loggerMock)
    mockDeletedCampaign({ createdAtRound: 100n, deletedAtRound: 200n })
    mockSearch((query) => {
      if (query.address !== undefined) return { transactions: [creationTransaction()] }
      if (query.minRound !== undefined) {
        return {
          transactions: [
            deletionTransaction([
              { paymentTransaction: { amount: 0n } },
              { applicationTransaction: { applicationId: VAULT_APP_ID, applicationArgs: [new Uint8Array([1, 2])] } },
              { applicationTransaction: { applicationId: VAULT_APP_ID } },
              { applicationTransaction: selectorArg(SELECTOR_VAULT_NOTIFY_DELETE) },
            ]),
          ],
        }
      }
      return {
        transactions: [
          // A call that only references the campaign as a foreign app cannot pass for its claim.
          { applicationTransaction: selectorArg(SELECTOR_CAMPAIGN_CLAIM, 999n) },
          {
            applicationTransaction: selectorArg(SELECTOR_CAMPAIGN_CLAIM, CAMPAIGN_ID),
            innerTxns: [
              {
                applicationTransaction: selectorArg(SELECTOR_VAULT_PAY_CLAIM, 999n),
                innerTxns: [{ paymentTransaction: { amount: 1n } }],
              },
              {
                applicationTransaction: selectorArg(SELECTOR_VAULT_PAY_CLAIM),
                innerTxns: [{ paymentTransaction: { amount: 7_000_000n } }],
              },
            ],
          },
        ],
      }
    })

    const header = await fetchCampaignHeader(CAMPAIGN_ID)
    expect(header).toStrictEqual({
      id: CAMPAIGN_ID,
      creator: 'SENDER',
      title: 'Deleted campaign',
      metadataUri: 'ipfs://x',
      goalMicroAlgos: 10_000_000n,
      deadlineSeconds: 2_000n,
      raisedMicroAlgos: 7_000_000n,
      status: 'claimed',
      deleted: true,
    })
    expect(searchQueries).toHaveLength(3)
    expect(searchQueries[0]).toStrictEqual({
      address: 'SENDER',
      addressRole: 'sender',
      minRound: 100n,
      maxRound: 100n,
      limit: 1000,
    })
    expect(searchQueries[1]).toStrictEqual({
      applicationID: CAMPAIGN_ID,
      minRound: 200n,
      maxRound: 200n,
      limit: 1000,
    })
    expect(searchQueries[2]).toMatchObject({
      applicationID: CAMPAIGN_ID,
      afterTime: new Date(1_999_000),
      maxRound: 200n,
      limit: 1000,
    })
    expect(debug).toHaveBeenCalledWith('campaign.recovered', {
      appId: '42',
      source: 'claim-history',
      status: 'claimed',
      raisedMicroAlgos: '7000000',
    })
  })

  it('bounds claim history by the delete round and pages until the claim call is found', async () => {
    mockDeletedCampaign({ createdAtRound: 100n, deletedAtRound: 200n })
    let page = 0
    mockSearch((query) => {
      if (query.address !== undefined) return { transactions: [creationTransaction()] }
      if (query.minRound !== undefined) {
        return { transactions: [deletionTransaction([{ applicationTransaction: selectorArg(SELECTOR_VAULT_NOTIFY_DELETE) }])] }
      }
      page += 1
      if (page === 1) {
        return {
          transactions: [{ applicationTransaction: selectorArg(SELECTOR_CAMPAIGN_CLAIM, 999n) }],
          nextToken: 'page-2',
        }
      }
      return {
        transactions: [
          {
            applicationTransaction: selectorArg(SELECTOR_CAMPAIGN_CLAIM, CAMPAIGN_ID),
            innerTxns: [
              {
                applicationTransaction: selectorArg(SELECTOR_VAULT_PAY_CLAIM),
                innerTxns: [{ paymentTransaction: { amount: 7_000_000n } }],
              },
            ],
          },
        ],
        nextToken: 'page-3',
      }
    })

    const header = await fetchCampaignHeader(CAMPAIGN_ID)

    expect(header).toStrictEqual(expect.objectContaining({ status: 'claimed', raisedMicroAlgos: 7_000_000n }))
    expect(page).toBe(2)
    const claimQueries = searchQueries.filter((query) => query.afterTime !== undefined)
    expect(claimQueries.map((query) => query.maxRound)).toStrictEqual([200n, 200n])
    expect(claimQueries.map((query) => query.nextToken)).toStrictEqual([undefined, 'page-2'])
  })

  it('keeps the failed fallback when the delete transaction is not a claimed delete', async () => {
    mockDeletedCampaign({ createdAtRound: 100n, deletedAtRound: 200n })
    mockSearch((query) => {
      if (query.address !== undefined) return { transactions: [creationTransaction()] }
      return { transactions: [deletionTransaction([{ applicationTransaction: selectorArg('09200848') }])] }
    })

    const header = await fetchCampaignHeader(CAMPAIGN_ID)
    expect(header).toStrictEqual(expect.objectContaining({ status: 'failed', raisedMicroAlgos: 0n }))
    expect(searchQueries).toHaveLength(2)
  })

  it('keeps the failed fallback when the deletion search has no delete transaction', async () => {
    mockDeletedCampaign({ createdAtRound: 100n, deletedAtRound: 200n })
    mockSearch((query) => {
      if (query.address !== undefined) return { transactions: [creationTransaction()] }
      return { transactions: [] }
    })

    const header = await fetchCampaignHeader(CAMPAIGN_ID)
    expect(header).toStrictEqual(expect.objectContaining({ status: 'failed', raisedMicroAlgos: 0n }))
    expect(searchQueries).toHaveLength(2)
  })

  it('recovers claimed status with a zero total when the deadline is unknown', async () => {
    mockDeletedCampaign({ deletedAtRound: 200n })
    mockSearch(() => ({ transactions: [deletionTransaction([{ applicationTransaction: selectorArg(SELECTOR_VAULT_NOTIFY_DELETE) }])] }))

    const header = await fetchCampaignHeader(CAMPAIGN_ID)
    expect(header).toStrictEqual(expect.objectContaining({ status: 'claimed', raisedMicroAlgos: 0n, title: '', goalMicroAlgos: 0n }))
    expect(searchQueries).toStrictEqual([{ applicationID: CAMPAIGN_ID, minRound: 200n, maxRound: 200n, limit: 1000 }])
  })

  it('keeps claimed status with a zero total when the claim transaction is missing', async () => {
    mockDeletedCampaign({ createdAtRound: 100n, deletedAtRound: 200n })
    mockSearch((query) => {
      if (query.address !== undefined) return { transactions: [creationTransaction()] }
      if (query.minRound !== undefined) {
        return { transactions: [deletionTransaction([{ applicationTransaction: selectorArg(SELECTOR_VAULT_NOTIFY_DELETE) }])] }
      }
      return { transactions: [] }
    })

    const header = await fetchCampaignHeader(CAMPAIGN_ID)
    expect(header).toStrictEqual(expect.objectContaining({ status: 'claimed', raisedMicroAlgos: 0n }))
  })

  it('keeps claimed status with a zero total when payClaim is missing', async () => {
    mockDeletedCampaign({ createdAtRound: 100n, deletedAtRound: 200n })
    mockSearch((query) => {
      if (query.address !== undefined) return { transactions: [creationTransaction()] }
      if (query.minRound !== undefined) {
        return { transactions: [deletionTransaction([{ applicationTransaction: selectorArg(SELECTOR_VAULT_NOTIFY_DELETE) }])] }
      }
      return { transactions: [{ applicationTransaction: selectorArg(SELECTOR_CAMPAIGN_CLAIM, CAMPAIGN_ID) }] }
    })

    const header = await fetchCampaignHeader(CAMPAIGN_ID)
    expect(header).toStrictEqual(expect.objectContaining({ status: 'claimed', raisedMicroAlgos: 0n }))
  })

  it('keeps claimed status with a zero total when the payout payment is missing', async () => {
    mockDeletedCampaign({ createdAtRound: 100n, deletedAtRound: 200n })
    mockSearch((query) => {
      if (query.address !== undefined) return { transactions: [creationTransaction()] }
      if (query.minRound !== undefined) {
        return { transactions: [deletionTransaction([{ applicationTransaction: selectorArg(SELECTOR_VAULT_NOTIFY_DELETE) }])] }
      }
      return {
        transactions: [
          {
            applicationTransaction: selectorArg(SELECTOR_CAMPAIGN_CLAIM, CAMPAIGN_ID),
            innerTxns: [{ applicationTransaction: selectorArg(SELECTOR_VAULT_PAY_CLAIM) }],
          },
        ],
      }
    })

    const header = await fetchCampaignHeader(CAMPAIGN_ID)
    expect(header).toStrictEqual(expect.objectContaining({ status: 'claimed', raisedMicroAlgos: 0n }))
  })

  it('reads startsAtSeconds for a live campaign and recovers it for a deleted campaign', async () => {
    getApplicationDoMock.mockResolvedValueOnce(liveApplication([...LIVE_GLOBAL_STATE, kv('startsAt', tealUint(1_500n))]))
    const scheduled = await fetchCampaignHeader(CAMPAIGN_ID)
    expect(scheduled.startsAtSeconds).toBe(1_500n)

    getApplicationDoMock.mockRejectedValueOnce(missingApplication())
    lookupApplicationsDoMock.mockResolvedValueOnce({ application: deletedApplication({ createdAtRound: 10n }) })
    mockSearch(() => ({
      transactions: [creationTransaction([...CREATION_ARGS, new Uint8Array([0, 0, 0, 0, 0, 0, 0x05, 0xdc])])],
    }))
    const deletedScheduled = await fetchCampaignHeader(CAMPAIGN_ID)
    expect(deletedScheduled.startsAtSeconds).toBe(1_500n)
  })

  it('retries transient transaction search failures when recovering a deleted campaign', async () => {
    vi.useFakeTimers()
    try {
      mockDeletedCampaign({ createdAtRound: 100n, deletedAtRound: 200n })
      let creationCalls = 0
      let deletionCalls = 0
      let claimCalls = 0
      mockSearch((query) => {
        if (query.address !== undefined) {
          creationCalls += 1
          if (creationCalls === 1) return Promise.reject(Object.assign(new Error('service unavailable'), { status: 503 }))
          return { transactions: [creationTransaction()] }
        }
        if (query.minRound !== undefined) {
          deletionCalls += 1
          if (deletionCalls === 1) return Promise.reject(Object.assign(new Error('rate limited'), { status: 429 }))
          return { transactions: [deletionTransaction([{ applicationTransaction: selectorArg(SELECTOR_VAULT_NOTIFY_DELETE) }])] }
        }
        claimCalls += 1
        return { transactions: [] }
      })

      const promise = fetchCampaignHeader(CAMPAIGN_ID)
      await vi.runAllTimersAsync()
      const header = await promise

      expect(header).toMatchObject({ title: 'Deleted campaign', status: 'claimed', raisedMicroAlgos: 0n })
      expect(creationCalls).toBe(2)
      expect(deletionCalls).toBe(2)
      expect(claimCalls).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })
})

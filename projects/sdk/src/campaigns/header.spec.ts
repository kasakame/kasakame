import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SELECTOR_CAMPAIGN_CLAIM, SELECTOR_VAULT_NOTIFY_DELETE, SELECTOR_VAULT_PAY_CLAIM } from '../chain/selectors.js'
import { VAULT_BOX_STATUS } from '../chain/vault.js'
import { setSdkLogger } from '../runtime/log.js'
import { kv, tealBytes, tealUint } from '../test/campaigns.js'
import { fakeAlgorand } from '../test/chain.js'
import { loggerMock } from '../test/logger.js'
import { configureTestSdk } from '../test/sdk.js'
import { campaignBoxValueMock, vaultBox as packedVaultBox } from '../transactions/test-fixtures.js'
import { fetchCampaignHeader } from './index.js'

const CAMPAIGN_ID = 42n
const VAULT_APP_ID = 2002n
const REGISTRY_APP_ID = 1001n

const { lookupApplicationsMock, lookupBlockMock, searchForTransactionsMock } = vi.hoisted(() => ({
  lookupApplicationsMock: vi.fn<(...args: unknown[]) => unknown>(),
  lookupBlockMock: vi.fn<(...args: unknown[]) => unknown>(),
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

interface TransactionPage {
  transactions: unknown[]
  nextToken?: string
}

function transactionSearch(getPage: () => TransactionPage, seen?: { maxRound: unknown[]; nextToken: unknown[] }): unknown {
  const builder = {
    applicationID: () => builder,
    afterTime: () => builder,
    maxRound: (round: unknown) => {
      seen?.maxRound.push(round)
      return builder
    },
    limit: () => builder,
    nextToken: (token: unknown) => {
      seen?.nextToken.push(token)
      return builder
    },
    do: () => Promise.resolve(getPage()),
  }
  return builder
}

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

function deletionBlock(innerTxns: unknown[]): unknown {
  return { transactions: [{ applicationTransaction: { applicationId: CAMPAIGN_ID, onCompletion: 'delete' }, innerTxns }] }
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

function liveApplication(globalState = LIVE_GLOBAL_STATE) {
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
  let lookupApplicationsDoMock: ReturnType<typeof vi.fn>
  let lookupBlockDoMock: ReturnType<typeof vi.fn>

  function mockDeletedCampaign(options: { createdAtRound?: bigint; deletedAtRound?: bigint; deletion: unknown }): void {
    lookupApplicationsDoMock.mockResolvedValue({ application: deletedApplication(options) })
    if (options.createdAtRound !== undefined) {
      lookupBlockDoMock.mockResolvedValueOnce({
        transactions: [{ createdApplicationIndex: CAMPAIGN_ID, applicationTransaction: { applicationArgs: CREATION_ARGS } }],
      })
    }
    lookupBlockDoMock.mockResolvedValueOnce(options.deletion)
    campaignBoxValueMock.mockResolvedValue(undefined)
  }

  beforeEach(() => {
    lookupApplicationsDoMock = vi.fn<(...args: unknown[]) => unknown>()
    lookupApplicationsDoMock.mockResolvedValue({ application: liveApplication() })
    lookupBlockDoMock = vi.fn<(...args: unknown[]) => unknown>()
    lookupBlockDoMock.mockResolvedValue({ transactions: [] })
    campaignBoxValueMock.mockResolvedValue(undefined)
    const lookupApplicationChain = { includeAll: () => lookupApplicationChain, do: lookupApplicationsDoMock }
    const lookupBlockChain = { do: lookupBlockDoMock }
    lookupApplicationsMock.mockImplementation(() => lookupApplicationChain)
    lookupBlockMock.mockImplementation(() => lookupBlockChain)
    searchForTransactionsMock.mockImplementation(() => transactionSearch(() => ({ transactions: [] })))
    configureTestSdk({
      algorand: fakeAlgorand({
        indexer: {
          lookupApplications: lookupApplicationsMock,
          lookupBlock: lookupBlockMock,
          searchForTransactions: searchForTransactionsMock,
        },
      }),
      registryAppId: REGISTRY_APP_ID,
    })
  })

  it('reads a live campaign from global state', async () => {
    const { debug } = loggerMock
    setSdkLogger(loggerMock)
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
    expect(lookupApplicationsMock).toHaveBeenCalledWith(CAMPAIGN_ID)
  })

  it('reads hardCapMicroAlgos from global state when non-zero', async () => {
    const app = liveApplication()
    app.params.globalState = [...app.params.globalState, kv('hardCap', tealUint(25_000_000n))]
    lookupApplicationsDoMock.mockResolvedValue({ application: app })

    const header = await fetchCampaignHeader(CAMPAIGN_ID)
    expect(header.hardCapMicroAlgos).toBe(25_000_000n)
  })

  it('live campaign with missing global-state keys falls back to zero/empty', async () => {
    lookupApplicationsDoMock.mockResolvedValue({
      application: {
        id: CAMPAIGN_ID,
        deleted: false,
        params: { creator: 'SENDER', approvalProgram: new Uint8Array(), clearStateProgram: new Uint8Array() },
      },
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

  it('live campaign with failed status maps to failed', async () => {
    lookupApplicationsDoMock.mockResolvedValue({
      application: {
        id: CAMPAIGN_ID,
        deleted: false,
        params: {
          creator: 'SENDER',
          approvalProgram: new Uint8Array(),
          clearStateProgram: new Uint8Array(),
          globalState: [kv('status', tealUint(1n))],
        },
      },
    })
    const header = await fetchCampaignHeader(CAMPAIGN_ID)
    expect(header).toStrictEqual(expect.objectContaining({ status: 'failed' }))
  })

  it('live campaign with claimed status maps to claimed', async () => {
    lookupApplicationsDoMock.mockResolvedValue({
      application: {
        id: CAMPAIGN_ID,
        deleted: false,
        params: {
          creator: 'SENDER',
          approvalProgram: new Uint8Array(),
          clearStateProgram: new Uint8Array(),
          globalState: [kv('status', tealUint(2n))],
        },
      },
    })
    const header = await fetchCampaignHeader(CAMPAIGN_ID)
    expect(header).toStrictEqual(expect.objectContaining({ status: 'claimed' }))
  })

  it('decodes a deleted campaign from its creation transaction and vault box', async () => {
    const { debug } = loggerMock
    setSdkLogger(loggerMock)
    campaignBoxValueMock.mockResolvedValue(packedVaultBox(7_000_000n, 1_000_000n, VAULT_BOX_STATUS.claimed, 1_500n))
    lookupApplicationsDoMock.mockResolvedValue({
      application: {
        id: CAMPAIGN_ID,
        deleted: true,
        createdAtRound: 100n,
        params: {
          creator: 'SENDER',
          approvalProgram: new Uint8Array(),
          clearStateProgram: new Uint8Array(),
          globalState: [],
        },
      },
    })
    lookupBlockDoMock.mockResolvedValue({
      transactions: [
        {
          id: 'tx-create',
          sender: 'SENDER',
          createdApplicationIndex: CAMPAIGN_ID,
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
    })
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
    expect(lookupBlockMock).toHaveBeenCalledWith(100n)
    expect(campaignBoxValueMock).toHaveBeenCalledWith(CAMPAIGN_ID)
    expect(debug).toHaveBeenCalledWith('campaign.recovered', {
      appId: '42',
      source: 'vault-box',
      status: 'claimed',
      raisedMicroAlgos: '6000000',
    })
  })

  it('returns a deleted campaign with no vault box as failed with zero raised', async () => {
    lookupApplicationsDoMock.mockResolvedValue({
      application: {
        id: CAMPAIGN_ID,
        deleted: true,
        createdAtRound: 100n,
        params: {
          creator: 'SENDER',
          approvalProgram: new Uint8Array(),
          clearStateProgram: new Uint8Array(),
          globalState: [],
        },
      },
    })
    lookupBlockDoMock.mockResolvedValue({
      transactions: [
        {
          id: 'tx-create',
          sender: 'SENDER',
          createdApplicationIndex: CAMPAIGN_ID,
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
    })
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
  })

  it('throws campaign-not-indexed for an unknown app id', async () => {
    lookupApplicationsDoMock.mockResolvedValue({ application: undefined })
    await expect(fetchCampaignHeader(999n)).rejects.toMatchObject({
      type: 'lookup',
      code: 'campaign-not-indexed',
      operation: 'fetchCampaignHeader',
      appId: 999n,
    })
  })

  it('throws campaign-not-found when the indexer reports not found', async () => {
    lookupApplicationsDoMock.mockRejectedValue(new Error('application 999 not found'))
    await expect(fetchCampaignHeader(999n)).rejects.toMatchObject({
      type: 'lookup',
      code: 'campaign-not-found',
      operation: 'fetchCampaignHeader',
      appId: 999n,
    })
  })

  it('propagates a non-lookup vault box error for a deleted campaign', async () => {
    lookupApplicationsDoMock.mockResolvedValue({ application: deletedApplication() })
    campaignBoxValueMock.mockRejectedValue(new Error('socket hang up'))
    await expect(fetchCampaignHeader(CAMPAIGN_ID)).rejects.toThrow('socket hang up')
  })

  it('deleted campaign without a creation round falls back to indexer creator and open status', async () => {
    lookupApplicationsDoMock.mockResolvedValue({
      application: {
        id: CAMPAIGN_ID,
        deleted: true,
        params: { approvalProgram: new Uint8Array(), clearStateProgram: new Uint8Array() },
      },
    })
    lookupBlockDoMock.mockResolvedValue({ transactions: [] })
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
    expect(lookupBlockMock).not.toHaveBeenCalled()
    expect(campaignBoxValueMock).toHaveBeenCalledWith(CAMPAIGN_ID)
  })

  it('deleted campaign whose creation tx is missing from the block stays open with zero raised', async () => {
    lookupApplicationsDoMock.mockResolvedValue({
      application: {
        id: CAMPAIGN_ID,
        deleted: true,
        createdAtRound: 100n,
        params: { creator: 'SENDER', approvalProgram: new Uint8Array(), clearStateProgram: new Uint8Array() },
      },
    })
    lookupBlockDoMock.mockResolvedValue({})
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
    expect(lookupBlockMock).toHaveBeenCalledWith(100n)
  })

  it('deleted campaign whose creation tx has no args falls back to failed with zero raised', async () => {
    const { debug } = loggerMock
    setSdkLogger(loggerMock)
    lookupApplicationsDoMock.mockResolvedValue({
      application: {
        id: CAMPAIGN_ID,
        deleted: true,
        createdAtRound: 100n,
        params: { creator: 'SENDER', approvalProgram: new Uint8Array(), clearStateProgram: new Uint8Array() },
      },
    })
    lookupBlockDoMock.mockResolvedValue({
      transactions: [
        {
          id: 'tx-create',
          sender: 'SENDER',
          createdApplicationIndex: CAMPAIGN_ID,
          applicationTransaction: { applicationId: 0n, applicationArgs: [] },
        },
      ],
    })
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
    expect(lookupBlockMock).toHaveBeenCalledWith(100n)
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
    mockDeletedCampaign({
      createdAtRound: 100n,
      deletedAtRound: 200n,
      deletion: {
        transactions: [
          {
            applicationTransaction: { applicationId: CAMPAIGN_ID, onCompletion: 'delete' },
            innerTxns: [
              { paymentTransaction: { amount: 0n } },
              { applicationTransaction: { applicationId: VAULT_APP_ID, applicationArgs: [new Uint8Array([1, 2])] } },
              { applicationTransaction: { applicationId: VAULT_APP_ID } },
              { applicationTransaction: selectorArg(SELECTOR_VAULT_NOTIFY_DELETE) },
            ],
          },
        ],
      },
    })
    const search = { maxRound: [] as unknown[], nextToken: [] as unknown[] }
    searchForTransactionsMock.mockImplementation(() =>
      transactionSearch(
        () => ({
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
        }),
        search,
      ),
    )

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
    expect(searchForTransactionsMock).toHaveBeenCalledOnce()
    expect(search.maxRound).toStrictEqual([200n])
    expect(debug).toHaveBeenCalledWith('campaign.recovered', {
      appId: '42',
      source: 'claim-history',
      status: 'claimed',
      raisedMicroAlgos: '7000000',
    })
  })

  it('bounds claim history by the delete round and pages until the claim call is found', async () => {
    mockDeletedCampaign({
      createdAtRound: 100n,
      deletedAtRound: 200n,
      deletion: deletionBlock([{ applicationTransaction: selectorArg(SELECTOR_VAULT_NOTIFY_DELETE) }]),
    })
    const search = { maxRound: [] as unknown[], nextToken: [] as unknown[] }
    let page = 0
    searchForTransactionsMock.mockImplementation(() =>
      transactionSearch(() => {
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
      }, search),
    )

    const header = await fetchCampaignHeader(CAMPAIGN_ID)

    expect(header).toStrictEqual(expect.objectContaining({ status: 'claimed', raisedMicroAlgos: 7_000_000n }))
    expect(page).toBe(2)
    expect(search.maxRound).toStrictEqual([200n, 200n])
    expect(search.nextToken).toStrictEqual(['page-2'])
  })

  it('keeps the failed fallback when the delete transaction is not a claimed delete', async () => {
    mockDeletedCampaign({
      createdAtRound: 100n,
      deletedAtRound: 200n,
      deletion: deletionBlock([{ applicationTransaction: selectorArg('09200848') }]),
    })

    const header = await fetchCampaignHeader(CAMPAIGN_ID)
    expect(header).toStrictEqual(expect.objectContaining({ status: 'failed', raisedMicroAlgos: 0n }))
    expect(searchForTransactionsMock).not.toHaveBeenCalled()
  })

  it('keeps the failed fallback when the deletion block has no delete transaction', async () => {
    mockDeletedCampaign({ createdAtRound: 100n, deletedAtRound: 200n, deletion: {} })

    const header = await fetchCampaignHeader(CAMPAIGN_ID)
    expect(header).toStrictEqual(expect.objectContaining({ status: 'failed', raisedMicroAlgos: 0n }))
    expect(searchForTransactionsMock).not.toHaveBeenCalled()
  })

  it('recovers claimed status with a zero total when the deadline is unknown', async () => {
    mockDeletedCampaign({
      deletedAtRound: 200n,
      deletion: deletionBlock([{ applicationTransaction: selectorArg(SELECTOR_VAULT_NOTIFY_DELETE) }]),
    })

    const header = await fetchCampaignHeader(CAMPAIGN_ID)
    expect(header).toStrictEqual(expect.objectContaining({ status: 'claimed', raisedMicroAlgos: 0n, title: '', goalMicroAlgos: 0n }))
    expect(searchForTransactionsMock).not.toHaveBeenCalled()
  })

  it('keeps claimed status with a zero total when the claim transaction is missing', async () => {
    mockDeletedCampaign({
      createdAtRound: 100n,
      deletedAtRound: 200n,
      deletion: deletionBlock([{ applicationTransaction: selectorArg(SELECTOR_VAULT_NOTIFY_DELETE) }]),
    })

    const header = await fetchCampaignHeader(CAMPAIGN_ID)
    expect(header).toStrictEqual(expect.objectContaining({ status: 'claimed', raisedMicroAlgos: 0n }))
  })

  it('keeps claimed status with a zero total when payClaim is missing', async () => {
    mockDeletedCampaign({
      createdAtRound: 100n,
      deletedAtRound: 200n,
      deletion: deletionBlock([{ applicationTransaction: selectorArg(SELECTOR_VAULT_NOTIFY_DELETE) }]),
    })
    searchForTransactionsMock.mockImplementation(() =>
      transactionSearch(() => ({ transactions: [{ applicationTransaction: selectorArg(SELECTOR_CAMPAIGN_CLAIM, CAMPAIGN_ID) }] })),
    )

    const header = await fetchCampaignHeader(CAMPAIGN_ID)
    expect(header).toStrictEqual(expect.objectContaining({ status: 'claimed', raisedMicroAlgos: 0n }))
  })

  it('keeps claimed status with a zero total when the payout payment is missing', async () => {
    mockDeletedCampaign({
      createdAtRound: 100n,
      deletedAtRound: 200n,
      deletion: deletionBlock([{ applicationTransaction: selectorArg(SELECTOR_VAULT_NOTIFY_DELETE) }]),
    })
    searchForTransactionsMock.mockImplementation(() =>
      transactionSearch(() => ({
        transactions: [
          {
            applicationTransaction: selectorArg(SELECTOR_CAMPAIGN_CLAIM, CAMPAIGN_ID),
            innerTxns: [{ applicationTransaction: selectorArg(SELECTOR_VAULT_PAY_CLAIM) }],
          },
        ],
      })),
    )

    const header = await fetchCampaignHeader(CAMPAIGN_ID)
    expect(header).toStrictEqual(expect.objectContaining({ status: 'claimed', raisedMicroAlgos: 0n }))
  })

  it('reads startsAtSeconds for a live campaign and recovers it for a deleted campaign', async () => {
    lookupApplicationsDoMock.mockResolvedValueOnce({
      application: liveApplication([...LIVE_GLOBAL_STATE, kv('startsAt', tealUint(1_500n))]),
    })
    const scheduled = await fetchCampaignHeader(CAMPAIGN_ID)
    expect(scheduled.startsAtSeconds).toBe(1_500n)

    lookupApplicationsDoMock.mockResolvedValueOnce({ application: deletedApplication({ createdAtRound: 10n }) })
    lookupBlockDoMock.mockResolvedValueOnce({
      transactions: [
        {
          createdApplicationIndex: CAMPAIGN_ID,
          applicationTransaction: { applicationArgs: [...CREATION_ARGS, new Uint8Array([0, 0, 0, 0, 0, 0, 0x05, 0xdc])] },
        },
      ],
    })
    const deletedScheduled = await fetchCampaignHeader(CAMPAIGN_ID)
    expect(deletedScheduled.startsAtSeconds).toBe(1_500n)
  })

  it('retries transient block lookup failures when recovering a deleted campaign', async () => {
    vi.useFakeTimers()
    try {
      lookupApplicationsDoMock.mockResolvedValueOnce({
        application: deletedApplication({ createdAtRound: 100n, deletedAtRound: 200n }),
      })
      lookupBlockDoMock
        .mockRejectedValueOnce(Object.assign(new Error('service unavailable'), { status: 503 }))
        .mockResolvedValueOnce({
          transactions: [{ createdApplicationIndex: CAMPAIGN_ID, applicationTransaction: { applicationArgs: CREATION_ARGS } }],
        })
        .mockRejectedValueOnce(Object.assign(new Error('rate limited'), { status: 429 }))
        .mockResolvedValueOnce(deletionBlock([{ applicationTransaction: selectorArg(SELECTOR_VAULT_NOTIFY_DELETE) }]))
      campaignBoxValueMock.mockResolvedValue(undefined)
      searchForTransactionsMock.mockImplementation(() => transactionSearch(() => ({ transactions: [] })))

      const promise = fetchCampaignHeader(CAMPAIGN_ID)
      await vi.runAllTimersAsync()
      const header = await promise

      expect(header).toMatchObject({ title: 'Deleted campaign', status: 'claimed', raisedMicroAlgos: 0n })
      expect(lookupBlockDoMock).toHaveBeenCalledTimes(4)
    } finally {
      vi.useRealTimers()
    }
  })
})

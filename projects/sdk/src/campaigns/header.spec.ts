import { VAULT_BOX_STATUS_CLAIMED_HEX, VAULT_BOX_STATUS_FAILED_HEX, VAULT_BOX_STATUS_OPEN_HEX } from '@kasakame/constants'
import algosdk from 'algosdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SELECTOR_CAMPAIGN_CLAIM, SELECTOR_VAULT_NOTIFY_DELETE, SELECTOR_VAULT_PAY_CLAIM } from '../claim-tree/selectors.js'
import type { SdkLogger } from '../runtime/log.js'
import { setSdkLogger } from '../runtime/log.js'
import { fetchCampaignHeader } from './index.js'

const VAULT_BOX_STATUS_OPEN = Number.parseInt(VAULT_BOX_STATUS_OPEN_HEX, 16)
const VAULT_BOX_STATUS_FAILED = Number.parseInt(VAULT_BOX_STATUS_FAILED_HEX, 16)
const VAULT_BOX_STATUS_CLAIMED = Number.parseInt(VAULT_BOX_STATUS_CLAIMED_HEX, 16)
const CAMPAIGN_ID = 42n
const REGISTRY_APP_ID = 1001n
const VAULT_APP_ID = 2002n

vi.mock('../runtime/config.js', () => ({
  getSdkConfig: () => ({
    algorand: {
      client: {
        indexer: {
          lookupApplications: (...args: unknown[]) => lookupApplicationsMock(...args),
          lookupBlock: (...args: unknown[]) => lookupBlockMock(...args),
          searchForTransactions: (...args: unknown[]) => searchForTransactionsMock(...args),
        },
      },
    },
    registryAppId: REGISTRY_APP_ID,
    vaultAppId: VAULT_APP_ID,
  }),
}))

const { lookupApplicationsMock, lookupBlockMock, searchForTransactionsMock } = vi.hoisted(() => ({
  lookupApplicationsMock: vi.fn<(...args: unknown[]) => unknown>(),
  lookupBlockMock: vi.fn<(...args: unknown[]) => unknown>(),
  searchForTransactionsMock: vi.fn<(...args: unknown[]) => unknown>(),
}))

vi.mock('../transactions/vault.js', () => ({
  fetchVaultBox: (...args: unknown[]) => fetchVaultBoxMock(...args),
}))

const { fetchVaultBoxMock } = vi.hoisted(() => ({
  fetchVaultBoxMock: vi.fn<(...args: unknown[]) => unknown>(),
}))

function tealUint(value: bigint): algosdk.indexerModels.TealValue {
  return new algosdk.indexerModels.TealValue({ bytes: new Uint8Array(), type: 2, uint: value })
}

function tealBytes(value: Uint8Array): algosdk.indexerModels.TealValue {
  return new algosdk.indexerModels.TealValue({ bytes: value, type: 1, uint: 0n })
}

function kv(key: string, value: algosdk.indexerModels.TealValue): algosdk.indexerModels.TealKeyValue {
  return new algosdk.indexerModels.TealKeyValue({ key: new TextEncoder().encode(key), value })
}

function hexBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2)
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16)
  }
  return bytes
}

function selectorArg(selector: string): { applicationArgs: Uint8Array[] } {
  return { applicationArgs: [hexBytes(selector)] }
}

function transactionSearch(getTransactions: () => unknown[]): unknown {
  const builder = {
    applicationID: () => builder,
    afterTime: () => builder,
    limit: () => builder,
    do: () => Promise.resolve({ transactions: getTransactions() }),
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

describe('fetchCampaignHeader', () => {
  let lookupApplicationsDoMock: ReturnType<typeof vi.fn>
  let lookupBlockDoMock: ReturnType<typeof vi.fn>

  afterEach(() => {
    setSdkLogger(undefined)
  })

  function mockDeletedCampaign(options: { createdAtRound?: bigint; deletedAtRound?: bigint; deletion: unknown }): void {
    lookupApplicationsDoMock.mockResolvedValue({ application: deletedApplication(options) })
    if (options.createdAtRound !== undefined) {
      lookupBlockDoMock.mockResolvedValueOnce({
        transactions: [{ createdApplicationIndex: CAMPAIGN_ID, applicationTransaction: { applicationArgs: CREATION_ARGS } }],
      })
    }
    lookupBlockDoMock.mockResolvedValueOnce(options.deletion)
    fetchVaultBoxMock.mockResolvedValue(undefined)
  }

  beforeEach(() => {
    lookupApplicationsDoMock = vi.fn<(...args: unknown[]) => unknown>()
    lookupApplicationsDoMock.mockResolvedValue({
      application: {
        id: CAMPAIGN_ID,
        deleted: false,
        params: {
          creator: 'SENDER',
          approvalProgram: new Uint8Array(),
          clearStateProgram: new Uint8Array(),
          globalState: [
            kv('title', tealBytes(new TextEncoder().encode('My first novel'))),
            kv('metadataUri', tealBytes(new TextEncoder().encode('ipfs://QmExample'))),
            kv('goal', tealUint(10_000_000n)),
            kv('deadline', tealUint(2_000n)),
            kv('raised', tealUint(5_000_000n)),
            kv('status', tealUint(0n)),
            kv('n', tealUint(3n)),
          ],
        },
      },
    })
    lookupBlockDoMock = vi.fn<(...args: unknown[]) => unknown>()
    lookupBlockDoMock.mockResolvedValue({ transactions: [] })
    fetchVaultBoxMock.mockResolvedValue(undefined)
    const lookupApplicationChain = { includeAll: () => lookupApplicationChain, do: lookupApplicationsDoMock }
    const lookupBlockChain = { do: lookupBlockDoMock }
    lookupApplicationsMock.mockImplementation(() => lookupApplicationChain)
    lookupBlockMock.mockImplementation(() => lookupBlockChain)
    searchForTransactionsMock.mockImplementation(() => transactionSearch(() => []))
  })

  it('reads a live campaign from global state', async () => {
    const header = await fetchCampaignHeader(CAMPAIGN_ID)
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
    const debug = vi.fn<SdkLogger['debug']>()
    setSdkLogger({
      debug,
      info: vi.fn<SdkLogger['info']>(),
      warn: vi.fn<SdkLogger['warn']>(),
      error: vi.fn<SdkLogger['error']>(),
    })
    const vaultBox = { paidIn: 7_000_000n, paidOut: 1_000_000n, status: VAULT_BOX_STATUS_CLAIMED, settledAt: 1_500n }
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
    fetchVaultBoxMock.mockResolvedValue(vaultBox)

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
    expect(fetchVaultBoxMock).toHaveBeenCalledWith(CAMPAIGN_ID)
    expect(debug).toHaveBeenCalledWith('campaign.recovered', {
      appId: '42',
      source: 'vault-box',
      status: 'claimed',
      raisedMicroAlgos: '6000000',
    })
  })

  it('returns a deleted campaign with no vault box as open with zero raised', async () => {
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
    fetchVaultBoxMock.mockResolvedValue(undefined)

    const header = await fetchCampaignHeader(CAMPAIGN_ID)
    expect(header).toStrictEqual({
      id: CAMPAIGN_ID,
      creator: 'SENDER',
      title: 'Deleted campaign',
      metadataUri: 'ipfs://x',
      goalMicroAlgos: 10_000_000n,
      deadlineSeconds: 2_000n,
      raisedMicroAlgos: 0n,
      status: 'open',
      deleted: true,
    })
  })

  it('returns undefined for an unknown app id', async () => {
    lookupApplicationsDoMock.mockResolvedValue({ application: undefined })
    const header = await fetchCampaignHeader(999n)
    expect(header).toBeUndefined()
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
    fetchVaultBoxMock.mockResolvedValue({ paidIn: 3_000_000n, paidOut: 0n, status: VAULT_BOX_STATUS_OPEN, settledAt: 0n })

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
    expect(fetchVaultBoxMock).toHaveBeenCalledWith(CAMPAIGN_ID)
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
    fetchVaultBoxMock.mockResolvedValue({ paidIn: 5_000_000n, paidOut: 1_000_000n, status: VAULT_BOX_STATUS_FAILED, settledAt: 0n })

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
    const debug = vi.fn<SdkLogger['debug']>()
    setSdkLogger({
      debug,
      info: vi.fn<SdkLogger['info']>(),
      warn: vi.fn<SdkLogger['warn']>(),
      error: vi.fn<SdkLogger['error']>(),
    })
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
    fetchVaultBoxMock.mockResolvedValue(undefined)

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
    expect(fetchVaultBoxMock).toHaveBeenCalledWith(CAMPAIGN_ID)
    expect(debug).toHaveBeenCalledWith('campaign.recovered', {
      appId: '42',
      source: 'fallback',
      status: 'failed',
      raisedMicroAlgos: '0',
    })
  })

  it('recovers a claimed campaign from its delete and claim transactions when the vault box is gone', async () => {
    const debug = vi.fn<SdkLogger['debug']>()
    setSdkLogger({
      debug,
      info: vi.fn<SdkLogger['info']>(),
      warn: vi.fn<SdkLogger['warn']>(),
      error: vi.fn<SdkLogger['error']>(),
    })
    mockDeletedCampaign({
      createdAtRound: 100n,
      deletedAtRound: 200n,
      deletion: {
        transactions: [
          {
            applicationTransaction: { applicationId: CAMPAIGN_ID, onCompletion: 'delete' },
            innerTxns: [
              { paymentTransaction: { amount: 0n } },
              { applicationTransaction: { applicationArgs: [new Uint8Array([1, 2])] } },
              { applicationTransaction: selectorArg(SELECTOR_VAULT_NOTIFY_DELETE) },
            ],
          },
        ],
      },
    })
    searchForTransactionsMock.mockImplementation(() =>
      transactionSearch(() => [
        {
          applicationTransaction: selectorArg(SELECTOR_CAMPAIGN_CLAIM),
          innerTxns: [
            {
              applicationTransaction: selectorArg(SELECTOR_VAULT_PAY_CLAIM),
              innerTxns: [{ paymentTransaction: { amount: 7_000_000n } }],
            },
          ],
        },
      ]),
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
    expect(debug).toHaveBeenCalledWith('campaign.recovered', {
      appId: '42',
      source: 'claim-history',
      status: 'claimed',
      raisedMicroAlgos: '7000000',
    })
  })

  it('keeps the open fallback when the delete transaction is not a claimed delete', async () => {
    mockDeletedCampaign({
      createdAtRound: 100n,
      deletedAtRound: 200n,
      deletion: deletionBlock([{ applicationTransaction: selectorArg('09200848') }]),
    })

    const header = await fetchCampaignHeader(CAMPAIGN_ID)
    expect(header).toStrictEqual(expect.objectContaining({ status: 'open', raisedMicroAlgos: 0n }))
    expect(searchForTransactionsMock).not.toHaveBeenCalled()
  })

  it('keeps the open fallback when the deletion block has no delete transaction', async () => {
    mockDeletedCampaign({ createdAtRound: 100n, deletedAtRound: 200n, deletion: {} })

    const header = await fetchCampaignHeader(CAMPAIGN_ID)
    expect(header).toStrictEqual(expect.objectContaining({ status: 'open', raisedMicroAlgos: 0n }))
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
      transactionSearch(() => [{ applicationTransaction: selectorArg(SELECTOR_CAMPAIGN_CLAIM) }]),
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
      transactionSearch(() => [
        {
          applicationTransaction: selectorArg(SELECTOR_CAMPAIGN_CLAIM),
          innerTxns: [{ applicationTransaction: selectorArg(SELECTOR_VAULT_PAY_CLAIM) }],
        },
      ]),
    )

    const header = await fetchCampaignHeader(CAMPAIGN_ID)
    expect(header).toStrictEqual(expect.objectContaining({ status: 'claimed', raisedMicroAlgos: 0n }))
  })
})

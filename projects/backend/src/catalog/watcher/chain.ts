import type { CampaignHeader, CampaignStatus } from '@kasakame/sdk'
import {
  campaignStatus,
  fetchCampaignHeader,
  fetchCampaignIds,
  fetchPledges,
  fetchSpends,
  fetchVaultBoxOrUndefined,
  isRegistered as isRegisteredOnChain,
  LOOKUP_CODES,
  SdkError,
} from '@kasakame/sdk'
import algosdk, { getApplicationAddress } from 'algosdk'
import { createHash } from 'node:crypto'
import type { WatcherEndpointConfig } from '../../startup.ts'
import type { DeploymentIds, IndexerTransaction } from './events.ts'
import { isAbortCall } from './events.ts'

const INDEXER_PAGE_LIMIT = 1000
const MISSING_CAMPAIGN_CODES = new Set<string>([LOOKUP_CODES.campaignNotFound, LOOKUP_CODES.campaignNotIndexed])
const UINT64_BYTES = 8
const REGISTRY_PROGRAM_HASH_KEY = 'campaignProgramHash'

interface IndexerTealValue {
  bytes?: Uint8Array
}

interface IndexerTealKeyValue {
  key: Uint8Array
  value: IndexerTealValue
}

interface IndexerApplicationParams {
  approvalProgram?: Uint8Array
  clearStateProgram?: Uint8Array
  globalState?: readonly IndexerTealKeyValue[]
}

interface IndexerApplication {
  deletedAtRound?: bigint
  params?: IndexerApplicationParams
}

/** Minimal algosdk indexer surface used by the catalog watcher. */
interface IndexerClientLike {
  makeHealthCheck: () => { do: () => Promise<{ round: bigint }> }
  lookupBlock: (round: bigint) => {
    do: () => Promise<{ timestamp: number; transactions?: readonly IndexerTransaction[] }>
    headerOnly: (headerOnly: boolean) => { do: () => Promise<{ timestamp: number }> }
  }
  lookupApplications: (appId: bigint) => {
    includeAll: (includeAll: boolean) => { do: () => Promise<{ application?: IndexerApplication }> }
  }
  searchForTransactions: () => SearchTransactionsLike
}

/** Minimal indexer transaction search builder used for app-scoped queries. */
interface SearchTransactionsLike {
  applicationID: (appId: bigint) => SearchTransactionsLike
  txType: (type: string) => SearchTransactionsLike
  minRound: (round: bigint) => SearchTransactionsLike
  maxRound: (round: bigint) => SearchTransactionsLike
  limit: (limit: number) => SearchTransactionsLike
  nextToken: (token: string) => SearchTransactionsLike
  do: () => Promise<{ transactions?: readonly IndexerTransaction[]; nextToken?: string }>
}

/** Chain reader dependencies for the catalog watcher. */
interface CatalogChain {
  listCampaignIds: () => Promise<bigint[]>
  fetchHeader: (appId: bigint) => Promise<CampaignHeader | null>
  fetchPledges: (appId: bigint) => Promise<readonly { backer: string }[]>
  fetchSpends: (appId: bigint) => Promise<readonly { position: number }[]>
  statusOf: (header: CampaignHeader, nowSeconds: bigint) => CampaignStatus
  getIndexerRound: () => Promise<bigint>
  getBlockTimestamp: (round: bigint) => Promise<bigint>
  fetchAppTransactions: (appId: bigint, minRound: bigint, maxRound: bigint) => Promise<readonly IndexerTransaction[]>
  hasAbortCall: (appId: bigint) => Promise<boolean>
  getDeleteTimestamp: (appId: bigint) => Promise<bigint | null>
  fetchVaultBalance: (appId: bigint) => Promise<bigint | null>
  isRegistered: (appId: bigint) => Promise<boolean>
  isDeploymentCampaign: (appId: bigint) => Promise<boolean | undefined>
}

/** Endpoint settings for the watcher's indexer and SDK configuration. */
interface WatcherChainConfig extends DeploymentIds {
  indexer: WatcherEndpointConfig
}

function createIndexerClient(endpoint: WatcherEndpointConfig): IndexerClientLike {
  return new algosdk.Indexer(endpoint.token ?? '', endpoint.server, endpoint.port)
}

function isMissingCampaignError(error: unknown): boolean {
  return error instanceof SdkError && error.code !== undefined && MISSING_CAMPAIGN_CODES.has(error.code)
}

async function searchTransactions(
  indexer: IndexerClientLike,
  appId: bigint,
  bounds?: { minRound: bigint; maxRound: bigint },
): Promise<IndexerTransaction[]> {
  let nextToken: string | undefined
  const seenTokens = new Set<string>()
  const transactions: IndexerTransaction[] = []
  for (;;) {
    let query = indexer.searchForTransactions().applicationID(appId).txType('appl').limit(INDEXER_PAGE_LIMIT)
    if (bounds !== undefined) query = query.minRound(bounds.minRound).maxRound(bounds.maxRound)
    if (nextToken !== undefined) query = query.nextToken(nextToken)
    const { transactions: page = [], nextToken: next } = await query.do()
    transactions.push(...page)
    if (next === undefined || next === '') return transactions
    if (seenTokens.has(next)) throw new Error(`indexer pagination did not advance for app ${appId.toString()}`)
    seenTokens.add(next)
    nextToken = next
  }
}

function globalBytes(state: readonly IndexerTealKeyValue[] | undefined, keyName: string): Uint8Array | undefined {
  for (const entry of state ?? []) {
    if (Buffer.from(entry.key).toString('utf8') === keyName) return entry.value.bytes
  }
  return undefined
}

// Local copy: @kasakame/sdk does not export its program-hash helper.
function campaignProgramHash(approval: Uint8Array, clear: Uint8Array): Uint8Array {
  const lengthPrefix = Buffer.alloc(UINT64_BYTES)
  lengthPrefix.writeBigUInt64BE(BigInt(approval.length))
  return createHash('sha256').update(lengthPrefix).update(approval).update(clear).digest()
}

/**
 * Build the production chain reader over the configured SDK session and indexer endpoints.
 *
 * @param config Registry/vault ids and indexer endpoint settings.
 * @param indexer Optional indexer client override for tests.
 * @returns The catalog chain reader.
 */
function createSdkChain(config: WatcherChainConfig, indexer: IndexerClientLike = createIndexerClient(config.indexer)): CatalogChain {
  const vaultAddress = getApplicationAddress(config.vaultAppId).toString()
  let registryHashPromise: Promise<Uint8Array | undefined> | undefined
  const loadRegistryHash = async (): Promise<Uint8Array | undefined> => {
    const registry = await indexer.lookupApplications(config.registryAppId).includeAll(true).do()
    return globalBytes(registry.application?.params?.globalState, REGISTRY_PROGRAM_HASH_KEY)
  }
  const expectedProgramHash = (): Promise<Uint8Array | undefined> => {
    registryHashPromise ??= loadRegistryHash().then(
      (result) => {
        if (result === undefined) registryHashPromise = undefined
        return result
      },
      (error: unknown) => {
        registryHashPromise = undefined
        throw error
      },
    )
    return registryHashPromise
  }
  return {
    async listCampaignIds() {
      const ids = await fetchCampaignIds()
      return [...ids].sort((left, right) => Number(left > right) - Number(left < right))
    },
    async fetchHeader(appId) {
      try {
        return await fetchCampaignHeader(appId)
      } catch (error) {
        if (isMissingCampaignError(error)) return null
        throw error
      }
    },
    fetchPledges: (appId) => fetchPledges(appId, vaultAddress),
    fetchSpends: (appId) => fetchSpends(appId, config.vaultAppId),
    statusOf: (header, nowSeconds) => campaignStatus(header, nowSeconds),
    async getIndexerRound() {
      const health = await indexer.makeHealthCheck().do()
      return health.round
    },
    async getBlockTimestamp(round) {
      const block = await indexer.lookupBlock(round).headerOnly(true).do()
      return BigInt(block.timestamp)
    },
    async fetchAppTransactions(appId, minRound, maxRound) {
      const transactions = await searchTransactions(indexer, appId, { minRound, maxRound })
      return transactions.filter((transaction) => transaction.applicationTransaction?.applicationId === appId)
    },
    async hasAbortCall(appId) {
      const transactions = await searchTransactions(indexer, appId)
      return transactions.some((transaction) => isAbortCall(transaction, appId))
    },
    async getDeleteTimestamp(appId) {
      const response = await indexer.lookupApplications(appId).includeAll(true).do()
      const deletedAtRound = response.application?.deletedAtRound
      if (deletedAtRound === undefined) return null
      const block = await indexer.lookupBlock(deletedAtRound).headerOnly(true).do()
      return BigInt(block.timestamp)
    },
    async fetchVaultBalance(appId) {
      const box = await fetchVaultBoxOrUndefined(appId)
      return box === undefined ? null : box.paidIn - box.paidOut
    },
    isRegistered: (appId) => isRegisteredOnChain(appId),
    async isDeploymentCampaign(appId) {
      const expected = await expectedProgramHash()
      if (expected === undefined) return
      const candidate = await indexer.lookupApplications(appId).includeAll(true).do()
      const params = candidate.application?.params
      if (params?.approvalProgram === undefined || params.clearStateProgram === undefined) return
      return Buffer.from(campaignProgramHash(params.approvalProgram, params.clearStateProgram)).equals(Buffer.from(expected))
    },
  }
}

export { createSdkChain }
export type { CatalogChain, IndexerApplication, IndexerClientLike, SearchTransactionsLike, WatcherChainConfig }

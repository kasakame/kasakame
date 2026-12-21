import type { CampaignHeader, CampaignStatus } from '@kasakame/sdk'
import {
  campaignStatus,
  fetchCampaignHeader,
  fetchCampaignIds,
  fetchPledges,
  fetchSpends,
  isRegistered,
  LOOKUP_CODES,
  SdkError,
} from '@kasakame/sdk'
import algosdk, { getApplicationAddress } from 'algosdk'
import type { IndexerTransaction } from './events.ts'
import { isAbortCall } from './events.ts'

const INDEXER_PAGE_LIMIT = 1000
const MAX_ABORT_SEARCH_PAGES = 20
const MISSING_CAMPAIGN_CODES = new Set<string>([LOOKUP_CODES.campaignNotFound, LOOKUP_CODES.campaignNotIndexed])

/** Minimal algosdk indexer surface used by the catalog watcher. */
interface IndexerClientLike {
  makeHealthCheck: () => { do: () => Promise<{ round: bigint }> }
  lookupBlock: (round: bigint) => {
    do: () => Promise<{ timestamp: number; transactions?: readonly IndexerTransaction[] }>
    headerOnly: (headerOnly: boolean) => { do: () => Promise<{ timestamp: number }> }
  }
  lookupApplications: (appId: bigint) => {
    includeAll: (includeAll: boolean) => { do: () => Promise<{ application?: { deletedAtRound?: bigint } }> }
  }
  searchForTransactions: () => SearchTransactionsLike
}

/** Minimal indexer transaction search builder used for abort history checks. */
interface SearchTransactionsLike {
  applicationID: (appId: bigint) => SearchTransactionsLike
  txType: (type: string) => SearchTransactionsLike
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
  getBlock: (round: bigint) => Promise<{ timestamp: bigint; transactions: readonly IndexerTransaction[] }>
  getBlockTimestamp: (round: bigint) => Promise<bigint>
  hasAbortCall: (appId: bigint) => Promise<boolean>
  getDeleteTimestamp: (appId: bigint) => Promise<bigint | null>
  isRegistered: (appId: bigint) => Promise<boolean>
}

/** Endpoint settings for the watcher's indexer and SDK configuration. */
interface WatcherChainConfig {
  vaultAppId: bigint
  indexer: { server: string; port?: string; token?: string }
}

function resolveIndexerPort(endpoint: WatcherChainConfig['indexer']): string {
  if (endpoint.port !== undefined) return endpoint.port
  const url = new URL(endpoint.server)
  if (url.port !== '') return url.port
  return url.protocol === 'https:' ? '443' : '80'
}

function createIndexerClient(endpoint: WatcherChainConfig['indexer']): IndexerClientLike {
  // algosdk defaults an undefined port to 8080, so pin the URL's own port or protocol default.
  return new algosdk.Indexer(endpoint.token ?? '', endpoint.server, resolveIndexerPort(endpoint))
}

function isMissingCampaignError(error: unknown): boolean {
  return error instanceof SdkError && error.code !== undefined && MISSING_CAMPAIGN_CODES.has(error.code)
}

/**
 * Build the production chain reader over the configured SDK session and indexer endpoints.
 *
 * @param config Vault id and indexer endpoint settings.
 * @param indexer Optional indexer client override for tests.
 * @returns The catalog chain reader.
 */
function createSdkChain(config: WatcherChainConfig, indexer: IndexerClientLike = createIndexerClient(config.indexer)): CatalogChain {
  const vaultAddress = getApplicationAddress(config.vaultAppId).toString()
  return {
    async listCampaignIds() {
      const ids = await fetchCampaignIds()
      return [...ids].sort((left, right) => (left < right ? -1 : 1))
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
    async getBlock(round) {
      const block = await indexer.lookupBlock(round).do()
      return { timestamp: BigInt(block.timestamp), transactions: block.transactions ?? [] }
    },
    async getBlockTimestamp(round) {
      const block = await indexer.lookupBlock(round).headerOnly(true).do()
      return BigInt(block.timestamp)
    },
    async hasAbortCall(appId) {
      let nextToken: string | undefined
      for (let page = 0; page < MAX_ABORT_SEARCH_PAGES; page += 1) {
        let query = indexer.searchForTransactions().applicationID(appId).txType('appl').limit(INDEXER_PAGE_LIMIT)
        if (nextToken !== undefined) query = query.nextToken(nextToken)
        const { transactions = [], nextToken: next } = await query.do()
        if (transactions.some((transaction) => isAbortCall(transaction, appId))) return true
        if (next === undefined) return false
        nextToken = next
      }
      return false
    },
    async getDeleteTimestamp(appId) {
      const response = await indexer.lookupApplications(appId).includeAll(true).do()
      const deletedAtRound = response.application?.deletedAtRound
      if (deletedAtRound === undefined) return null
      const block = await indexer.lookupBlock(deletedAtRound).headerOnly(true).do()
      return BigInt(block.timestamp)
    },
    isRegistered: (appId) => isRegistered(appId),
  }
}

export { createSdkChain }
export type { CatalogChain, IndexerClientLike, SearchTransactionsLike, WatcherChainConfig }

import type algosdk from 'algosdk'
import { u64beDecode } from '../chain/bytes.js'
import { mapInChunks } from '../chain/concurrency.js'
import { eachPage } from '../chain/pages.js'
import { read, startRead } from '../chain/reads.js'
import { SELECTOR_VAULT_CREDIT, SELECTOR_VAULT_REFUND, selectorOf } from '../chain/selectors.js'
import type { BackerLeaf, SpendOptions } from '../claim-tree/index.js'
import { loadMyLeaves } from '../claim-tree/indexer/load.js'
import { FETCH_MY_PLEDGES } from '../operations.js'
import { getSdkConfig } from '../runtime/config.js'

const INDEXER_PAGE_LIMIT = 1000

/**
 * The campaign id declared by a configured-vault credit or refund call, or undefined for unrelated or malformed calls.
 *
 * @param transaction Indexer transaction.
 * @param vaultAppId Configured vault app id.
 * @returns The declared campaign id, when valid.
 */
function declaredCampaign(transaction: algosdk.indexerModels.Transaction, vaultAppId: bigint): bigint | undefined {
  const appCall = transaction.applicationTransaction
  if (appCall?.applicationId !== vaultAppId || appCall.onCompletion !== 'noop') return undefined
  const args = appCall.applicationArgs
  const selector = selectorOf(args)
  if (selector !== SELECTOR_VAULT_CREDIT && selector !== SELECTOR_VAULT_REFUND) return undefined
  const raw = args?.[1]
  if (raw === undefined) return undefined
  try {
    return u64beDecode(raw)
  } catch {
    return undefined
  }
}

/**
 * Find the deployment campaigns a viewer has interacted with by paging their sender calls to the configured vault.
 *
 * @param address Viewer address.
 * @param vaultAppId Configured vault app id.
 * @returns Unique campaign app ids, ascending.
 */
async function discoverViewerCampaigns(address: string, vaultAppId: bigint): Promise<bigint[]> {
  const { indexer } = getSdkConfig().algorand.client
  const campaignIds = new Set<bigint>()
  await eachPage(
    async (nextToken) => {
      let query = indexer.searchForTransactions().address(address).addressRole('sender').applicationID(vaultAppId).limit(INDEXER_PAGE_LIMIT)
      if (nextToken !== undefined) query = query.nextToken(nextToken)
      const { transactions, nextToken: token } = await query.do()
      return { items: transactions, nextToken: token }
    },
    (transactions) => {
      for (const transaction of transactions) {
        const campaignId = declaredCampaign(transaction, vaultAppId)
        if (campaignId !== undefined) campaignIds.add(campaignId)
      }
    },
  )
  return [...campaignIds].sort((left, right) => (left < right ? -1 : 1))
}

/**
 * Discover the viewer's deployment campaigns from their vault history and replay live leaves only for those campaigns.
 *
 * @param address Viewer's Algorand address.
 * @param options Vault fallback control, passed to each campaign replay.
 * @returns Live leaves keyed by campaign app id, ascending; fully spent campaigns map to `[]`.
 */
export async function fetchMyPledges(address: string, options: SpendOptions = {}): Promise<Map<bigint, BackerLeaf[]>> {
  const readLog = startRead(FETCH_MY_PLEDGES)
  const pledges = await read({ operation: FETCH_MY_PLEDGES }, async () => {
    const { vaultAppId } = getSdkConfig()
    const campaignIds = await discoverViewerCampaigns(address, vaultAppId)
    const entries = await mapInChunks(
      campaignIds,
      async (campaignId) => [campaignId, await loadMyLeaves(campaignId, address, options)] as const,
    )
    return new Map(entries)
  })
  const count = [...pledges.values()].reduce((total, leaves) => total + leaves.length, 0)
  readLog.success({ address, campaigns: pledges.size, count })
  return pledges
}

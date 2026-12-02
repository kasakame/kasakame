import type algosdk from 'algosdk'
import type { SpendOptions } from '../claim-tree/index.js'
import { loadMyLeaves } from '../claim-tree/indexer/load.js'
import { fetchChainTimestamp } from '../runtime/clock.js'
import { getSdkConfig } from '../runtime/config.js'
import { logReadSkipped, readWithClassification } from '../transactions/read.js'
import { VAULT_BOX_STATUS_FAILED, fetchVaultBox } from '../transactions/vault.js'
import { setCachedCampaigns } from './cache.js'
import { isCampaignApp } from './decode.js'
import { fetchRegisteredCampaignIds } from './discovery.js'
import { headerFromApplication } from './header.js'
import type { CampaignViewModel } from './view.js'
import { campaignFromHeader, toCampaignViewModel } from './view.js'

const APPLICATION_PAGE_LIMIT = 100

/**
 * Fetch the connected wallet's live pledge total for a campaign: the sum of their unspent leaves, rebuilt from history (see `claim-tree/`).
 *
 * @param appId Campaign application id.
 * @param address Viewer's Algorand address.
 * @param options Vault fallback control.
 * @returns Pledge in microAlgos, or undefined if the backer has no live leaves.
 */
export function fetchMyPledge(appId: bigint, address: string, options: SpendOptions = {}): Promise<bigint | undefined> {
  return readWithClassification({ operation: 'fetchMyPledge', appId }, async () => {
    const leaves = await loadMyLeaves(appId, address, options)
    if (leaves.length === 0) return
    return leaves.reduce((sum, leaf) => sum + leaf.amount, 0n)
  })
}

/**
 * Attach the viewer's live pledge to a campaign view, using the vault fallback only for failed campaigns.
 *
 * @param campaign Campaign view.
 * @param viewerAddress Viewer's Algorand address, if any.
 * @returns The campaign with its pledge, when any.
 */
async function withMyPledge(campaign: CampaignViewModel, viewerAddress?: string): Promise<CampaignViewModel> {
  if (viewerAddress === undefined) return campaign
  const vaultFallback = campaign.status === 'failed' && (await fetchVaultBox(campaign.id))?.status === VAULT_BOX_STATUS_FAILED
  const myPledge = await fetchMyPledge(campaign.id, viewerAddress, { vaultFallback })
  if (myPledge === undefined) return campaign
  return { ...campaign, myPledgeMicroAlgos: myPledge }
}

/**
 * List all campaigns. With a Registry, look each registered id up directly and keep readable campaigns when one lookup fails; without one, scan applications (small chains only).
 *
 * @param viewerAddress Connected wallet address, if any.
 * @returns The campaigns with the chain timestamp used to derive them.
 */
export function listCampaigns(viewerAddress?: string): Promise<{ campaigns: CampaignViewModel[]; nowSeconds: bigint }> {
  return readWithClassification({ operation: 'listCampaigns' }, async () => {
    const registryId = getSdkConfig().registryAppId
    if (registryId <= 0n) {
      // No registry: fall back to scanning indexed applications for our global-state keys (no app-name filter exists); only viable on small chains (docs/frontend.md).
      const { indexer } = getSdkConfig().algorand.client
      const now = await fetchChainTimestamp()
      const applications: algosdk.indexerModels.Application[] = []
      let nextToken: string | undefined
      do {
        let query = indexer.searchForApplications().limit(APPLICATION_PAGE_LIMIT)
        if (nextToken !== undefined) query = query.nextToken(nextToken)
        const { applications: page, nextToken: token } = await query.do()
        applications.push(...page)
        nextToken = token
      } while (nextToken !== undefined)

      const campaigns: CampaignViewModel[] = []
      for (const app of applications) {
        if (!isCampaignApp(app)) continue
        campaigns.push(await withMyPledge(toCampaignViewModel(app, now), viewerAddress))
      }
      const result = { campaigns, nowSeconds: now }
      setCachedCampaigns(result)
      return result
    }

    // Timestamp and registry are independent: fetch together so first paint waits on one round-trip, not two.
    const [now, registered] = await Promise.all([fetchChainTimestamp(), fetchRegisteredCampaignIds(registryId)])
    // One bad id must not blank the list: the per-id read logs its own failure and the readable campaigns stay.
    const settled = await Promise.allSettled([...registered].map(async (id) => getCampaign(id, now, viewerAddress)))
    const campaigns = settled
      .filter((result): result is PromiseFulfilledResult<CampaignViewModel | undefined> => result.status === 'fulfilled')
      .map((result) => result.value)
      .filter((campaign): campaign is CampaignViewModel => campaign !== undefined && campaign.deleted !== true)
    const result = { campaigns, nowSeconds: now }
    setCachedCampaigns(result)
    return result
  })
}

/**
 * Fetch a single campaign by app id.
 *
 * @param appId Campaign application id.
 * @param nowSeconds Current UNIX timestamp (seconds).
 * @param viewerAddress Connected wallet address, if any.
 * @returns The campaign, or undefined if not found or not a campaign app.
 */
export function getCampaign(appId: bigint, nowSeconds: bigint, viewerAddress?: string): Promise<CampaignViewModel | undefined> {
  return readWithClassification({ operation: 'getCampaign', appId, skip: 'not-found' }, async () => {
    // Deleted apps are excluded by default - include them so the detail page renders the deleted state (backers refund from the vault after deletion).
    const response = await getSdkConfig().algorand.client.indexer.lookupApplications(appId).includeAll(true).do()
    const app = response.application
    if (!app) {
      logReadSkipped('getCampaign', 'not-found', appId)
      return
    }
    if (app.deleted === true) {
      // Global state is gone: recover from history so this agrees with what the deleted section of the list renders.
      return campaignFromHeader(await headerFromApplication(app), nowSeconds)
    }
    if (!isCampaignApp(app)) {
      logReadSkipped('getCampaign', 'not-a-campaign', appId)
      return
    }

    return withMyPledge(toCampaignViewModel(app, nowSeconds), viewerAddress)
  })
}

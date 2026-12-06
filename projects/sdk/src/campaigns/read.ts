import type algosdk from 'algosdk'
import { fetchChainTimestamp } from '../chain/clock.js'
import { logLookupSkip, logReadSuccess, read } from '../chain/reads.js'
import type { VaultBoxView } from '../chain/vault.js'
import { fetchVaultBox, VAULT_BOX_STATUS_FAILED } from '../chain/vault.js'
import type { SpendOptions } from '../claim-tree/index.js'
import { loadMyLeaves } from '../claim-tree/indexer/load.js'
import type { SdkErrorCode } from '../codes.js'
import { LOOKUP_CODES } from '../codes.js'
import type { SdkErrorType } from '../errors.js'
import { lookupError, SdkError } from '../errors.js'
import { FETCH_CAMPAIGN, FETCH_MY_PLEDGE_TOTAL, LIST_CAMPAIGNS } from '../operations.js'
import { getSdkConfig } from '../runtime/config.js'
import { setCachedCampaigns } from './cache.js'
import { fetchRegisteredCampaignIds } from './discovery.js'
import { headerFromApplication } from './header.js'
import type { CampaignViewModel } from './view.js'
import { campaignFromApplication, campaignFromHeader } from './view.js'

const APPLICATION_PAGE_LIMIT = 100

/** A registered campaign whose read failed while listing. */
export interface CampaignReadFailure {
  /** Campaign application id. */
  appId: bigint
  /** Classified failure type. */
  type: SdkErrorType
  /** Contract assert or lookup code, when known. */
  code?: SdkErrorCode
}

/** Campaign list with the chain timestamp and any per-campaign failures. */
export interface CampaignListResult {
  /** Campaigns that read successfully and are not deleted. */
  campaigns: CampaignViewModel[]
  /** Chain timestamp used to derive the campaigns. */
  nowSeconds: bigint
  /** Registered campaigns whose read failed. */
  failures: CampaignReadFailure[]
}

/**
 * Classify a per-campaign failure for the list result; the read already logged its own `read.failed`.
 *
 * @param appId Campaign application id.
 * @param error The caught failure.
 * @returns The structured failure summary.
 */
function readFailure(appId: bigint, error: unknown): CampaignReadFailure {
  /* v8 ignore next - public reads always throw SdkError; the fallback keeps one foreign throw from failing the list */
  if (!(error instanceof SdkError)) return { appId, type: 'unknown' }
  return { appId, type: error.type, ...(error.code === undefined ? {} : { code: error.code }) }
}

/**
 * Log a completed single campaign read.
 *
 * @param campaign The campaign view model.
 * @param started Start time in epoch milliseconds.
 */
function logCampaignRead(campaign: CampaignViewModel, started: number): void {
  logReadSuccess(FETCH_CAMPAIGN, {
    appId: campaign.id.toString(),
    deleted: campaign.deleted === true,
    status: campaign.status,
    durationMs: Date.now() - started,
  })
}

/**
 * Log a completed list with its counts.
 *
 * @param registryAppId Registry application id, or 0 without one.
 * @param registeredCount Registered ids the list considered.
 * @param result The list result.
 * @param started Start time in epoch milliseconds.
 */
function logCampaignList(registryAppId: bigint, registeredCount: number, result: CampaignListResult, started: number): void {
  logReadSuccess(LIST_CAMPAIGNS, {
    registryAppId: registryAppId.toString(),
    registeredCount,
    returnedCount: result.campaigns.length,
    failedCount: result.failures.length,
    durationMs: Date.now() - started,
  })
}

/**
 * Fetch the connected wallet's live pledge total for a campaign: the sum of their unspent leaves, rebuilt from history (see `claim-tree/`).
 *
 * @param appId Campaign application id.
 * @param address Viewer's Algorand address.
 * @param options Vault fallback control.
 * @returns Pledge in microAlgos; `0n` when the backer has no live leaves.
 */
export async function fetchMyPledgeTotal(appId: bigint, address: string, options: SpendOptions = {}): Promise<bigint> {
  const started = Date.now()
  const amount = await read({ operation: FETCH_MY_PLEDGE_TOTAL, appId }, async () => {
    const leaves = await loadMyLeaves(appId, address, options)
    return leaves.reduce((sum, leaf) => sum + leaf.amount, 0n)
  })
  logReadSuccess(FETCH_MY_PLEDGE_TOTAL, {
    appId: appId.toString(),
    hasPledge: amount > 0n,
    amount: amount.toString(),
    durationMs: Date.now() - started,
  })
  return amount
}

/**
 * Attach the viewer's live pledge to a campaign view, using the vault fallback only for failed campaigns.
 *
 * @param campaign Campaign view.
 * @param viewerAddress Viewer's Algorand address, if any.
 * @returns The campaign with its pledge, when any.
 */
async function attachMyPledge(campaign: CampaignViewModel, viewerAddress?: string): Promise<CampaignViewModel> {
  if (viewerAddress === undefined) return campaign
  let box: VaultBoxView | undefined
  if (campaign.status === 'failed') {
    try {
      box = await fetchVaultBox(campaign.id)
    } catch (error) {
      if (!(error instanceof SdkError && error.code === LOOKUP_CODES.vaultBoxMissing)) throw error
    }
  }
  const vaultFallback = box?.status === VAULT_BOX_STATUS_FAILED
  const myPledge = await fetchMyPledgeTotal(campaign.id, viewerAddress, { vaultFallback })
  if (myPledge === 0n) return campaign
  return { ...campaign, myPledgeMicroAlgos: myPledge }
}

/**
 * List campaigns by scanning indexed applications, for a session without a Registry (small chains only).
 *
 * @param viewerAddress Connected wallet address, if any.
 * @returns The campaigns and the chain timestamp used to derive them.
 */
async function listWithoutRegistry(viewerAddress?: string): Promise<{ campaigns: CampaignViewModel[]; nowSeconds: bigint }> {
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
    const campaign = campaignFromApplication(app, now)
    if (campaign === undefined) continue
    campaigns.push(await attachMyPledge(campaign, viewerAddress))
  }
  return { campaigns, nowSeconds: now }
}

/** A registered campaign read paired with its id, or the failure that replaced it. */
type CampaignRead = { id: bigint; campaign: CampaignViewModel | undefined } | { id: bigint; failure: CampaignReadFailure }

/**
 * List campaigns by direct lookup of every registered id.
 *
 * @param registryId Registry application id.
 * @param viewerAddress Connected wallet address, if any.
 * @returns The list result and the registered id count.
 */
async function listRegistered(
  registryId: bigint,
  viewerAddress?: string,
): Promise<{ result: CampaignListResult; registeredCount: number }> {
  // Timestamp and registry are independent: fetch together so first paint waits on one round-trip, not two.
  const [now, registered] = await Promise.all([fetchChainTimestamp(), fetchRegisteredCampaignIds(registryId)])
  // One bad id must not blank the list: the per-id read logs its own failure and the readable campaigns stay.
  const reads: CampaignRead[] = await Promise.all(
    [...registered].map(async (id) => {
      try {
        return { id, campaign: await fetchCampaign(id, now, viewerAddress) }
      } catch (error) {
        if (error instanceof SdkError && error.type === 'lookup') return { id, campaign: undefined }
        return { id, failure: readFailure(id, error) }
      }
    }),
  )
  const campaigns: CampaignViewModel[] = []
  const failures: CampaignReadFailure[] = []
  for (const entry of reads) {
    if ('failure' in entry) {
      failures.push(entry.failure)
    } else if (entry.campaign !== undefined && entry.campaign.deleted !== true) {
      campaigns.push(entry.campaign)
    }
  }
  return { result: { campaigns, nowSeconds: now, failures }, registeredCount: registered.size }
}

/**
 * List all campaigns. With a Registry, look each registered id up directly and keep readable campaigns when one lookup fails; without one, scan applications (small chains only).
 *
 * @param viewerAddress Connected wallet address, if any.
 * @returns The campaigns, the chain timestamp used to derive them, and any per-campaign failures.
 */
export function listCampaigns(viewerAddress?: string): Promise<CampaignListResult> {
  const started = Date.now()
  return read({ operation: LIST_CAMPAIGNS }, async () => {
    const registryId = getSdkConfig().registryAppId
    if (registryId <= 0n) {
      const { campaigns, nowSeconds } = await listWithoutRegistry(viewerAddress)
      const result = { campaigns, nowSeconds, failures: [] }
      logCampaignList(registryId, 0, result, started)
      setCachedCampaigns(result)
      return result
    }
    const { result, registeredCount } = await listRegistered(registryId, viewerAddress)
    logCampaignList(registryId, registeredCount, result, started)
    setCachedCampaigns(result)
    return result
  })
}

/** A campaign read, or the expected lookup outcome that replaced it. */
type CampaignLookup = { campaign: CampaignViewModel } | { missing: 'not-indexed' | typeof LOOKUP_CODES.notACampaign }

/**
 * Fetch a single campaign by app id.
 *
 * @param appId Campaign application id.
 * @param nowSeconds Current UNIX timestamp (seconds).
 * @param viewerAddress Connected wallet address, if any.
 * @returns The campaign.
 * @throws {SdkError} With `type: 'lookup'` and code `campaign-not-found`, `campaign-not-indexed`, or `not-a-campaign`.
 */
export async function fetchCampaign(appId: bigint, nowSeconds: bigint, viewerAddress?: string): Promise<CampaignViewModel> {
  const started = Date.now()
  const lookup = await read(
    { operation: FETCH_CAMPAIGN, appId, skip: LOOKUP_CODES.campaignNotFound },
    async (): Promise<CampaignLookup> => {
      // Deleted apps are excluded by default - include them so the detail page renders the deleted state (backers refund from the vault after deletion).
      const response = await getSdkConfig().algorand.client.indexer.lookupApplications(appId).includeAll(true).do()
      const app = response.application
      if (!app) {
        logLookupSkip(FETCH_CAMPAIGN, LOOKUP_CODES.campaignNotIndexed, appId)
        return { missing: 'not-indexed' }
      }
      if (app.deleted === true) {
        // Global state is gone: recover from history so this agrees with what the deleted section of the list renders.
        const campaign = campaignFromHeader(await headerFromApplication(app), nowSeconds)
        logCampaignRead(campaign, started)
        return { campaign }
      }

      const campaign = campaignFromApplication(app, nowSeconds)
      if (campaign === undefined) {
        logLookupSkip(FETCH_CAMPAIGN, LOOKUP_CODES.notACampaign, appId)
        return { missing: LOOKUP_CODES.notACampaign }
      }
      const withPledge = await attachMyPledge(campaign, viewerAddress)
      logCampaignRead(withPledge, started)
      return { campaign: withPledge }
    },
  )
  if (lookup === undefined) throw lookupError(FETCH_CAMPAIGN, LOOKUP_CODES.campaignNotFound, appId)
  if ('missing' in lookup) {
    throw lookupError(FETCH_CAMPAIGN, lookup.missing === 'not-indexed' ? LOOKUP_CODES.campaignNotIndexed : LOOKUP_CODES.notACampaign, appId)
  }
  return lookup.campaign
}

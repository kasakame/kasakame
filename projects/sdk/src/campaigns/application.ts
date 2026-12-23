import { withIndexerRotation } from '../chain/reads.js'
import { retryTransient } from '../chain/retry.js'
import { classifyError } from '../errors.js'
import { getSdkConfig } from '../runtime/config.js'
import type { CampaignApplication } from './decode.js'

function readIndexerApplication(appId: bigint): Promise<CampaignApplication | undefined> {
  return withIndexerRotation(async () => {
    const { indexer } = getSdkConfig().algorand.client
    const response = await retryTransient(() => indexer.lookupApplications(appId).includeAll(true).do())
    return response.application
  })
}

/**
 * Read a campaign application from algod, falling back to the indexer with deleted apps included when algod reports it absent.
 *
 * @param appId Campaign application id.
 * @returns The algod or indexer application, or undefined when the indexer has no application.
 */
export async function readCampaignApplication(appId: bigint): Promise<CampaignApplication | undefined> {
  const { algorand } = getSdkConfig()
  try {
    return await retryTransient(() => algorand.client.algod.getApplicationByID(appId).do())
  } catch (error) {
    if (classifyError(error).type !== 'lookup') throw error
  }
  // Deleted apps are absent from algod and excluded by indexer defaults; includeAll keeps their history.
  return readIndexerApplication(appId)
}

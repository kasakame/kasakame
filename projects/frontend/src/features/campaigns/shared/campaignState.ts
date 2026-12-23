import type { CampaignViewModel } from '../../../lib/campaign'

/** Optional funding cap and live room left for one campaign. */
export interface CampaignCapacity {
  hardCapMicroAlgos: bigint
  remainingCapacityMicroAlgos: bigint
}

/**
 * Return the scheduled start while a campaign is open and has not started yet.
 *
 * @param campaign Campaign view model.
 * @param nowSeconds Current chain timestamp (seconds).
 * @returns Scheduled start UNIX seconds, or undefined for immediate or already-started campaigns.
 */
export function campaignScheduledStart(campaign: CampaignViewModel, nowSeconds: bigint): bigint | undefined {
  return campaign.status === 'open' && campaign.startsAtSeconds !== undefined && campaign.startsAtSeconds > nowSeconds
    ? campaign.startsAtSeconds
    : undefined
}

/**
 * Return the funding cap and remaining pledge room for a capped campaign.
 *
 * @param campaign Campaign view model.
 * @returns Cap details, or undefined when the campaign is uncapped or the supplied fields are incomplete.
 */
export function campaignCapacity(campaign: CampaignViewModel): CampaignCapacity | undefined {
  const { hardCapMicroAlgos, remainingCapacityMicroAlgos } = campaign
  if (hardCapMicroAlgos === undefined || hardCapMicroAlgos === 0n || remainingCapacityMicroAlgos === undefined) return undefined
  return { hardCapMicroAlgos, remainingCapacityMicroAlgos }
}

/**
 * Whether an open capped campaign has used up its remaining capacity.
 *
 * @param campaign Campaign view model.
 * @returns True when the campaign is open and no pledge room remains.
 */
export function campaignCapReached(campaign: CampaignViewModel): boolean {
  return campaign.status === 'open' && campaignCapacity(campaign)?.remainingCapacityMicroAlgos === 0n
}

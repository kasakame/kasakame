/**
 * Frontend SDK read facade: the campaign read model (registry reads, state decode, list/detail mapping, deleted-campaign recovery, caches) lives in `@kasakame/sdk`.
 */

export {
  campaignFromHeader,
  campaignStatus,
  clearCachedCampaigns,
  fetchCampaign,
  fetchCampaignHeader,
  fetchCampaignIds,
  fetchMyLeaves,
  fetchMyPledgeTotal,
  getCachedCampaigns,
  listCampaigns,
  setCachedCampaigns,
} from '@kasakame/sdk'
export type { CampaignHeader, CampaignListOptions, CampaignListResult, CampaignStatus, CampaignViewModel } from '@kasakame/sdk'

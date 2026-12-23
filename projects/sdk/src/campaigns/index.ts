/**
 * Campaign read model: maps algod and indexer responses into a `CampaignViewModel`, derived from the same public state the contract reads and writes (see docs/campaign.md and docs/frontend.md).
 */

export { clearCachedCampaigns, getCachedCampaigns, setCachedCampaigns } from './cache.js'
export { decodeGlobalState } from './decode.js'
export { fetchCampaignIds, fetchRegisteredCampaignIds, isRegistered } from './discovery.js'
export { fetchCampaignHeader } from './header.js'
export { fetchCampaign, fetchMyPledgeTotal, listCampaigns } from './read.js'
export type { CampaignListOptions, CampaignListResult, CampaignReadFailure } from './read.js'
export { campaignFromApplication, campaignFromHeader, campaignStatus } from './view.js'
export type { CampaignHeader, CampaignStatus, CampaignViewModel } from './view.js'
export { fetchMyPledges } from './viewer.js'

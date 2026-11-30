import type { CampaignStatus, CampaignViewModel } from '../lib/campaign'

export const CAMPAIGN_NOW_SECONDS = 1_000_000_000n

/**
 * A campaign view model with the test defaults; override one field per case.
 *
 * @param status Campaign display status.
 * @param overrides Fields to replace.
 * @returns The campaign view model.
 */
export function campaignViewModel(status: CampaignStatus, overrides: Partial<CampaignViewModel> = {}): CampaignViewModel {
  return {
    id: 42n,
    creator: 'CREATOR',
    title: '',
    metadataUri: '',
    goalMicroAlgos: 10_000_000n,
    raisedMicroAlgos: 10_000_000n,
    deadlineSeconds: CAMPAIGN_NOW_SECONDS + 86_400n,
    status,
    claimed: false,
    ...overrides,
  }
}

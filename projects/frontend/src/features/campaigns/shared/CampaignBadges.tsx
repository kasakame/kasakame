import type { CampaignViewModel } from '../../../lib/campaign'
import { campaignCapReached, campaignScheduledStart } from './campaignState'
import { campaignStatusBadge } from './statusBadge'

interface CampaignBadgesProps {
  campaign: CampaignViewModel
  nowSeconds: bigint
}

const CampaignBadges = ({ campaign, nowSeconds }: CampaignBadgesProps) => (
  <span className="flex flex-wrap justify-end gap-1">
    {campaign.deleted === true && (
      <span className="rounded-full border border-line bg-mist px-2 py-0.5 text-badge font-bold tracking-wider text-muted uppercase">
        deleted
      </span>
    )}
    {campaignScheduledStart(campaign, nowSeconds) !== undefined && (
      <span className="rounded-full border border-line bg-mist px-2 py-0.5 text-badge font-bold tracking-wider text-teal-dark uppercase">
        scheduled
      </span>
    )}
    {campaignCapReached(campaign) && (
      <span className="rounded-full border border-line bg-mist px-2 py-0.5 text-badge font-bold tracking-wider text-warning uppercase">
        max goal reached
      </span>
    )}
    <span
      className={`rounded-full px-2 py-0.5 text-badge font-bold tracking-wider text-white uppercase ${campaignStatusBadge[campaign.status]}`}
    >
      {campaign.status}
    </span>
  </span>
)

export default CampaignBadges

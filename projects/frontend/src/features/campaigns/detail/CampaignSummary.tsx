import type { CampaignViewModel } from '../../../lib/campaign'
import { VALIDATION_COPY } from '../../../lib/errors'
import { formatAlgo, formatCountdown, formatDeadline } from '../../../lib/format'
import CampaignBadges from '../shared/CampaignBadges'
import CampaignImage from '../shared/CampaignImage'
import { campaignCapacity, campaignCapReached, campaignScheduledStart } from '../shared/campaignState'
import type { CampaignMetadata } from '../shared/metadata'
import ProgressBar from '../shared/ProgressBar'
import type { WindowInfo } from './refundWindow'

interface CampaignSummaryProps {
  campaign: CampaignViewModel
  nowSeconds: bigint
  metadata: CampaignMetadata | null
  percent: number
  title: string
  windowInfo: WindowInfo | null
}

const CampaignSummary = ({ campaign, nowSeconds, metadata, percent, title, windowInfo }: CampaignSummaryProps) => {
  const scheduledStartsAt = campaignScheduledStart(campaign, nowSeconds)
  const capacity = campaignCapacity(campaign)
  const capReached = campaignCapReached(campaign)

  return (
    <>
      <div className="flex items-start justify-between gap-2">
        <h2 className="m-0 mb-1 text-2xl">{title}</h2>
        <CampaignBadges campaign={campaign} nowSeconds={nowSeconds} />
      </div>
      <p className="text-sm text-muted">App id {campaign.id.toString()}</p>

      <div className="mb-4 text-sm break-all text-muted">
        Created by {campaign.creator}
        {campaign.metadataUri !== '' && <span className="break-all text-teal-dark"> · {campaign.metadataUri}</span>}
      </div>

      <CampaignImage
        metadataUri={campaign.metadataUri}
        title={title}
        metadata={metadata}
        className="mb-4 max-h-80 w-full rounded-md object-cover"
      />
      {metadata?.description && <p className="mb-4 text-sm text-muted">{metadata.description}</p>}
      {metadata?.category && <p className="mb-4 text-sm text-muted">Category: {metadata.category}</p>}

      <ProgressBar title={title} percent={percent} />
      <p className="text-sm text-muted">
        {formatAlgo(campaign.raisedMicroAlgos)} ALGO raised of {formatAlgo(campaign.goalMicroAlgos)} ALGO goal
      </p>

      <dl className="my-4 grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-4">
        {scheduledStartsAt !== undefined && (
          <>
            <div>
              <dt className="text-xs tracking-label text-muted uppercase">Starts</dt>
              <dd className="m-0 text-sm font-semibold">{formatDeadline(scheduledStartsAt)}</dd>
            </div>
            <div>
              <dt className="text-xs tracking-label text-muted uppercase">Starts in</dt>
              <dd className="m-0 text-sm font-semibold">{formatCountdown(scheduledStartsAt, nowSeconds)}</dd>
            </div>
          </>
        )}
        <div>
          <dt className="text-xs tracking-label text-muted uppercase">Deadline</dt>
          <dd className="m-0 text-sm font-semibold">{formatDeadline(campaign.deadlineSeconds)}</dd>
        </div>
        <div>
          <dt className="text-xs tracking-label text-muted uppercase">Time left</dt>
          <dd className="m-0 text-sm font-semibold">{formatCountdown(campaign.deadlineSeconds, nowSeconds)}</dd>
        </div>
        <div>
          <dt className="text-xs tracking-label text-muted uppercase">Your pledge</dt>
          <dd className="m-0 text-sm font-semibold">
            {campaign.myPledgeMicroAlgos === undefined ? '-' : `${formatAlgo(campaign.myPledgeMicroAlgos)} ALGO`}
          </dd>
        </div>
        {capacity !== undefined && (
          <>
            <div>
              <dt className="text-xs tracking-label text-muted uppercase">Max Goal</dt>
              <dd className="m-0 text-sm font-semibold">{formatAlgo(capacity.hardCapMicroAlgos)} ALGO</dd>
            </div>
            <div>
              <dt className="text-xs tracking-label text-muted uppercase">Remaining capacity</dt>
              <dd className="m-0 text-sm font-semibold">{formatAlgo(capacity.remainingCapacityMicroAlgos)} ALGO</dd>
            </div>
          </>
        )}
      </dl>

      {capReached && <p className="mb-4 rounded-md border border-line bg-mist p-3 text-sm text-muted">{VALIDATION_COPY.maxGoalReached}</p>}

      {campaign.status === 'failed' && windowInfo && (
        <p className="rounded-md border border-line bg-mist p-3 text-sm text-muted">
          Refunds are open until {formatDeadline(windowInfo.endsAt)}. After that, unclaimed funds go to {windowInfo.sweepTarget}. Each
          refund is one pledge at a time.
        </p>
      )}
    </>
  )
}

export default CampaignSummary

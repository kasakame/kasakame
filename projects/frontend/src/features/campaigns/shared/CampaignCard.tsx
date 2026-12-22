import { memo } from 'react'
import type { CampaignViewModel } from '../../../lib/campaign'
import { formatAlgo, formatCountdown, formatDeadline } from '../../../lib/format'
import CampaignImage from './CampaignImage'
import type { CampaignMetadata } from './metadata'
import ProgressBar from './ProgressBar'
import { campaignStatusBadge } from './statusBadge'

interface CampaignCardProps {
  campaign: CampaignViewModel
  /** Chain timestamp (seconds) for the countdown - never wall-clock (see `fetchChainTimestamp`). */
  nowSeconds: bigint
  onSelect: (id: bigint) => void
  /** Heading element matching the surrounding section. */
  as?: 'h2' | 'h3'
  /** Metadata already served by the backend catalog, when available. */
  metadata?: CampaignMetadata | null | undefined
}

const PERCENT = 100

const CampaignCard = memo(function CampaignCard({ campaign, nowSeconds, onSelect, as = 'h2', metadata }: CampaignCardProps) {
  const percent = campaign.goalMicroAlgos > 0n ? Number((campaign.raisedMicroAlgos * BigInt(PERCENT)) / campaign.goalMicroAlgos) : 0
  const pledgeLine =
    campaign.myPledgeMicroAlgos !== undefined && campaign.myPledgeMicroAlgos > 0n
      ? `Your pledge: ${formatAlgo(campaign.myPledgeMicroAlgos)} ALGO`
      : null
  const titleId = `campaign-title-${campaign.id.toString()}`
  const Heading = as

  return (
    <article aria-labelledby={titleId} className="relative rounded-lg border border-line bg-card p-4 hover:border-teal">
      <div className="mb-3 flex items-center justify-between">
        <span className="text-sm font-semibold text-muted">#{campaign.id.toString()}</span>
        <span className="flex items-center gap-2">
          {campaign.deleted === true && (
            <span className="rounded-full border border-line bg-mist px-2 py-0.5 text-badge font-bold tracking-wider text-muted uppercase">
              deleted
            </span>
          )}
          <span
            className={`rounded-full px-2 py-0.5 text-badge font-bold tracking-wider text-white uppercase ${campaignStatusBadge[campaign.status]}`}
          >
            {campaign.status}
          </span>
        </span>
      </div>

      <Heading id={titleId} className="m-0 mb-3 text-lg font-semibold text-ink">
        <button
          type="button"
          className="cursor-pointer text-left font-[inherit] after:absolute after:inset-0"
          onClick={() => {
            onSelect(campaign.id)
          }}
        >
          {campaign.title}
        </button>
      </Heading>

      <CampaignImage
        metadataUri={campaign.metadataUri}
        title={campaign.title}
        metadata={metadata}
        className="mb-3 h-40 w-full rounded-md object-cover"
      />

      <ProgressBar title={campaign.title} percent={percent} />

      <dl className="m-0 grid grid-cols-2 gap-2">
        <div>
          <dt className="text-xs tracking-label text-muted uppercase">Raised</dt>
          <dd className="m-0 text-sm font-semibold">{formatAlgo(campaign.raisedMicroAlgos)} ALGO</dd>
        </div>
        <div>
          <dt className="text-xs tracking-label text-muted uppercase">Goal</dt>
          <dd className="m-0 text-sm font-semibold">{formatAlgo(campaign.goalMicroAlgos)} ALGO</dd>
        </div>
        <div>
          <dt className="text-xs tracking-label text-muted uppercase">Deadline</dt>
          <dd className="m-0 text-sm font-semibold">{formatDeadline(campaign.deadlineSeconds)}</dd>
        </div>
        <div>
          <dt className="text-xs tracking-label text-muted uppercase">Ends in</dt>
          <dd className="m-0 text-sm font-semibold">{formatCountdown(campaign.deadlineSeconds, nowSeconds)}</dd>
        </div>
      </dl>

      <p className={`mt-3 mb-0 text-sm font-semibold text-teal-dark${pledgeLine === null ? ' invisible' : ''}`}>{pledgeLine ?? ' '}</p>
    </article>
  )
})

export default CampaignCard

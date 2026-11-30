import type { CampaignViewModel } from '../../../lib/campaign'
import { formatAlgo, formatCountdown, formatDeadline } from '../../../lib/format'
import CampaignImage from '../shared/CampaignImage'
import type { CampaignMetadata } from '../shared/metadata'
import type { WindowInfo } from './useCampaignDetail'

const PERCENT = 100

const badgeBg: Record<CampaignViewModel['status'], string> = {
  open: 'bg-badge-open',
  successful: 'bg-badge-successful',
  failed: 'bg-badge-failed',
}

interface CampaignSummaryProps {
  campaign: CampaignViewModel
  nowSeconds: bigint
  metadata: CampaignMetadata | null
  percent: number
  title: string
  windowInfo: WindowInfo | null
}

const CampaignSummary = ({ campaign, nowSeconds, metadata, percent, title, windowInfo }: CampaignSummaryProps) => (
  <>
    <div className="flex items-center justify-between">
      <h2 className="m-0 mb-1 text-2xl">{title}</h2>
      <span className={`rounded-full px-2 py-0.5 text-badge font-bold tracking-wider text-white uppercase ${badgeBg[campaign.status]}`}>
        {campaign.status}
      </span>
    </div>
    <p className="text-sm text-muted">App id {campaign.id.toString()}</p>

    <div className="mb-4 text-sm break-all text-muted">
      Created by {campaign.creator}
      {campaign.metadataUri !== '' && <span className="break-all text-teal-dark"> · {campaign.metadataUri}</span>}
    </div>

    <CampaignImage metadataUri={campaign.metadataUri} title={title} className="mb-4 max-h-80 w-full rounded-md object-cover" />
    {metadata?.description && <p className="mb-4 text-sm text-muted">{metadata.description}</p>}
    {metadata?.category && <p className="mb-4 text-sm text-muted">Category: {metadata.category}</p>}

    <div className="mb-3 h-2 overflow-hidden rounded-full bg-line">
      <div data-testid="progress-fill" className="h-full bg-teal" style={{ width: `${String(Math.min(percent, PERCENT))}%` }} />
    </div>
    <p className="text-sm text-muted">
      {formatAlgo(campaign.raisedMicroAlgos)} ALGO raised of {formatAlgo(campaign.goalMicroAlgos)} ALGO goal
    </p>

    <dl className="my-4 grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-4">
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
    </dl>

    {campaign.status === 'failed' && windowInfo && (
      <p className="rounded-md border border-line bg-mist p-3 text-sm text-muted">
        Refunds are open until {formatDeadline(windowInfo.endsAt)}. After that, unclaimed funds go to {windowInfo.sweepTarget}. Each refund
        is one pledge at a time.
      </p>
    )}
  </>
)

export default CampaignSummary

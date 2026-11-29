import type { CampaignViewModel } from '../../lib/campaign'
import { explorerTxUrl } from '../../lib/explorer'
import { formatAlgo, formatCountdown, formatDeadline } from '../../lib/format'
import type { CampaignMetadata } from '../../lib/metadata'
import type { BackerLeaf, WriteConfirmation } from '../../lib/transaction'
import CampaignImage from './CampaignImage'
import type { WindowInfo } from './useCampaignDetail'

const NETWORK_FEE_ALGO = '≈0.004–0.018 ALGO'
const DELETE_FEE_ALGO = '≈0.005 ALGO'
const PERCENT = 100

export const ConfirmationLine = ({ confirmation }: { confirmation: WriteConfirmation | null }) => {
  const txId = confirmation?.txIds[0]
  if (confirmation === null || txId === undefined) return null
  const round = confirmation.confirmedRound
  return (
    <p className="mt-3 mb-0 text-sm text-muted">
      Confirmed{round === undefined ? '' : ` in round ${round.toString()}`} ·{' '}
      <a className="text-teal underline" href={explorerTxUrl(txId)} target="_blank" rel="noreferrer">
        View transaction
      </a>
    </p>
  )
}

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

export const CampaignSummary = ({ campaign, nowSeconds, metadata, percent, title, windowInfo }: CampaignSummaryProps) => (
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

    <CampaignImageLine campaign={campaign} title={title} metadata={metadata} />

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

const CampaignImageLine = ({
  campaign,
  title,
  metadata,
}: {
  campaign: CampaignViewModel
  title: string
  metadata: CampaignMetadata | null
}) => (
  <>
    <CampaignImage metadataUri={campaign.metadataUri} title={title} className="mb-4 max-h-80 w-full rounded-md object-cover" />
    {metadata?.description && <p className="mb-4 text-sm text-muted">{metadata.description}</p>}
    {metadata?.category && <p className="mb-4 text-sm text-muted">Category: {metadata.category}</p>}
  </>
)

const SPEND_TEXT = {
  cancel: { busy: 'Withdrawing…', label: 'Cancel pledge', fee: 'per cancellation' },
  refund: { busy: 'Refunding…', label: 'Refund my pledge', fee: 'per refund' },
} as const

interface PledgeSpendListProps {
  leaves: BackerLeaf[]
  kind: 'cancel' | 'refund'
  busy: boolean
  busyAction: string | null
  onSpend: (leaf: BackerLeaf, kind: 'cancel' | 'refund') => void
}

export const PledgeSpendList = ({ leaves, kind, busy, busyAction, onSpend }: PledgeSpendListProps) => {
  if (leaves.length === 0) return null
  const text = SPEND_TEXT[kind]
  return (
    <div className="mt-5 border-t border-line pt-5">
      <h3 className="m-0 mb-3 text-lg">Your pledges</h3>
      {leaves.map((leaf) => (
        <div key={leaf.position} className="flex items-center justify-between gap-2 py-2">
          <span>
            Pledge #{leaf.position.toString()}: {formatAlgo(leaf.amount)} ALGO
          </span>
          <button
            type="button"
            className="cursor-pointer rounded-md border border-teal bg-teal px-4 py-2 text-sm text-white hover:border-teal-dark hover:bg-teal-dark disabled:cursor-not-allowed disabled:opacity-50"
            disabled={busy}
            onClick={() => {
              onSpend(leaf, kind)
            }}
          >
            {busy && busyAction === `${kind}-${leaf.position.toString()}` ? text.busy : text.label}
          </button>
        </div>
      ))}
      <p className="text-sm text-muted">
        Network fee {NETWORK_FEE_ALGO} {text.fee}.
      </p>
    </div>
  )
}

interface DeletedCampaignProps {
  campaign: CampaignViewModel
  title: string
  windowInfo: WindowInfo | null
  leaves: BackerLeaf[]
  busy: boolean
  busyAction: string | null
  message: string | null
  confirmation: WriteConfirmation | null
  onBack: () => void
  onSpend: (leaf: BackerLeaf, kind: 'cancel' | 'refund') => void
}

export const DeletedCampaign = ({
  campaign,
  title,
  windowInfo,
  leaves,
  busy,
  busyAction,
  message,
  confirmation,
  onBack,
  onSpend,
}: DeletedCampaignProps) => (
  <div>
    <button
      type="button"
      className="mb-4 cursor-pointer rounded-md border border-teal bg-teal px-4 py-2 text-sm text-white hover:border-teal-dark hover:bg-teal-dark disabled:cursor-not-allowed disabled:opacity-50"
      onClick={onBack}
    >
      ← Back to campaigns
    </button>
    <div className="rounded-lg border border-line bg-card p-6">
      <h2 className="m-0 mb-1 text-2xl">{title} has been deleted</h2>
      <p className="mb-4 text-sm text-muted">
        App id {campaign.id.toString()}
        {campaign.creator !== '' && <> · Created by {campaign.creator}</>}
      </p>
      {campaign.raisedMicroAlgos > 0n && (
        <p className="text-sm text-muted">{formatAlgo(campaign.raisedMicroAlgos)} ALGO in pledges is still unrefunded.</p>
      )}
      <p className="rounded-md border border-line bg-mist p-3 text-sm text-muted">
        Its on-chain state is gone, but the vault still holds live pledges until the refund window closes. Refund below - each refund comes
        straight from the vault.
      </p>
      {windowInfo && (
        <p className="mt-3 rounded-md border border-line bg-mist p-3 text-sm text-muted">
          Refunds are open until {formatDeadline(windowInfo.endsAt)}. After that, unclaimed funds go to {windowInfo.sweepTarget}.
        </p>
      )}
      <PledgeSpendList leaves={leaves} kind="refund" busy={busy} busyAction={busyAction} onSpend={onSpend} />
      {message && <p className="mt-3 mb-0 text-sm text-muted">{message}</p>}
      <ConfirmationLine confirmation={confirmation} />
    </div>
  </div>
)

interface DeleteSectionProps {
  busy: boolean
  busyAction: string | null
  onDelete: () => void
}

export const DeleteSection = ({ busy, busyAction, onDelete }: DeleteSectionProps) => (
  <div className="mt-5 border-t border-line pt-5">
    <button
      type="button"
      className="cursor-pointer rounded-md border border-danger bg-danger px-4 py-2 text-sm text-white hover:brightness-90 disabled:cursor-not-allowed disabled:opacity-50"
      disabled={busy}
      onClick={onDelete}
    >
      {busy && busyAction === 'delete' ? 'Deleting…' : 'Delete campaign'}
    </button>
    <p className="text-sm text-muted">Network fee {DELETE_FEE_ALGO}.</p>
  </div>
)

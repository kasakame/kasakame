import type { CampaignViewModel } from '../../../lib/campaign'
import { formatAlgo, formatDeadline } from '../../../lib/format'
import type { BackerLeaf, WriteConfirmation } from '../../../lib/transaction'
import ConfirmationLine from './ConfirmationLine'
import LeavesError from './LeavesError'
import PledgeSpendList from './PledgeSpendList'
import type { WindowInfo } from './refundWindow'

interface DeletedCampaignProps {
  campaign: CampaignViewModel
  title: string
  windowInfo: WindowInfo | null
  leaves: BackerLeaf[]
  leavesError: boolean
  busy: boolean
  busyAction: string | null
  message: string | null
  confirmation: WriteConfirmation | null
  onBack: () => void
  onRetry: () => void
  onSpend: (leaf: BackerLeaf, kind: 'cancel' | 'refund') => void
}

const DeletedCampaign = ({
  campaign,
  title,
  windowInfo,
  leaves,
  leavesError,
  busy,
  busyAction,
  message,
  confirmation,
  onBack,
  onRetry,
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
      {leavesError && <LeavesError onRetry={onRetry} />}
      <PledgeSpendList leaves={leaves} kind="refund" busy={busy} busyAction={busyAction} onSpend={onSpend} />
      {message && <p className="mt-3 mb-0 text-sm text-muted">{message}</p>}
      <ConfirmationLine confirmation={confirmation} />
    </div>
  </div>
)

export default DeletedCampaign

import type { CampaignViewModel } from '../../../lib/campaign'
import { formatAlgo } from '../../../lib/format'
import type { BackerLeaf } from '../../../lib/transaction'
import CreatorLink from '../shared/CreatorLink'
import { messageToneClass } from '../shared/messageTone'
import ConfirmationLine from './ConfirmationLine'
import LeavesError from './LeavesError'
import PledgeSpendList from './PledgeSpendList'
import type { WindowInfo } from './refundWindow'
import { refundWindowNotice } from './refundWindow'
import type { PledgeRunState } from './useCampaignDetail'
import WindowReadError from './WindowReadError'

interface DeletedCampaignProps {
  campaign: CampaignViewModel
  creatorDisplayName: string | null
  title: string
  windowInfo: WindowInfo | null
  windowError: boolean
  run: PledgeRunState
  onBack: () => void
  onRetry: () => void
  onSpend: (leaf: BackerLeaf, kind: 'cancel' | 'refund') => void
}

const DeletedCampaign = ({
  campaign,
  creatorDisplayName,
  title,
  windowInfo,
  windowError,
  run,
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
      <h1 className="m-0 mb-1 text-2xl">{title} has been deleted</h1>
      <p className="mb-4 text-sm text-muted">
        App id {campaign.id.toString()}
        {campaign.creator !== '' && (
          <>
            {' '}
            · Created by <CreatorLink creator={campaign.creator} displayName={creatorDisplayName} />
          </>
        )}
      </p>
      {campaign.raisedMicroAlgos > 0n && (
        <p className="text-sm text-muted">{formatAlgo(campaign.raisedMicroAlgos)} ALGO in pledges is still unrefunded.</p>
      )}
      <p className="rounded-md border border-line bg-mist p-3 text-sm text-muted">
        Its on-chain state is gone, but the vault still holds live pledges until the refund window closes. Refund below - each refund comes
        straight from the vault.
      </p>
      {windowInfo && (
        <p className="mt-3 rounded-md border border-line bg-mist p-3 text-sm wrap-break-word text-muted">
          {refundWindowNotice(windowInfo)}
        </p>
      )}
      {windowError && <WindowReadError />}
      {run.leavesError && <LeavesError onRetry={onRetry} />}
      <PledgeSpendList leaves={run.leaves} kind="refund" busy={run.busy} busyAction={run.busyAction} onSpend={onSpend} />
      {run.message && (
        <p role={run.message.tone} className={`mt-3 mb-0 text-sm ${messageToneClass(run.message.tone)}`}>
          {run.message.text}
        </p>
      )}
      <ConfirmationLine confirmation={run.confirmation} />
    </div>
  </div>
)

export default DeletedCampaign

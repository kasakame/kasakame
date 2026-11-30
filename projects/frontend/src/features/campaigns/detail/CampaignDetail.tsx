import { useCampaignMetadata } from '../shared/useCampaignMetadata'
import CampaignSummary from './CampaignSummary'
import ConfirmationLine from './ConfirmationLine'
import DeleteSection from './DeleteSection'
import DeletedCampaign from './DeletedCampaign'
import PledgeForm from './PledgeForm'
import PledgeSpendList from './PledgeSpendList'
import { useCampaignDetail } from './useCampaignDetail'

interface CampaignDetailProps {
  appId: bigint
  onBack: () => void
}

const CLAIM_FEE_ALGO = '≈0.003 ALGO'

const CampaignDetail = ({ appId, onBack }: CampaignDetailProps) => {
  const detail = useCampaignDetail(appId, onBack)
  const metadata = useCampaignMetadata(detail.campaign?.metadataUri ?? '')

  if (detail.loading) {
    return (
      <div>
        <p className="text-muted">Loading campaign…</p>
      </div>
    )
  }

  if (detail.error) {
    return (
      <div>
        <p className="text-badge-failed">{detail.error}</p>
      </div>
    )
  }

  // A finished load with no error always sets the timestamp: reaching here with null means a logic bug.
  /* v8 ignore next */
  if (detail.nowSeconds === null) {
    return (
      <div>
        <p className="text-muted">Loading campaign…</p>
      </div>
    )
  }
  // loadAll() sets either campaign or error, so a null campaign here is unreachable.
  /* v8 ignore next */
  if (!detail.campaign) return null

  const { campaign } = detail
  const { nowSeconds } = detail
  const title = campaign.title || `Campaign #${campaign.id.toString()}`

  // Deleted on-chain (global state gone): no actions except vault-direct refunds of live leaves.
  if (campaign.deleted === true) {
    return (
      <DeletedCampaign
        campaign={campaign}
        title={title}
        windowInfo={detail.windowInfo}
        leaves={detail.leaves}
        busy={detail.busy}
        busyAction={detail.busyAction}
        message={detail.message}
        confirmation={detail.confirmation}
        onBack={onBack}
        onSpend={detail.handleSpend}
      />
    )
  }

  return (
    <div>
      <button
        type="button"
        className="mb-4 cursor-pointer rounded-md border border-teal bg-teal px-4 py-2 text-sm text-white hover:border-teal-dark hover:bg-teal-dark disabled:cursor-not-allowed disabled:opacity-50"
        onClick={onBack}
      >
        ← Back to campaigns
      </button>

      <div className="rounded-lg border border-line bg-card p-6">
        <CampaignSummary
          campaign={campaign}
          nowSeconds={nowSeconds}
          metadata={metadata}
          percent={detail.percent}
          title={title}
          windowInfo={detail.windowInfo}
        />

        {detail.canPledge && <PledgeForm appId={campaign.id} onPledged={() => void detail.refreshSpend()} />}

        {detail.canClaim && (
          <div className="mt-5 border-t border-line pt-5">
            <button
              type="button"
              className="cursor-pointer rounded-md border border-teal bg-teal px-4 py-2 text-sm text-white hover:border-teal-dark hover:bg-teal-dark disabled:cursor-not-allowed disabled:opacity-50"
              disabled={detail.busy}
              onClick={() => {
                detail.handleClaim()
              }}
            >
              {detail.busy && detail.busyAction === 'claim' ? 'Claiming…' : 'Claim funds'}
            </button>
            <p className="text-sm text-muted">Network fee {CLAIM_FEE_ALGO}. No backer action needed after success.</p>
          </div>
        )}

        {detail.canCancelPledge && (
          <PledgeSpendList
            leaves={detail.leaves}
            kind="cancel"
            busy={detail.busy}
            busyAction={detail.busyAction}
            onSpend={detail.handleSpend}
          />
        )}

        {detail.canRefund && (
          <PledgeSpendList
            leaves={detail.leaves}
            kind="refund"
            busy={detail.busy}
            busyAction={detail.busyAction}
            onSpend={detail.handleSpend}
          />
        )}

        {detail.canDelete && <DeleteSection busy={detail.busy} busyAction={detail.busyAction} onDelete={detail.handleDelete} />}

        {detail.message && <p className="mt-3 mb-0 text-sm text-muted">{detail.message}</p>}
        <ConfirmationLine confirmation={detail.confirmation} />
      </div>
    </div>
  )
}

export default CampaignDetail

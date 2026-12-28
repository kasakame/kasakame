import { useWallet } from '@txnlab/use-wallet-react'
import type { CampaignViewModel } from '../../../lib/campaign'
import { messageToneClass } from '../shared/messageTone'
import ConfirmationLine from './ConfirmationLine'
import DeleteSection from './DeleteSection'
import LeavesError from './LeavesError'
import PledgeForm from './PledgeForm'
import PledgeSpendList from './PledgeSpendList'
import type { CampaignDetailState } from './useCampaignDetail'

const CLAIM_FEE_ALGO = '≈0.003 ALGO'

interface CampaignActionsProps {
  campaign: CampaignViewModel
  nowSeconds: bigint
  detail: CampaignDetailState
  onConnectWallet: () => void
}

const CampaignActions = ({ campaign, nowSeconds, detail, onConnectWallet }: CampaignActionsProps) => {
  const { activeAddress } = useWallet()

  return (
    <>
      {campaign.status === 'open' && activeAddress === null && (
        <div className="mt-5 rounded-md border border-line bg-mist p-3 text-sm">
          <p className="m-0 mb-3">Connect your wallet to pledge to this campaign.</p>
          <button
            type="button"
            className="cursor-pointer rounded-md border border-teal bg-teal px-4 py-2 text-sm text-white hover:border-teal-dark hover:bg-teal-dark"
            onClick={onConnectWallet}
          >
            Connect wallet
          </button>
        </div>
      )}

      {detail.canPledge && activeAddress !== null && (
        <PledgeForm address={activeAddress} campaign={campaign} nowSeconds={nowSeconds} onPledged={() => void detail.refreshSpend()} />
      )}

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

      {detail.leavesError && <LeavesError onRetry={() => void detail.refreshSpend()} />}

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

      {detail.canDelete && detail.campaign && (
        <DeleteSection
          status={detail.campaign.status}
          windowInfo={detail.windowInfo}
          busy={detail.busy}
          busyAction={detail.busyAction}
          onDelete={detail.handleDelete}
        />
      )}

      {detail.message && (
        <p role={detail.message.tone} className={`mt-3 mb-0 text-sm ${messageToneClass(detail.message.tone)}`}>
          {detail.message.text}
        </p>
      )}
      <ConfirmationLine confirmation={detail.confirmation} />
    </>
  )
}

export default CampaignActions

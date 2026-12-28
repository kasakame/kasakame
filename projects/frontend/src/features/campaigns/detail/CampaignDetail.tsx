import { useLayoutEffect } from 'react'
import { documentTitle } from '../../../lib/documentTitle'
import { useCampaignMetadata } from '../shared/useCampaignMetadata'
import CampaignActions from './CampaignActions'
import CampaignSummary from './CampaignSummary'
import DeletedCampaign from './DeletedCampaign'
import { useCampaignDetail } from './useCampaignDetail'
import { useCreatorDisplayName } from './useCreatorDisplayName'
import WindowReadError from './WindowReadError'

interface CampaignDetailProps {
  appId: bigint
  onBack: () => void
  onConnectWallet: () => void
}

const CampaignDetail = ({ appId, onBack, onConnectWallet }: CampaignDetailProps) => {
  const detail = useCampaignDetail(appId, onBack)
  const metadata = useCampaignMetadata(detail.campaign?.metadataUri ?? '', detail.metadata)
  const creatorDisplayName = useCreatorDisplayName(detail.campaign?.creator ?? '')
  const pageHeading = <h1 className="m-0 mb-4 text-2xl">Campaign details</h1>
  const pageTitle = detail.campaign === null ? 'Campaign details' : detail.campaign.title || `Campaign #${detail.campaign.id.toString()}`

  useLayoutEffect(() => {
    document.title = documentTitle(pageTitle)
  }, [pageTitle])

  if (detail.loading) {
    return (
      <div>
        {pageHeading}
        <p role="status" className="text-muted">
          Loading campaign…
        </p>
      </div>
    )
  }

  if (detail.error) {
    return (
      <div>
        {pageHeading}
        <p role="alert" className="text-danger">
          {detail.error}
        </p>
      </div>
    )
  }

  // A finished load with no error always sets the timestamp: reaching here with null means a logic bug.
  /* v8 ignore next */
  if (detail.nowSeconds === null) {
    return (
      <div>
        {pageHeading}
        <p role="status" className="text-muted">
          Loading campaign…
        </p>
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
        creatorDisplayName={creatorDisplayName}
        title={title}
        windowInfo={detail.windowInfo}
        windowError={detail.windowError}
        run={detail}
        onBack={onBack}
        onRetry={() => void detail.refreshSpend()}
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
          creatorDisplayName={creatorDisplayName}
          nowSeconds={nowSeconds}
          metadata={metadata}
          percent={detail.percent}
          title={title}
          windowInfo={detail.windowInfo}
        />
        {detail.windowError && <WindowReadError />}

        <CampaignActions key={campaign.id} campaign={campaign} nowSeconds={nowSeconds} detail={detail} onConnectWallet={onConnectWallet} />
      </div>
    </div>
  )
}

export default CampaignDetail

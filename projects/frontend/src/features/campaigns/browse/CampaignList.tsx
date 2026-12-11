import { useWallet } from '@txnlab/use-wallet-react'
import { useEffect, useState } from 'react'
import type { CampaignHeader, CampaignViewModel } from '../../../lib/campaign'
import {
  campaignFromHeader,
  fetchCampaignHeader,
  fetchCampaignIds,
  fetchMyPledgeTotal,
  getCachedCampaigns,
  listCampaigns,
} from '../../../lib/campaign'
import CampaignCard from '../shared/CampaignCard'

interface CampaignListProps {
  /** Set when the user opens a specific campaign (state-based navigation). */
  onSelectCampaign: (id: bigint) => void
}

function withPledge(campaigns: CampaignViewModel[], id: bigint, total: bigint): CampaignViewModel[] {
  return campaigns.map((existing) => (existing.id === id ? { ...existing, myPledgeMicroAlgos: total } : existing))
}

const CampaignList = ({ onSelectCampaign }: CampaignListProps) => {
  const { activeAddress } = useWallet()
  const [campaigns, setCampaigns] = useState<CampaignViewModel[]>([])
  const [deletedCampaigns, setDeletedCampaigns] = useState<CampaignViewModel[]>([])
  const [nowSeconds, setNowSeconds] = useState<bigint | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)

    // Deleted campaigns leave the Registry; the registry + vault-box enumeration finds them, keeping only those still holding refunds.
    const loadDeleted = async (liveCampaigns: CampaignViewModel[], now: bigint) => {
      try {
        const all = await fetchCampaignIds()
        const live = new Set(liveCampaigns.map((campaign) => campaign.id))
        const headers = await Promise.all(
          [...all].filter((id) => !live.has(id)).map((id) => fetchCampaignHeader(id).catch(() => undefined)),
        )
        const deleted = headers
          .filter(
            (header): header is CampaignHeader =>
              header !== undefined && header.deleted && header.status !== 'claimed' && header.raisedMicroAlgos > 0n,
          )
          .map((header) => campaignFromHeader(header, now))
        if (!cancelled) setDeletedCampaigns(deleted)
        // eslint-disable-next-line no-restricted-syntax -- a failed supplementary enumeration omits the section; the live list still renders.
      } catch {
        // Supplementary section: a failed enumeration omits it, the live list still renders.
      }
    }

    // Fast pass without the viewer (~0.2s from global state); pledge totals stream in after a full history replay, and a cached list paints instantly with no spinner.
    const cached = getCachedCampaigns()
    if (cached) {
      setNowSeconds(cached.nowSeconds)
      setCampaigns(cached.campaigns)
      setLoading(false)
    } else {
      setLoading(true)
    }
    listCampaigns()
      .then((result) => {
        if (!cancelled) {
          setNowSeconds(result.nowSeconds)
          setCampaigns(result.campaigns)
          void loadDeleted(result.campaigns, result.nowSeconds)
          if (activeAddress) {
            const viewer = activeAddress
            void Promise.all(
              result.campaigns.map(async (campaign) => {
                const total = await fetchMyPledgeTotal(campaign.id, viewer).catch(() => 0n)
                if (!cancelled && total > 0n) {
                  setCampaigns((previous) => withPledge(previous, campaign.id, total))
                }
              }),
            )
          }
        }
      })
      .catch(() => {
        // A failed background refresh keeps a painted cached list; only an empty view shows the error.
        if (!cancelled && (cached === undefined || cached.campaigns.length === 0)) {
          setError('Failed to load campaigns. Is the indexer reachable?')
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [activeAddress])

  if (loading) {
    return (
      <div>
        <p className="text-muted">Loading campaigns…</p>
      </div>
    )
  }

  if (error) {
    return (
      <div>
        <p className="text-badge-failed">{error}</p>
      </div>
    )
  }

  // A finished load with no error always sets the timestamp: reaching here with null means a logic bug.
  /* v8 ignore next */
  if (nowSeconds === null) {
    return (
      <div>
        <p className="text-muted">Loading campaigns…</p>
      </div>
    )
  }

  return (
    <div>
      {campaigns.length === 0 ? (
        <p className="text-muted">No campaigns yet. Create the first one!</p>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] gap-4">
          {campaigns.map((campaign) => (
            <CampaignCard key={campaign.id.toString()} campaign={campaign} nowSeconds={nowSeconds} onSelect={onSelectCampaign} />
          ))}
        </div>
      )}
      {deletedCampaigns.length > 0 && (
        <section className="mt-8">
          <h2 className="m-0 mb-1 text-xl">Deleted campaigns</h2>
          <p className="mt-0 mb-4 text-sm text-muted">
            These campaigns were removed on-chain; their unrefunded pledges stay refundable from the vault until each refund window closes.
          </p>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] gap-4">
            {deletedCampaigns.map((campaign) => (
              <CampaignCard key={campaign.id.toString()} campaign={campaign} nowSeconds={nowSeconds} onSelect={onSelectCampaign} />
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

export default CampaignList

import { useWallet } from '@txnlab/use-wallet-react'
import { useEffect, useMemo, useRef, useState } from 'react'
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

const CampaignList = ({ onSelectCampaign }: CampaignListProps) => {
  const { activeAddress } = useWallet()
  const [baseCampaigns, setBaseCampaigns] = useState<CampaignViewModel[]>([])
  const [pledgeTotals, setPledgeTotals] = useState<ReadonlyMap<bigint, bigint>>(new Map())
  const [deletedCampaigns, setDeletedCampaigns] = useState<CampaignViewModel[]>([])
  const [nowSeconds, setNowSeconds] = useState<bigint | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const lastViewerKey = useRef<string | null>(null)
  const mounted = useRef(true)

  const retry = () => {
    setReloadKey((key) => key + 1)
  }

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)

    // Deleted campaigns leave the Registry, so only the vault-box scan can still find their refunds; the live list already covered the Registry.
    const loadDeleted = async (liveCampaigns: CampaignViewModel[], now: bigint) => {
      try {
        const all = await fetchCampaignIds({ includeRegistry: false })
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
      setBaseCampaigns(cached.campaigns)
      setLoading(false)
    } else {
      setLoading(true)
    }
    listCampaigns()
      .then((result) => {
        if (!cancelled) {
          setNowSeconds(result.nowSeconds)
          setBaseCampaigns(result.campaigns)
          if (result.failures.length > 0) {
            setError('Some campaigns could not be loaded. Is the indexer reachable?')
          }
          void loadDeleted(result.campaigns, result.nowSeconds)
        }
      })
      .catch(() => {
        // A failed refresh keeps a painted cached list visible and explains why; only an empty view becomes an error page.
        if (!cancelled) {
          setError(
            cached === undefined || cached.campaigns.length === 0
              ? 'Failed to load campaigns. Is the indexer reachable?'
              : 'Could not reach the indexer. Showing the last loaded campaigns.',
          )
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })

    return () => {
      cancelled = true
    }
  }, [reloadKey])

  // A wallet change only re-reads pledge totals; the catalog itself is address-independent.
  const viewerKey = `${activeAddress ?? ''}:${baseCampaigns.map((campaign) => `${campaign.id.toString()}:${campaign.status}`).join(',')}`
  useEffect(() => {
    if (!activeAddress || baseCampaigns.length === 0) {
      lastViewerKey.current = null
      setPledgeTotals(new Map())
      return
    }
    // The cached paint and the fresh list usually carry the same ids; keep the in-flight batch instead of replaying it.
    if (lastViewerKey.current === viewerKey) return
    lastViewerKey.current = viewerKey
    const viewer = activeAddress
    void Promise.all(
      baseCampaigns.map(async (campaign) => {
        const total = await fetchMyPledgeTotal(campaign.id, viewer, { vaultFallback: campaign.status === 'failed' }).catch(() => 0n)
        return [campaign.id, total] as const
      }),
    ).then((entries) => {
      // One state update after the whole batch, so the grid re-renders once instead of once per campaign.
      if (mounted.current && lastViewerKey.current === viewerKey) {
        setPledgeTotals(new Map(entries.filter(([, total]) => total > 0n)))
      }
    })
  }, [activeAddress, baseCampaigns, viewerKey])

  const campaigns = useMemo(
    () =>
      baseCampaigns.map((campaign) => {
        const total = pledgeTotals.get(campaign.id)
        return total === undefined ? campaign : { ...campaign, myPledgeMicroAlgos: total }
      }),
    [baseCampaigns, pledgeTotals],
  )

  if (loading) {
    return (
      <div>
        <p className="text-muted">Loading campaigns…</p>
      </div>
    )
  }

  if (error && campaigns.length === 0 && deletedCampaigns.length === 0) {
    return (
      <div>
        <p className="text-badge-failed">{error}</p>
        <button type="button" className="cursor-pointer text-sm text-muted underline hover:text-ink" onClick={retry}>
          Try again
        </button>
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
      {error !== null && (
        <div className="mb-4 flex items-center gap-3 text-sm text-badge-failed">
          <p className="m-0">{error}</p>
          <button type="button" className="cursor-pointer text-muted underline hover:text-ink" onClick={retry}>
            Try again
          </button>
        </div>
      )}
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

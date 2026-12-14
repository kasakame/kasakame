import { useWallet } from '@txnlab/use-wallet-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { fetchBlockedCreators } from '../../../lib/backend'
import type { CampaignHeader, CampaignViewModel } from '../../../lib/campaign'
import {
  campaignFromHeader,
  fetchCampaignHeader,
  fetchCampaignIds,
  fetchMyPledgeTotal,
  getCachedCampaigns,
  listCampaigns,
} from '../../../lib/campaign'
import { logReadError } from '../../../lib/log'
import CampaignCard from '../shared/CampaignCard'
import CampaignListToolbar from './CampaignListToolbar'
import { ALL_STATUSES, useCatalogPage } from './useCatalogPage'

interface CampaignListProps {
  /** Set when the user opens a specific campaign (state-based navigation). */
  onSelectCampaign: (id: bigint) => void
}

const PAGE_SIZE = 24
const DELETED_READ_CHUNK = 16

/**
 * Enumerate deleted campaigns that still hold refunds; a failed header read omits that campaign.
 *
 * @param nowSeconds Chain timestamp.
 * @returns Deleted campaigns with unrefunded pledges.
 */
async function loadDeletedCampaigns(nowSeconds: bigint): Promise<CampaignViewModel[]> {
  // Only unregistered vault ids are deleted, so the default view never reads headers for registered campaigns.
  const unregistered = await fetchCampaignIds({ deletedOnly: true })
  const ids = [...unregistered]
  const headers: (CampaignHeader | null)[] = []
  // Headers are read in chunks so a pledge-heavy chain cannot burst the indexer in one view.
  for (let index = 0; index < ids.length; index += DELETED_READ_CHUNK) {
    headers.push(
      ...(await Promise.all(
        ids.slice(index, index + DELETED_READ_CHUNK).map(async (id): Promise<CampaignHeader | null> => {
          try {
            return await fetchCampaignHeader(id)
          } catch (failure) {
            logReadError('browse-deleted-header', failure, id)
            return null
          }
        }),
      )),
    )
  }
  return headers
    .filter(
      (header): header is CampaignHeader =>
        header !== null && header.deleted && header.status !== 'claimed' && header.raisedMicroAlgos > 0n,
    )
    .map((header) => campaignFromHeader(header, nowSeconds))
}

const CampaignList = ({ onSelectCampaign }: CampaignListProps) => {
  const { activeAddress } = useWallet()
  const { offset, statusFilter, page, nextOffset, setNextOffset, changeStatus, nextPage, previousPage } = useCatalogPage()
  const [baseCampaigns, setBaseCampaigns] = useState<CampaignViewModel[]>([])
  const [pledgeTotals, setPledgeTotals] = useState<ReadonlyMap<bigint, bigint>>(new Map())
  const [deletedCampaigns, setDeletedCampaigns] = useState<CampaignViewModel[]>([])
  const [nowSeconds, setNowSeconds] = useState<bigint | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [blockedCreators, setBlockedCreators] = useState<ReadonlySet<string>>(new Set())
  const blockedRef = useRef<ReadonlySet<string>>(new Set())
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

    // Fast pass without the viewer (~0.2s from global state); pledge totals stream in after a full history replay, and the default first page paints instantly from cache.
    const cached = offset === 0 && statusFilter === ALL_STATUSES ? getCachedCampaigns() : undefined
    setNextOffset(undefined)
    if (cached) {
      setNowSeconds(cached.nowSeconds)
      setBaseCampaigns(cached.campaigns)
      setLoading(false)
    } else {
      setLoading(true)
      // A failed page or filter load must not leave the previous page's cards under the new page label.
      setBaseCampaigns([])
    }
    const hiddenCreators = blockedRef.current.size > 0 ? [...blockedRef.current] : undefined
    const options = {
      offset,
      limit: PAGE_SIZE,
      ...(statusFilter === ALL_STATUSES ? {} : { status: statusFilter }),
      ...(hiddenCreators === undefined ? {} : { hiddenCreators }),
    }
    // Moderation must never delay the catalog: the list paints on its own and a changed block list refills the page.
    void fetchBlockedCreators().then((blocked) => {
      if (cancelled || blocked === undefined) return
      const changed = blocked.size !== blockedRef.current.size || [...blocked].some((address) => !blockedRef.current.has(address))
      if (!changed) return
      blockedRef.current = blocked
      setBlockedCreators(blocked)
      setReloadKey((key) => key + 1)
    })
    listCampaigns(undefined, options)
      .then((result) => {
        if (!cancelled) {
          setNowSeconds(result.nowSeconds)
          setBaseCampaigns(result.campaigns)
          setNextOffset(result.nextOffset)
          if (result.failures.length > 0) {
            setError('Some campaigns could not be loaded. Is the indexer reachable?')
          }
          // The deleted section is global; one default-view load covers every page and filter.
          if (offset === 0 && statusFilter === ALL_STATUSES) {
            // A failed supplementary enumeration omits the section; the live list still renders.
            void loadDeletedCampaigns(result.nowSeconds)
              .then((deleted) => {
                if (!cancelled) setDeletedCampaigns(deleted)
              })
              .catch((failure: unknown) => {
                logReadError('browse-deleted', failure)
              })
          }
        }
      })
      .catch((failure: unknown) => {
        logReadError('browse-load', failure)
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
  }, [offset, statusFilter, reloadKey, setNextOffset])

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
        try {
          const total = await fetchMyPledgeTotal(campaign.id, viewer, { vaultFallback: campaign.status === 'failed' })
          return [campaign.id, total] as const
        } catch (failure) {
          logReadError('browse-pledge', failure, campaign.id)
          return [campaign.id, undefined] as const
        }
      }),
    ).then((entries) => {
      // One state update after the whole batch, so the grid re-renders once instead of once per campaign.
      if (mounted.current && lastViewerKey.current === viewerKey) {
        const totals = new Map<bigint, bigint>()
        for (const [id, total] of entries) if (total !== undefined && total > 0n) totals.set(id, total)
        setPledgeTotals(totals)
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

  const visibleCampaigns = useMemo(
    () => campaigns.filter((campaign) => !blockedCreators.has(campaign.creator)),
    [campaigns, blockedCreators],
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
      <CampaignListToolbar
        statusFilter={statusFilter}
        page={page}
        nextOffset={nextOffset}
        changeStatus={changeStatus}
        nextPage={nextPage}
        previousPage={previousPage}
      />
      {visibleCampaigns.length === 0 ? (
        <p className="text-muted">
          {page === 1 && statusFilter === ALL_STATUSES ? 'No campaigns yet. Create the first one!' : 'No campaigns match this view.'}
        </p>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] gap-4">
          {visibleCampaigns.map((campaign) => (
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

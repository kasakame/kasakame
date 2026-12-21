import { useWallet } from '@txnlab/use-wallet-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ModerationLists } from '../../../lib/backend'
import { fetchModeration } from '../../../lib/backend'
import type { CampaignHeader, CampaignListOptions, CampaignListResult, CampaignViewModel } from '../../../lib/campaign'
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
import BrowseReadNotices from './BrowseReadNotices'
import CampaignListToolbar from './CampaignListToolbar'
import { ALL_STATUSES, useCatalogPage } from './useCatalogPage'

interface CampaignListProps {
  /** Set when the user opens a specific campaign (state-based navigation). */
  onSelectCampaign: (id: bigint) => void
}

const PAGE_SIZE = 24
const DELETED_READ_CHUNK = 16
// Bound moderation refills so hidden-only registries cannot turn one browse page into a full registry scan.
const MAX_REFILL_PAGES = 4
const EMPTY_MODERATION: ModerationLists = {
  blockedCreators: new Set<string>(),
  hiddenCampaignIds: new Set<bigint>(),
}

interface DeletedState {
  campaigns: CampaignViewModel[]
  failed: boolean
}

function sameSet<T>(left: ReadonlySet<T>, right: ReadonlySet<T>): boolean {
  return left.size === right.size && [...right].every((value) => left.has(value))
}

function isVisible(campaign: CampaignViewModel, moderation: ModerationLists): boolean {
  return !moderation.blockedCreators.has(campaign.creator) && !moderation.hiddenCampaignIds.has(campaign.id)
}

/**
 * Load one visible browse page, reading a bounded number of further SDK pages when individually hidden campaigns leave the page short.
 *
 * @param options Paging, status, and blocked-creator filters passed to the SDK.
 * @param moderation Blocked creators and hidden campaign ids read from backend moderation.
 * @returns The refilled page with hidden campaigns and their failures removed.
 */
async function listVisibleCampaigns(
  options: CampaignListOptions & { offset: number; limit: number },
  moderation: ModerationLists,
): Promise<CampaignListResult> {
  if (moderation.hiddenCampaignIds.size === 0) return listCampaigns(undefined, options)
  const campaigns: CampaignViewModel[] = []
  const failures: CampaignListResult['failures'] = []
  let pageOffset = options.offset
  let remaining = options.limit
  let pagesRead = 1
  let result = await listCampaigns(undefined, { ...options, offset: pageOffset, limit: remaining })
  for (;;) {
    campaigns.push(...result.campaigns.filter((campaign) => isVisible(campaign, moderation)))
    failures.push(...result.failures.filter((failure) => !moderation.hiddenCampaignIds.has(failure.appId)))
    const { nextOffset } = result
    if (campaigns.length >= options.limit || nextOffset === undefined || pagesRead >= MAX_REFILL_PAGES) {
      return { campaigns, nowSeconds: result.nowSeconds, failures, ...(nextOffset === undefined ? {} : { nextOffset }) }
    }
    remaining = options.limit - campaigns.length
    pageOffset = nextOffset
    pagesRead += 1
    result = await listCampaigns(undefined, { ...options, offset: pageOffset, limit: remaining })
  }
}

const withDeletedFailure =
  (failed: boolean) =>
  (current: DeletedState): DeletedState => ({ ...current, failed })

/**
 * Enumerate deleted campaigns that still hold refunds; a failed header read omits that campaign and flags the partial result.
 *
 * @param nowSeconds Chain timestamp.
 * @returns Deleted campaigns with unrefunded pledges and whether any header read failed.
 */
async function loadDeletedCampaigns(nowSeconds: bigint): Promise<DeletedState> {
  // Only unregistered vault ids are deleted, so the default view never reads headers for registered campaigns.
  const unregistered = await fetchCampaignIds({ deletedOnly: true })
  const ids = [...unregistered]
  const headers: (CampaignHeader | null)[] = []
  let failed = false
  // Headers are read in chunks so a pledge-heavy chain cannot burst the indexer in one view.
  for (let index = 0; index < ids.length; index += DELETED_READ_CHUNK) {
    const chunk = await Promise.all(
      ids.slice(index, index + DELETED_READ_CHUNK).map(async (id): Promise<CampaignHeader | null> => {
        try {
          return await fetchCampaignHeader(id)
        } catch (failure) {
          logReadError('browse-deleted-header', failure, id)
          return null
        }
      }),
    )
    if (chunk.some((header) => header === null)) failed = true
    headers.push(...chunk)
  }
  const campaigns = headers
    .filter(
      (header): header is CampaignHeader =>
        header !== null && header.deleted && header.status !== 'claimed' && header.raisedMicroAlgos > 0n,
    )
    .map((header) => campaignFromHeader(header, nowSeconds))
  return { campaigns, failed }
}

const CampaignList = ({ onSelectCampaign }: CampaignListProps) => {
  const { activeAddress } = useWallet()
  const { offset, statusFilter, page, nextOffset, setNextOffset, changeStatus, nextPage, previousPage } = useCatalogPage()
  const [baseCampaigns, setBaseCampaigns] = useState<CampaignViewModel[]>([])
  const [pledgeTotals, setPledgeTotals] = useState<ReadonlyMap<bigint, bigint>>(new Map())
  const [totalsReadFailed, setTotalsReadFailed] = useState(false)
  const [deletedState, setDeletedState] = useState<DeletedState>({ campaigns: [], failed: false })
  const [nowSeconds, setNowSeconds] = useState<bigint | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [moderation, setModeration] = useState<ModerationLists>(EMPTY_MODERATION)
  const moderationRef = useRef<ModerationLists>(EMPTY_MODERATION)
  const lastViewerKey = useRef<string | null>(null)
  const mounted = useRef(true)

  const retry = () => {
    if (totalsReadFailed) lastViewerKey.current = null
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
    if (offset !== 0 || statusFilter !== ALL_STATUSES) setDeletedState(withDeletedFailure(false))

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
    const currentModeration = moderationRef.current
    const hiddenCreators = currentModeration.blockedCreators.size > 0 ? [...currentModeration.blockedCreators] : undefined
    const options = {
      offset,
      limit: PAGE_SIZE,
      ...(statusFilter === ALL_STATUSES ? {} : { status: statusFilter }),
      ...(hiddenCreators === undefined ? {} : { hiddenCreators }),
    }
    // Moderation must never delay the catalog: the list paints on its own and a changed list refills the page.
    void fetchModeration().then((next) => {
      if (cancelled || next === undefined) return
      const { current } = moderationRef
      if (sameSet(current.blockedCreators, next.blockedCreators) && sameSet(current.hiddenCampaignIds, next.hiddenCampaignIds)) return
      moderationRef.current = next
      setModeration(next)
      setReloadKey((key) => key + 1)
    })
    listVisibleCampaigns(options, currentModeration)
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
              .then(({ campaigns: deleted, failed }) => {
                if (!cancelled) setDeletedState({ campaigns: deleted, failed })
              })
              .catch((failure: unknown) => {
                logReadError('browse-deleted', failure)
                if (!cancelled) setDeletedState(withDeletedFailure(true))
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
      setTotalsReadFailed(false)
      return
    }
    // The cached paint and the fresh list usually carry the same ids; keep the in-flight batch instead of replaying it.
    if (lastViewerKey.current === viewerKey) return
    lastViewerKey.current = viewerKey
    setTotalsReadFailed(false)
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
        setTotalsReadFailed(entries.some(([, total]) => total === undefined))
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

  const visibleCampaigns = useMemo(() => campaigns.filter((campaign) => isVisible(campaign, moderation)), [campaigns, moderation])

  if (loading) {
    return (
      <div>
        <p className="text-muted">Loading campaigns…</p>
      </div>
    )
  }

  if (error && campaigns.length === 0 && deletedState.campaigns.length === 0) {
    return (
      <div>
        <p role="alert" className="text-badge-failed">
          {error}
        </p>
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
      <BrowseReadNotices error={error} onRetry={retry} deletedReadFailed={deletedState.failed} totalsReadFailed={totalsReadFailed} />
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
      {deletedState.campaigns.length > 0 && (
        <section className="mt-8">
          <h2 className="m-0 mb-1 text-xl">Deleted campaigns</h2>
          <p className="mt-0 mb-4 text-sm text-muted">
            These campaigns were removed on-chain; their unrefunded pledges stay refundable from the vault until each refund window closes.
          </p>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] gap-4">
            {deletedState.campaigns.map((campaign) => (
              <CampaignCard key={campaign.id.toString()} campaign={campaign} nowSeconds={nowSeconds} onSelect={onSelectCampaign} as="h3" />
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

export default CampaignList

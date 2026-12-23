import { classifyError, SdkError } from '@kasakame/sdk'
import { useWallet } from '@txnlab/use-wallet-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { fetchChainTimestamp } from '../../../lib/algorand'
import { fetchCatalogCampaign, syncCatalogCampaign } from '../../../lib/backend'
import type { CampaignViewModel } from '../../../lib/campaign'
import { clearCachedCampaigns, fetchCampaign, getCachedCampaigns } from '../../../lib/campaign'
import { errorMessage, sessionRecovery } from '../../../lib/errors'
import { logError, logReadError } from '../../../lib/log'
import { ensureLiveSessionFor } from '../../../lib/session'
import type { BackerLeaf, WalletSession, WriteConfirmation } from '../../../lib/transaction'
import { cancelPledge, claim, deleteCampaign, fetchMyLeaves, refund } from '../../../lib/transaction'
import { disconnectQuietly, loadWalletManager } from '../../../lib/wallets'
import type { CampaignMetadata } from '../shared/metadata'
import type { LeafState } from './campaignFlags'
import { campaignFlags, withViewerPledge } from './campaignFlags'
import type { WindowInfo, WindowRead, WindowState } from './refundWindow'
import { nextWindowState, readWindowInfo } from './refundWindow'

async function readCampaignCore(appId: bigint) {
  const [now, catalog] = await Promise.all([fetchChainTimestamp(), fetchCatalogCampaign(appId)])
  if (catalog !== undefined) return { now, result: catalog.campaign, metadata: catalog.metadata }
  // Viewer-free: the leaf read below supplies the pledge total, so this read never replays them.
  const result = await fetchCampaign(appId, now)
  return { now, result, metadata: null }
}

async function readLeavesFor(
  appId: bigint,
  activeAddress: string | null | undefined,
  status: CampaignViewModel['status'],
): Promise<LeafState> {
  const address = activeAddress ?? null
  if (!address) return { address, items: [], error: false }
  try {
    // Only failed campaigns can hold vault refunds that campaign history does not show.
    return { address, items: await fetchMyLeaves(appId, address, { vaultFallback: status === 'failed' }), error: false }
  } catch (failure) {
    logReadError('detail-leaves', failure, appId)
    return { address, items: [], error: true }
  }
}

function loadCatalogMetadata(
  appId: bigint,
  lastAppId: { current: bigint },
  setMetadata: (metadata: CampaignMetadata | null) => void,
): Promise<void> {
  return fetchCatalogCampaign(appId).then((catalog) => {
    if (catalog !== undefined && lastAppId.current === appId) setMetadata(catalog.metadata)
  })
}

function walletSession(address: string | null | undefined, signer: WalletSession['signer']): WalletSession {
  // Defensive: every caller is gated on `connected`, so this is unreachable in the UI.
  /* v8 ignore next */
  if (!address) throw new Error('no wallet')
  return { address, signer }
}

async function startCatalogSync(appId: bigint, waitForCompletion: boolean): Promise<void> {
  const sync = syncCatalogCampaign(appId)
  if (!waitForCompletion) {
    void sync
    return
  }
  await sync.catch(() => undefined)
}

export interface PledgeRunState {
  leaves: BackerLeaf[]
  leavesError: boolean
  busy: boolean
  busyAction: string | null
  message: { text: string; tone: 'alert' | 'status' } | null
  confirmation: WriteConfirmation | null
}

export interface CampaignDetailState extends PledgeRunState {
  campaign: CampaignViewModel | null
  metadata: CampaignMetadata | null
  nowSeconds: bigint | null
  loading: boolean
  error: string | null
  windowInfo: WindowInfo | null
  windowError: boolean
  percent: number
  canPledge: boolean
  canClaim: boolean
  canRefund: boolean
  canCancelPledge: boolean
  canDelete: boolean
  refreshSpend: () => Promise<void>
  handleClaim: () => void
  handleDelete: () => void
  handleSpend: (leaf: BackerLeaf, kind: 'cancel' | 'refund') => void
}

/**
 * Load one campaign, its leaves, and its refund window, and own the spend actions and their status.
 *
 * @param appId The campaign app id.
 * @param onBack Called after a successful delete.
 * @returns The campaign state and action handlers.
 */
export function useCampaignDetail(appId: bigint, onBack: () => void): CampaignDetailState {
  const { activeAddress, activeWallet, transactionSigner } = useWallet()
  const [campaign, setCampaign] = useState<CampaignViewModel | null>(null)
  const [metadata, setMetadata] = useState<CampaignMetadata | null>(null)
  const [nowSeconds, setNowSeconds] = useState<bigint | null>(null)
  const [leafState, setLeafState] = useState<LeafState>({ address: null, items: [], error: false })
  const latestRequests = useRef({ core: 0, window: 0, action: 0 })
  const mounted = useRef(true)
  const lastAppId = useRef(appId)
  const [windowState, setWindowState] = useState<WindowState>({ info: null, error: false })
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [messageState, setMessageState] = useState<{ text: string; tone: 'alert' | 'status' } | null>(null)
  const [confirmation, setConfirmation] = useState<WriteConfirmation | null>(null)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const readCore = useCallback(() => readCampaignCore(appId), [appId])

  const readLeaves = useCallback(
    (status: CampaignViewModel['status']) => readLeavesFor(appId, activeAddress, status),
    [appId, activeAddress],
  )

  // Core request guards already drop superseded loads; keep stale items when only the latest refresh failed.
  const applyLeaves = useCallback((result: LeafState) => {
    setLeafState((current) => (result.error && current.address === result.address ? { ...current, error: true } : result))
  }, [])

  const readWindow = useCallback(async (): Promise<{ request: number } & WindowRead> => {
    const request = ++latestRequests.current.window
    return { request, ...(await readWindowInfo(appId)) }
  }, [appId])

  // Full initial load with a spinner. Later refreshes use refreshSpend so the page never flashes.
  const loadAll = useCallback(async () => {
    const request = ++latestRequests.current.core
    setLoading(true)
    setError(null)
    try {
      const [{ now, result, metadata: catalogMetadata }, window] = await Promise.all([readCore(), readWindow()])
      const leafResult = await readLeaves(result.status)
      // A newer load (different campaign or wallet) owns the state now.
      if (request !== latestRequests.current.core) return
      if (window.error && window.request === latestRequests.current.window) logReadError(window.action, window.failure, appId)
      setNowSeconds(now)
      setCampaign(result)
      setMetadata(catalogMetadata)
      applyLeaves(leafResult)
      // The core request owns the view; a newer window read implies a newer core request.
      /* v8 ignore next */
      if (window.request === latestRequests.current.window) setWindowState((current) => nextWindowState(current, window))
    } catch (loadError) {
      if (request !== latestRequests.current.core) return
      logReadError('detail-load', loadError, appId)
      setError(
        loadError instanceof SdkError && loadError.type === 'lookup'
          ? 'Campaign not found (or it is not a Campaign app).'
          : 'Failed to load campaign. Is the indexer reachable?',
      )
    } finally {
      if (request === latestRequests.current.core) setLoading(false)
    }
  }, [readCore, readLeaves, readWindow, applyLeaves])

  // Post-action refresh: raised, status, and leaves only from chain state; metadata, window, and timestamp cannot change, and the old UI stays visible.
  const refreshSpend = useCallback(async () => {
    const request = ++latestRequests.current.core
    try {
      const now = await fetchChainTimestamp()
      const result = await fetchCampaign(appId, now)
      const leafResult = await readLeaves(result.status)
      if (request !== latestRequests.current.core || lastAppId.current !== appId) return
      setNowSeconds(now)
      setCampaign(result)
      applyLeaves(leafResult)
    } catch (refreshError) {
      if (request !== latestRequests.current.core || lastAppId.current !== appId) return
      logReadError('detail-spend-refresh', refreshError, appId)
      setMessageState(
        refreshError instanceof SdkError && refreshError.type === 'lookup'
          ? { text: 'This campaign could not be found. It may have been deleted.', tone: 'alert' }
          : { text: 'Could not refresh data. It will update on your next action.', tone: 'alert' },
      )
    }
  }, [appId, readLeaves, applyLeaves])

  // Window banner reload (background only): keep the last good banner when a read fails or a newer view owns it.
  const refreshWindow = useCallback(async () => {
    const result = await readWindow()
    if (result.request === latestRequests.current.window) setWindowState((current) => nextWindowState(current, result))
    if (result.error && result.request === latestRequests.current.window) logReadError('detail-window-refresh', result.failure, appId)
  }, [appId, readWindow])

  // Layout effect: invalidate in-flight reads before paint when the campaign changes, so no late result can reach the new view.
  useLayoutEffect(() => {
    if (lastAppId.current === appId) return
    // Drop every in-flight read and every piece of state that belonged to the previous campaign.
    lastAppId.current = appId
    latestRequests.current.core += 1
    latestRequests.current.window += 1
    setCampaign(null)
    setMetadata(null)
    setNowSeconds(null)
    setWindowState({ info: null, error: false })
    setLeafState({ address: null, items: [], error: false })
    setLoading(true)
    setError(null)
    setMessageState(null)
    setConfirmation(null)
    setBusyAction(null)
  }, [appId])

  useEffect(() => {
    const cached = getCachedCampaigns()
    const prefill = cached?.campaigns.find((c) => c.id === appId)
    if (cached && prefill) {
      // Instant paint from the list's data, then background refresh (no spinner).
      setCampaign(prefill)
      setNowSeconds(cached.nowSeconds)
      setLoading(false)
      void Promise.all([refreshSpend(), refreshWindow(), loadCatalogMetadata(appId, lastAppId, setMetadata)])
    } else {
      void loadAll()
    }
  }, [appId, loadAll, refreshSpend, refreshWindow])

  const flags = campaignFlags(campaign, leafState, activeAddress ?? null, Boolean(activeWallet && activeAddress && transactionSigner))

  const runAction = async (
    key: string,
    action: () => Promise<WriteConfirmation>,
    success: string,
    refresh: () => Promise<unknown>,
    options: { waitForCatalogSync?: boolean } = {},
  ): Promise<boolean> => {
    const request = ++latestRequests.current.action
    setBusyAction(key)
    setMessageState(null)
    setConfirmation(null)
    try {
      // Fail fast on a dead bridge instead of sending into it: the throw below classifies as a dead session, keeping one handling path.
      await ensureLiveSessionFor(await loadWalletManager(), activeWallet)
      const result = await action()
      const catalogSync = startCatalogSync(appId, options.waitForCatalogSync === true)
      // The user may have switched campaigns while the wallet was signing; never write the old app's result into the new view.
      if (lastAppId.current !== appId || latestRequests.current.action !== request) return false
      setMessageState({ text: success, tone: 'status' })
      setConfirmation(result)
      await catalogSync
      if (lastAppId.current !== appId) return false
      await refresh()
      return true
    } catch (actionError) {
      logError('transaction', actionError)
      if (lastAppId.current !== appId || latestRequests.current.action !== request) return false
      if (classifyError(actionError).type === 'session') {
        const recovery = sessionRecovery(Boolean(activeWallet))
        /* v8 ignore next - action buttons render only with a connected wallet, so this is always true in the UI */
        if (recovery.disconnect) void disconnectQuietly(activeWallet)
        setMessageState({ text: recovery.message, tone: 'alert' })
      } else {
        setMessageState({ text: errorMessage(actionError, 'transaction'), tone: 'alert' })
      }
      return false
    } finally {
      if (latestRequests.current.action === request) setBusyAction(null)
    }
  }

  const handleClaim = () => {
    void runAction('claim', () => claim(appId, walletSession(activeAddress, transactionSigner)), 'Claim submitted!', refreshSpend)
  }

  const handleDelete = () => {
    void runAction(
      'delete',
      () => deleteCampaign(appId, walletSession(activeAddress, transactionSigner)),
      'Campaign deleted!',
      () => Promise.resolve(),
      { waitForCatalogSync: true },
    ).then((ok) => {
      // The user may have navigated away while the wallet was signing; do not pull them back.
      if (ok && mounted.current) {
        clearCachedCampaigns()
        onBack()
      }
    })
  }

  const handleSpend = (leaf: BackerLeaf, kind: 'cancel' | 'refund') => {
    void runAction(
      `${kind}-${leaf.position.toString()}`,
      kind === 'cancel'
        ? () => cancelPledge(appId, walletSession(activeAddress, transactionSigner), leaf)
        : () => refund(appId, walletSession(activeAddress, transactionSigner), leaf),
      kind === 'cancel' ? 'Pledge withdrawn!' : 'Refund submitted!',
      refreshSpend,
    )
  }

  return {
    campaign: withViewerPledge(campaign, flags.leaves),
    metadata,
    nowSeconds,
    loading,
    error,
    busy: busyAction !== null,
    busyAction,
    message: messageState,
    confirmation,
    windowInfo: windowState.info,
    windowError: windowState.error,
    ...flags,
    refreshSpend,
    handleClaim,
    handleDelete,
    handleSpend,
  }
}

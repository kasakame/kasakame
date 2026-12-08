import { VAULT_BOX_STATUS_FAILED_HEX } from '@kasakame/constants'
import { classifyError, LOOKUP_CODES, SdkError } from '@kasakame/sdk'
import { useWallet } from '@txnlab/use-wallet-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchChainTimestamp } from '../../../lib/algorand'
import type { CampaignViewModel } from '../../../lib/campaign'
import { fetchCampaign, getCachedCampaigns } from '../../../lib/campaign'
import { errorMessage } from '../../../lib/errors'
import { logError } from '../../../lib/log'
import { ensureLiveSessionFor } from '../../../lib/session'
import type { BackerLeaf, WriteConfirmation } from '../../../lib/transaction'
import {
  cancelPledge,
  claim,
  deleteCampaign,
  fetchMyLeaves,
  fetchVaultBox,
  fetchVaultConfig,
  refund,
  refundWindowEndsAt,
} from '../../../lib/transaction'
import { disconnectQuietly, getWalletManager } from '../../../lib/wallets'

const VAULT_BOX_STATUS_FAILED = Number.parseInt(VAULT_BOX_STATUS_FAILED_HEX, 16)
const PERCENT = 100

export interface WindowInfo {
  /** Refund window ends at this UNIX timestamp (seconds). */
  endsAt: bigint
  /** Where unclaimed residuals go after the window. */
  sweepTarget: string
}

interface LeafState {
  /** Monotonic request id; later requests win over earlier in-flight ones. */
  request: number
  /** Wallet address the leaves were fetched for. */
  address: string | null
  /** Live leaves owned by that address. */
  items: BackerLeaf[]
  /** True when the latest read for this address failed; items may be stale. */
  error: boolean
}

interface CampaignFlags {
  leaves: BackerLeaf[]
  leavesError: boolean
  percent: number
  canPledge: boolean
  canClaim: boolean
  canRefund: boolean
  canCancelPledge: boolean
  canDelete: boolean
}

function leavesFor(leafState: LeafState, activeAddress: string | null): { leaves: BackerLeaf[]; error: boolean } {
  const matches = leafState.address === activeAddress
  return { leaves: matches ? leafState.items : [], error: matches && leafState.error }
}

function campaignFlags(
  campaign: CampaignViewModel | null,
  leafState: LeafState,
  activeAddress: string | null,
  connected: boolean,
  isCreator: boolean,
): CampaignFlags {
  const { leaves, error: leavesError } = leavesFor(leafState, activeAddress)
  if (campaign === null) {
    return {
      leaves,
      leavesError,
      percent: 0,
      canPledge: false,
      canClaim: false,
      canRefund: false,
      canCancelPledge: false,
      canDelete: false,
    }
  }
  const hasPledge = leaves.length > 0
  const canPledge = campaign.status === 'open' && connected && !isCreator
  const canClaim = campaign.status === 'successful' && !campaign.claimed && isCreator
  const canRefund = campaign.status === 'failed' && connected && hasPledge
  const canCancelPledge = campaign.status === 'open' && connected && hasPledge
  const canDelete = isCreator && (campaign.status === 'failed' || campaign.claimed || campaign.raisedMicroAlgos === 0n)
  const percent = campaign.goalMicroAlgos > 0n ? Number((campaign.raisedMicroAlgos * BigInt(PERCENT)) / campaign.goalMicroAlgos) : 0
  return { leaves, leavesError, percent, canPledge, canClaim, canRefund, canCancelPledge, canDelete }
}

export interface CampaignDetailState {
  campaign: CampaignViewModel | null
  nowSeconds: bigint | null
  loading: boolean
  error: string | null
  busy: boolean
  busyAction: string | null
  message: string | null
  confirmation: WriteConfirmation | null
  windowInfo: WindowInfo | null
  leaves: BackerLeaf[]
  leavesError: boolean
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
  const [nowSeconds, setNowSeconds] = useState<bigint | null>(null)
  const [leafState, setLeafState] = useState<LeafState>({ request: 0, address: null, items: [], error: false })
  const latestLeafRequest = useRef(0)
  const [windowInfo, setWindowInfo] = useState<WindowInfo | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [confirmation, setConfirmation] = useState<WriteConfirmation | null>(null)

  const readCore = useCallback(async () => {
    const now = await fetchChainTimestamp()
    const result = await fetchCampaign(appId, now, activeAddress ?? undefined)
    return { now, result }
  }, [appId, activeAddress])

  const readLeaves = useCallback(async (): Promise<LeafState> => {
    const request = ++latestLeafRequest.current
    const address = activeAddress ?? null
    if (!address) return { request, address, items: [], error: false }
    try {
      return { request, address, items: await fetchMyLeaves(appId, address), error: false }
    } catch {
      return { request, address, items: [], error: true }
    }
  }, [appId, activeAddress])

  const applyLeaves = useCallback((result: LeafState) => {
    setLeafState((current) => {
      if (result.request <= current.request) return current
      if (result.error && current.address === result.address) return { ...current, request: result.request, error: true }
      return result
    })
  }, [])

  const readWindow = useCallback(async (): Promise<{ value: WindowInfo | null; error: boolean }> => {
    try {
      const box = await fetchVaultBox(appId)
      if (box.status !== VAULT_BOX_STATUS_FAILED || box.settledAt <= 0n) return { value: null, error: false }
      const config = await fetchVaultConfig().catch(() => null)
      if (config === null) return { value: null, error: true }
      return { value: { endsAt: refundWindowEndsAt(box.settledAt, config.window), sweepTarget: config.sweepTarget }, error: false }
    } catch (readError) {
      if (readError instanceof SdkError && readError.code === LOOKUP_CODES.vaultBoxMissing) return { value: null, error: false }
      return { value: null, error: true }
    }
  }, [appId])

  // Full initial load with a spinner. Later refreshes use refreshSpend so the page never flashes.
  const loadAll = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [{ now, result }, leafResult, window] = await Promise.all([readCore(), readLeaves(), readWindow()])
      setNowSeconds(now)
      setCampaign(result)
      applyLeaves(leafResult)
      if (!window.error) setWindowInfo(window.value)
    } catch (loadError) {
      setError(
        loadError instanceof SdkError && loadError.type === 'lookup'
          ? 'Campaign not found (or it is not a Campaign app).'
          : 'Failed to load campaign. Is the indexer reachable?',
      )
    } finally {
      setLoading(false)
    }
  }, [readCore, readLeaves, readWindow, applyLeaves])

  // Post-action refresh: raised, status, and leaves only; metadata, window, and timestamp cannot change, and the old UI stays visible (no spinner).
  const refreshSpend = useCallback(async () => {
    try {
      const [{ now, result }, leafResult] = await Promise.all([readCore(), readLeaves()])
      setNowSeconds(now)
      setCampaign(result)
      applyLeaves(leafResult)
    } catch (refreshError) {
      setMessage(
        refreshError instanceof SdkError && refreshError.type === 'lookup'
          ? 'This campaign could not be found. It may have been deleted.'
          : 'Could not refresh data. It will update on your next action.',
      )
    }
  }, [readCore, readLeaves, applyLeaves])

  const noRefresh = useCallback(() => Promise.resolve(), [])

  // Window banner reload (background only): keep the last good banner when a read fails.
  const refreshWindow = useCallback(async () => {
    const result = await readWindow()
    if (!result.error) setWindowInfo(result.value)
  }, [readWindow])

  useEffect(() => {
    const cached = getCachedCampaigns()
    const prefill = cached?.campaigns.find((c) => c.id === appId)
    if (cached && prefill) {
      // Instant paint from the list's data, then background refresh (no spinner).
      setCampaign(prefill)
      setNowSeconds(cached.nowSeconds)
      setLoading(false)
      void Promise.all([refreshSpend(), refreshWindow()])
    } else {
      void loadAll()
    }
  }, [appId, loadAll, refreshSpend, refreshWindow])

  const connected = Boolean(activeWallet && activeAddress && transactionSigner)
  const isCreator = connected && campaign !== null && campaign.creator !== '' && activeAddress === campaign.creator
  const flags = campaignFlags(campaign, leafState, activeAddress ?? null, connected, isCreator)

  const runAction = async (
    key: string,
    action: () => Promise<WriteConfirmation>,
    success: string,
    refresh: () => Promise<unknown>,
  ): Promise<boolean> => {
    setBusy(true)
    setBusyAction(key)
    setMessage(null)
    setConfirmation(null)
    try {
      // Fail fast on a dead bridge instead of sending into it: the throw below classifies as a dead session, keeping one handling path.
      await ensureLiveSessionFor(getWalletManager(), activeWallet)
      const result = await action()
      setMessage(success)
      setConfirmation(result)
      await refresh()
      return true
    } catch (actionError) {
      logError('transaction', actionError)
      const kind = classifyError(actionError).type
      if (kind === 'session') {
        // Every action button here requires a connected wallet, so activeWallet is set - and disconnectQuietly tolerates null anyway.
        void disconnectQuietly(activeWallet)
        setMessage('Wallet session expired. Connect your wallet again to continue.')
      } else {
        setMessage(errorMessage(actionError, 'transaction'))
      }
      return false
    } finally {
      setBusy(false)
      setBusyAction(null)
    }
  }

  const sessionOf = () => {
    // Defensive: every caller is gated on `connected`, so this is unreachable in the UI.
    /* v8 ignore next */
    if (!activeAddress) throw new Error('no wallet')
    return { address: activeAddress, signer: transactionSigner }
  }

  const handleClaim = () => {
    void runAction('claim', () => claim(appId, sessionOf()), 'Claim submitted!', refreshSpend)
  }

  const handleDelete = () => {
    void runAction('delete', () => deleteCampaign(appId, sessionOf()), 'Campaign deleted!', noRefresh).then((ok) => {
      if (ok) onBack()
    })
  }

  const handleSpend = (leaf: BackerLeaf, kind: 'cancel' | 'refund') => {
    const key = `${kind}-${leaf.position.toString()}`
    const action = kind === 'cancel' ? () => cancelPledge(appId, sessionOf(), leaf) : () => refund(appId, sessionOf(), leaf)
    void runAction(key, action, kind === 'cancel' ? 'Pledge withdrawn!' : 'Refund submitted!', refreshSpend)
  }

  return {
    campaign,
    nowSeconds,
    loading,
    error,
    busy,
    busyAction,
    message,
    confirmation,
    windowInfo,
    leaves: flags.leaves,
    leavesError: flags.leavesError,
    percent: flags.percent,
    canPledge: flags.canPledge,
    canClaim: flags.canClaim,
    canRefund: flags.canRefund,
    canCancelPledge: flags.canCancelPledge,
    canDelete: flags.canDelete,
    refreshSpend,
    handleClaim,
    handleDelete,
    handleSpend,
  }
}

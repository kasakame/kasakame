import { useNetwork, useWallet } from '@txnlab/use-wallet-react'
import type { Dispatch, SetStateAction } from 'react'
import { useEffect, useRef, useState } from 'react'
import { adaptSignData, adaptSignTransaction, fetchSettings, saveSettings } from '../../lib/backend'

export const THEMES = ['light', 'dark', 'system'] as const

export type Theme = (typeof THEMES)[number]

const DEFAULT_SETTINGS = { notify_funded: true, notify_failed: true, theme: 'system' }

function isTheme(value: string): value is Theme {
  return (THEMES as readonly string[]).includes(value)
}

export interface SettingsState {
  activeAddress: string | null
  loading: boolean
  saving: boolean
  notifyFunded: boolean
  setNotifyFunded: Dispatch<SetStateAction<boolean>>
  notifyFailed: boolean
  setNotifyFailed: Dispatch<SetStateAction<boolean>>
  theme: Theme
  setTheme: Dispatch<SetStateAction<Theme>>
  error: string | null
  success: string | null
  loadError: string | null
  retry: () => void
  save: () => Promise<void>
}

/**
 * Load and save the connected wallet's settings.
 *
 * @returns Settings state and handlers.
 */
export function useSettings(): SettingsState {
  const { activeAddress, activeWallet, signData, signTransactions } = useWallet()
  const { activeNetworkConfig } = useNetwork()
  // useWallet returns new signer closures on each render; keep refs so the load effect only reruns when the settings scope changes.
  const signDataRef = useRef(signData)
  const signTransactionsRef = useRef(signTransactions)
  signDataRef.current = signData
  signTransactionsRef.current = signTransactions
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [notifyFunded, setNotifyFunded] = useState(true)
  const [notifyFailed, setNotifyFailed] = useState(true)
  const [theme, setTheme] = useState<Theme>('system')
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [baseline, setBaseline] = useState<{ notify_funded: boolean; notify_failed: boolean; theme: string }>({
    notify_funded: true,
    notify_failed: true,
    theme: 'system',
  })

  useEffect(() => {
    if (!activeAddress) {
      setLoading(false)
      return
    }
    setLoading(true)
    setLoadError(null)
    let cancelled = false
    void fetchSettings({
      address: activeAddress,
      chainId: activeNetworkConfig.caipChainId,
      sign: adaptSignData(signDataRef.current),
      signTxn: adaptSignTransaction(signTransactionsRef.current),
      onFallback: setLoadError,
    })
      .then((s) => {
        if (cancelled) return
        setLoadError(null)
        const loaded = s ?? DEFAULT_SETTINGS
        setNotifyFunded(loaded.notify_funded)
        setNotifyFailed(loaded.notify_failed)
        setTheme(isTheme(loaded.theme) ? loaded.theme : 'system')
        setBaseline({ notify_funded: loaded.notify_funded, notify_failed: loaded.notify_failed, theme: loaded.theme })
      })
      .catch(() => {
        if (!cancelled) setLoadError('Could not load settings. Please try again.')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [activeAddress, activeNetworkConfig.caipChainId, reloadKey])

  const save = async (): Promise<void> => {
    // Defensive: the form only renders while connected, so this is unreachable in the UI.
    /* v8 ignore next */
    if (!activeAddress || !activeWallet) {
      setError('Wallet not connected.')
      return
    }
    setSaving(true)
    setError(null)
    setSuccess(null)
    try {
      const changes: { notifyFunded?: boolean; notifyFailed?: boolean; theme?: string } = {}
      if (notifyFunded !== baseline.notify_funded) changes.notifyFunded = notifyFunded
      if (notifyFailed !== baseline.notify_failed) changes.notifyFailed = notifyFailed
      if (theme !== baseline.theme) changes.theme = theme
      if (Object.keys(changes).length === 0) {
        setSuccess('No changes.')
        return
      }
      const updated = await saveSettings({
        address: activeAddress,
        chainId: activeNetworkConfig.caipChainId,
        sign: adaptSignData(signData),
        signTxn: adaptSignTransaction(signTransactions),
        onFallback: setError,
        ...changes,
      })
      setNotifyFunded(updated.notify_funded)
      setNotifyFailed(updated.notify_failed)
      /* v8 ignore next - the load path already covers the invalid-theme fallback. */
      setTheme(isTheme(updated.theme) ? updated.theme : 'system')
      setBaseline({ notify_funded: updated.notify_funded, notify_failed: updated.notify_failed, theme: updated.theme })
      setError(null)
      setSuccess('Settings saved.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save settings.')
    } finally {
      setSaving(false)
    }
  }

  return {
    activeAddress,
    loading,
    saving,
    notifyFunded,
    setNotifyFunded,
    notifyFailed,
    setNotifyFailed,
    theme,
    setTheme,
    error,
    success,
    loadError,
    retry: () => {
      setReloadKey((key) => key + 1)
    },
    save,
  }
}

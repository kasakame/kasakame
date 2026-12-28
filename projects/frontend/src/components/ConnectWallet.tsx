import { WALLET_ID as KMD_WALLET_ID } from '@txnlab/use-wallet-kmd'
import type { Wallet } from '@txnlab/use-wallet-react'
import { useNetwork, useWallet } from '@txnlab/use-wallet-react'
import { useEffect, useRef, useState } from 'react'
import { adaptSignData, backendUrl, checkSession, clearAccountCaches, ensureSession, logout } from '../lib/backend'
import { isDismissalError, isWrongNetworkError, WALLET_NETWORK_COPY } from '../lib/errors'
import { logDebug, logError } from '../lib/log'
import Account from './Account'

interface ConnectWalletInterface {
  openModal: boolean
  /** Hide the menu when a provider flow starts (their popup takes over). */
  onHide: () => void
  /** Show the menu again when connecting fails, so the error is visible. */
  onShow: () => void
}

function connectErrorCopy(wallet: Wallet, error: unknown): string {
  if (isWrongNetworkError(error)) return WALLET_NETWORK_COPY
  return `Couldn't connect to ${wallet.metadata.name}. Check your wallet and try again.`
}

const ConnectWallet = ({ openModal, onHide, onShow }: ConnectWalletInterface) => {
  const { wallets, availableWallets, activeAddress, signData } = useWallet()
  const { activeNetworkConfig } = useNetwork()
  const [connectError, setConnectError] = useState<string | null>(null)
  const previousAddress = useRef(activeAddress)
  const lastLoggedOut = useRef<string | null>(null)
  const connectionEpoch = useRef(0)
  const dialogRef = useRef<HTMLDialogElement>(null)
  const unavailableWallets = wallets.filter((wallet) => !availableWallets.some((available) => available.id === wallet.id))

  useEffect(() => {
    const dialog = dialogRef.current
    /* v8 ignore next -- the dialog element is always mounted with this component. */
    if (dialog === null) return
    if (openModal) dialog.showModal()
    else dialog.close()
  }, [openModal])

  // Drop the previous wallet's cookie session and cached records on disconnect or switch; detect a restored session on load.
  useEffect(() => {
    const previous = previousAddress.current
    previousAddress.current = activeAddress
    if (previous !== null && previous !== activeAddress) {
      connectionEpoch.current += 1
      if (lastLoggedOut.current === previous) lastLoggedOut.current = null
      else void logout()
      clearAccountCaches(previous)
    }
    if (activeAddress !== null && (previous === null || previous === activeAddress)) {
      void checkSession(backendUrl(), activeAddress)
    }
  }, [activeAddress])

  const isKmd = (wallet: Wallet) => wallet.id === KMD_WALLET_ID

  return (
    <dialog
      ref={dialogRef}
      id="connect_wallet_modal"
      aria-labelledby="connect-wallet-title"
      className="m-auto w-modal max-w-modal rounded-lg border border-line bg-card p-0 text-ink"
      onCancel={(event) => {
        event.preventDefault()
        onHide()
      }}
    >
      <form method="dialog" className="w-full p-6">
        <div className="mb-4 flex items-center justify-between gap-4">
          <h2 id="connect-wallet-title" className="m-0 text-2xl font-bold">
            {activeAddress ? 'Account' : 'Select wallet provider'}
          </h2>
          <button
            type="button"
            className="cursor-pointer rounded-md border border-control px-3 py-1 text-sm text-muted hover:bg-mist"
            onClick={onHide}
          >
            Close
          </button>
        </div>

        <div className="m-2 grid gap-2 pt-5">
          {activeAddress && (
            <>
              <Account />
              <div className="my-4 border-t border-line" />
            </>
          )}

          {!activeAddress &&
            availableWallets.map((wallet) => (
              <button
                type="button"
                data-test-id={`${wallet.id}-connect`}
                className="m-2 flex cursor-pointer items-center justify-center gap-2 rounded-md border border-teal bg-teal px-4 py-2 text-sm text-white hover:border-teal-dark hover:bg-teal-dark disabled:cursor-not-allowed disabled:opacity-50"
                key={`provider-${wallet.id}`}
                onClick={() => {
                  void (async () => {
                    setConnectError(null)
                    onHide()
                    try {
                      const accounts = await wallet.connect()
                      const [account] = accounts
                      const baseUrl = backendUrl()
                      if (account !== undefined && account.address !== '' && baseUrl !== '') {
                        const epoch = ++connectionEpoch.current
                        // Pre-warm the backend session so later uploads skip their sign-in popup; failures log at debug and sign on demand, ARC-60 only so no wallet popup follows the connect.
                        void checkSession(baseUrl, account.address)
                          .then(async (existing) => {
                            if (existing || connectionEpoch.current !== epoch) return
                            await ensureSession({
                              baseUrl,
                              address: account.address,
                              chainId: activeNetworkConfig.caipChainId,
                              sign: adaptSignData(signData),
                              statement: 'Sign in to kasakame.',
                              action: 'sign-in',
                            })
                          })
                          .catch((error: unknown) => {
                            logDebug('session-prewarm', error)
                          })
                      }
                    } catch (error) {
                      // Closing the wallet popup is a dismissal, not a failure - reopen the menu quietly.
                      if (isDismissalError(error)) {
                        logDebug('connect', error, { walletId: wallet.id })
                      } else {
                        logError('connect', error, { walletId: wallet.id })
                        setConnectError(connectErrorCopy(wallet, error))
                      }
                      onShow()
                    }
                  })()
                }}
              >
                {!isKmd(wallet) && <img alt="" src={wallet.metadata.icon} className="h-auto w-7.5 object-contain" />}
                <span>{isKmd(wallet) ? 'LocalNet Wallet' : wallet.metadata.name}</span>
              </button>
            ))}
        </div>

        {!activeAddress && unavailableWallets.length > 0 && (
          <p className="m-2 text-xs text-muted">
            Not available on this network: {unavailableWallets.map((wallet) => wallet.metadata.name).join(', ')}.
          </p>
        )}

        {connectError && (
          <p role="alert" className="mt-3 mb-0 text-sm text-badge-failed">
            {connectError}
          </p>
        )}

        <div className="mt-4 grid gap-2">
          {activeAddress && (
            <button
              type="button"
              className="cursor-pointer rounded-md border border-warning bg-warning px-4 py-2 text-sm text-white hover:brightness-90 disabled:cursor-not-allowed disabled:opacity-50"
              data-test-id="logout"
              onClick={() => {
                void (async () => {
                  // Drop the backend cookie session and cached account records; they belong to the disconnected address.
                  connectionEpoch.current += 1
                  lastLoggedOut.current = activeAddress
                  const logoutRequest = logout()
                  clearAccountCaches()
                  const activeWallet = wallets.find((w) => w.isActive)
                  if (activeWallet) {
                    try {
                      await activeWallet.disconnect()
                    } catch (error) {
                      lastLoggedOut.current = null
                      logError('logout', error)
                    }
                    await logoutRequest
                  } else {
                    // Required for logout/cleanup of inactive providers, e.g. logging into the LocalNet wallet then switching network.
                    localStorage.removeItem('@txnlab/use-wallet:v5')
                    await logoutRequest
                    globalThis.location.reload()
                  }
                })()
              }}
            >
              Logout
            </button>
          )}
        </div>
      </form>
    </dialog>
  )
}
export default ConnectWallet

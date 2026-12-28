import { useWallet } from '@txnlab/use-wallet-react'
import { useEffect, useRef, useState } from 'react'
import ConnectWallet from '../../components/ConnectWallet'
import { logError } from '../../lib/log'
import { ensureLiveSessionFor } from '../../lib/session'
import { loadWalletManager } from '../../lib/wallets'
import { ellipseAddress } from '../../utils/ellipseAddress'

interface NavProps {
  onNavigateHome: () => void
  onNavigateProfile: () => void
  onNavigatePledges: () => void
  onNavigateSettings: () => void
  searchQuery: string
  onSearchChange: (query: string) => void
  walletOpen: boolean
  onWalletOpenChange: (open: boolean) => void
}

const Nav = ({
  onNavigateHome,
  onNavigateProfile,
  onNavigatePledges,
  onNavigateSettings,
  searchQuery,
  onSearchChange,
  walletOpen,
  onWalletOpenChange,
}: NavProps) => {
  const { activeAddress, activeWallet } = useWallet()
  const [menuOpen, setMenuOpen] = useState(false)
  const navRef = useRef<HTMLElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const menuButtonRef = useRef<HTMLButtonElement>(null)
  const prevActiveAddress = useRef(activeAddress)

  // Revalidate the wallet bridge when the tab becomes visible: a silently dead bridge keeps activeAddress set, so the nav looks connected until the next failed send.
  useEffect(() => {
    const revalidate = () => {
      if (document.visibilityState !== 'visible') return
      // A dead bridge clears the store via onDisconnect - the nav flips on the next render.
      void loadWalletManager()
        .then((manager) => ensureLiveSessionFor(manager, activeWallet))
        .catch((error: unknown) => {
          logError('session-liveness', error)
        })
    }
    document.addEventListener('visibilitychange', revalidate)
    return () => {
      document.removeEventListener('visibilitychange', revalidate)
    }
  }, [activeWallet])

  // Close the banner on a fresh connect; reopening it while connected shows the account view.
  useEffect(() => {
    if (prevActiveAddress.current !== activeAddress) {
      prevActiveAddress.current = activeAddress
      if (activeAddress) onWalletOpenChange(false)
    }
  }, [activeAddress, onWalletOpenChange])

  // The banner is a dropdown: any pointer-down outside the nav closes it.
  useEffect(() => {
    if (!walletOpen) return
    const onPointerDown = (event: PointerEvent) => {
      if (navRef.current && event.target instanceof Node && !navRef.current.contains(event.target)) onWalletOpenChange(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
    }
  }, [walletOpen, onWalletOpenChange])

  // Hamburger menu: any pointer-down outside the menu closes it.
  useEffect(() => {
    if (!menuOpen) return
    const onPointerDown = (event: PointerEvent) => {
      if (menuRef.current && event.target instanceof Node && !menuRef.current.contains(event.target)) setMenuOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
    }
  }, [menuOpen])

  // Escape dismisses the open nav dropdown or wallet dialog, returning focus to the menu trigger.
  useEffect(() => {
    if (!menuOpen && !walletOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (menuOpen) {
        setMenuOpen(false)
        /* v8 ignore next -- the menu trigger is mounted whenever the menu can be open. */
        menuButtonRef.current?.focus()
      }
      onWalletOpenChange(false)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [menuOpen, walletOpen, onWalletOpenChange])

  return (
    <header ref={navRef} className="border-b border-line bg-card">
      <nav className="flex flex-wrap items-center gap-3 px-6 py-3">
        <button type="button" className="cursor-pointer border-0 bg-transparent text-xl font-bold text-teal-dark" onClick={onNavigateHome}>
          kasakame
        </button>

        <form
          role="search"
          className="order-3 w-full sm:order-0 sm:w-64 lg:w-80"
          onSubmit={(event) => {
            event.preventDefault()
          }}
        >
          <label htmlFor="navbar-search" className="sr-only">
            Search campaigns by title
          </label>
          <input
            id="navbar-search"
            type="search"
            value={searchQuery}
            placeholder="Search campaigns"
            autoComplete="off"
            className="w-full rounded-md border border-control bg-card px-3 py-2 text-sm text-ink placeholder:text-muted"
            onChange={(event) => {
              onSearchChange(event.currentTarget.value)
            }}
          />
        </form>

        <div className="ml-auto flex items-center gap-3">
          {activeAddress && <span className="text-sm text-muted">{ellipseAddress(activeAddress)}</span>}

          {activeAddress && (
            <div className="relative" ref={menuRef}>
              <button
                ref={menuButtonRef}
                type="button"
                aria-expanded={menuOpen}
                aria-controls="nav-menu"
                className="cursor-pointer rounded-md border border-teal bg-teal px-4 py-2 text-sm text-white hover:border-teal-dark hover:bg-teal-dark"
                onClick={() => {
                  setMenuOpen((open) => !open)
                }}
              >
                Menu
              </button>
              {menuOpen && (
                <div id="nav-menu" className="absolute right-0 z-10 mt-2 w-48 rounded-md border border-line bg-card py-1 shadow-lg">
                  <button
                    type="button"
                    className="w-full px-4 py-2 text-left text-sm hover:bg-muted/50"
                    onClick={() => {
                      setMenuOpen(false)
                      onNavigateProfile()
                    }}
                  >
                    Profile
                  </button>
                  <button
                    type="button"
                    className="w-full px-4 py-2 text-left text-sm hover:bg-muted/50"
                    onClick={() => {
                      setMenuOpen(false)
                      onNavigatePledges()
                    }}
                  >
                    My Pledges
                  </button>
                  <button
                    type="button"
                    className="w-full px-4 py-2 text-left text-sm hover:bg-muted/50"
                    onClick={() => {
                      setMenuOpen(false)
                      onNavigateSettings()
                    }}
                  >
                    Settings
                  </button>
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            aria-expanded={walletOpen}
            aria-controls="connect_wallet_modal"
            aria-haspopup="dialog"
            className="cursor-pointer rounded-md border border-teal bg-teal px-4 py-2 text-sm text-white hover:border-teal-dark hover:bg-teal-dark disabled:cursor-not-allowed disabled:opacity-50"
            onClick={() => {
              onWalletOpenChange(!walletOpen)
            }}
          >
            {activeAddress ? 'Account' : 'Connect wallet'}
          </button>
        </div>
      </nav>

      <ConnectWallet
        openModal={walletOpen}
        onHide={() => {
          onWalletOpenChange(false)
        }}
        onShow={() => {
          onWalletOpenChange(true)
        }}
      />
    </header>
  )
}

export default Nav

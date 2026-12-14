import type { WalletManager } from '@txnlab/use-wallet'
import { WalletProvider } from '@txnlab/use-wallet-react'
import { Suspense, lazy, useEffect, useState } from 'react'
import AppLoading from './components/AppLoading'
import { loadWalletManager } from './lib/wallets'

// The lazy import keeps module-evaluation errors in Home's dependency graph inside the ErrorBoundary.
const Home = lazy(() => import('./Home'))

/**
 * Root component: loads the wallet manager, then wraps the app in the wallet provider.
 *
 * @returns The app element tree.
 */
export default function App() {
  const [manager, setManager] = useState<WalletManager | null>(null)
  const [loadError, setLoadError] = useState<Error | null>(null)

  useEffect(() => {
    let cancelled = false
    void loadWalletManager().then(
      (loaded) => {
        if (!cancelled) setManager(loaded)
      },
      (error: unknown) => {
        if (!cancelled) setLoadError(error instanceof Error ? error : new Error('Failed to load wallets'))
      },
    )
    return () => {
      cancelled = true
    }
  }, [])

  if (loadError !== null) throw loadError
  if (manager === null) return <AppLoading />
  return (
    <WalletProvider manager={manager}>
      <Suspense fallback={<AppLoading />}>
        <Home />
      </Suspense>
    </WalletProvider>
  )
}

import { WalletProvider } from '@txnlab/use-wallet-react'
import { Suspense, lazy } from 'react'
import { getWalletManager } from './lib/wallets'

// The lazy import keeps module-evaluation errors in Home's dependency graph inside the ErrorBoundary.
const Home = lazy(() => import('./Home'))

/**
 * Root component: wraps the app in the wallet provider.
 *
 * @returns The app element tree.
 */
export default function App() {
  return (
    <WalletProvider manager={getWalletManager()}>
      <Suspense fallback={null}>
        <Home />
      </Suspense>
    </WalletProvider>
  )
}

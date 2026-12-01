import { WalletProvider } from '@txnlab/use-wallet-react'
import Home from './Home'
import { getWalletManager } from './lib/wallets'

/**
 * Root component: wraps the app in the wallet provider.
 *
 * @returns The app element tree.
 */
export default function App() {
  return (
    <WalletProvider manager={getWalletManager()}>
      <Home />
    </WalletProvider>
  )
}

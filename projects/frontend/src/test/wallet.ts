import type { useWallet } from '@txnlab/use-wallet-react'
import type { Mock } from 'vitest'
import { vi } from 'vitest'

type WalletReturn = ReturnType<typeof useWallet>

/** Wallet connect adapter; tests resolve an account list or reject. */
export type WalletConnect = (...args: unknown[]) => Promise<unknown>

/** Wallet fixture: tests provide the fields the component reads, not a full adapter. */
export interface WalletLike {
  id: string
  metadata: { name: string; icon: string }
  connect: Mock<WalletConnect>
  isActive: boolean
  walletKey?: string
  canSignData?: boolean
  disconnect?: () => Promise<void>
}

/** Wallet message-signing member, typed from the real hook. */
export type WalletSignData = WalletReturn['signData']

/** Minimal wallet-manager surface for tests. */
export interface WalletManagerMock {
  getWallet: (walletKey: string) => { resumeSession: () => Promise<unknown> } | undefined
}

/** Partial wallet context returned by the mocked `useWallet` hook. */
export interface WalletMock {
  wallets?: WalletLike[]
  availableWallets?: WalletLike[]
  activeAddress?: string | null
  activeWallet?: Partial<WalletLike> | null
  signData?: WalletReturn['signData']
  signTransactions?: WalletReturn['signTransactions']
  transactionSigner?: WalletReturn['transactionSigner'] | Record<string, never> | null | undefined
}

/** Partial network context returned by the mocked `useNetwork` hook. */
export interface NetworkMock {
  activeNetworkConfig: { caipChainId: string | undefined }
}

/**
 * Typed `useWallet` mock; pair it with `useWallet: () => useWalletMock()` in the module factory.
 *
 * @returns A typed `useWallet` mock.
 */
export function mockWallet() {
  return vi.fn<() => WalletMock>()
}

/**
 * Fill the wallet-context arrays the connect menu reads, so tests provide only the fields they exercise.
 *
 * @param context Partial wallet context from the test.
 * @returns The context with `wallets` and `availableWallets` defaulted.
 */
export function walletContext(context: WalletMock): WalletMock {
  const wallets = context.wallets ?? []
  return { ...context, wallets, availableWallets: context.availableWallets ?? wallets }
}

/**
 * Typed `useNetwork` mock; pair it with `useNetwork: () => useNetworkMock()` in the module factory.
 *
 * @returns A typed `useNetwork` mock.
 */
export function mockNetwork() {
  return vi.fn<() => NetworkMock>()
}

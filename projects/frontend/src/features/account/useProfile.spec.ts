import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as Backend from '../../lib/backend'
import { TRANSACTION_FALLBACK_NOTICE } from '../../lib/errors'
import { mockNetwork, mockWallet } from '../../test/wallet'
import { useProfile } from './useProfile'

const fetchMyProfileMock = vi.hoisted(() => vi.fn<(input: { onFallback?: (message: string) => void }) => Promise<unknown>>())
const useWalletMock = mockWallet()
const useNetworkMock = mockNetwork()

vi.mock('../../lib/backend', async (importOriginal) => {
  const actual = await importOriginal<typeof Backend>()
  return { ...actual, fetchMyProfile: fetchMyProfileMock }
})
vi.mock('@txnlab/use-wallet-react', () => ({
  useWallet: () => useWalletMock(),
  useNetwork: () => useNetworkMock(),
}))

beforeEach(() => {
  vi.clearAllMocks()
  useWalletMock.mockReturnValue({
    activeAddress: 'ADDRESS',
    signData: vi.fn<() => Promise<never>>(),
    signTransactions: vi.fn<() => Promise<never>>(),
  })
  useNetworkMock.mockReturnValue({ activeNetworkConfig: { caipChainId: 'algorand:testnet' } })
})

describe('useProfile', () => {
  it('shows the transaction fallback notice while the profile loads', async () => {
    let resolveProfile: ((value: unknown) => void) | undefined
    fetchMyProfileMock.mockImplementation((input) => {
      input.onFallback?.(TRANSACTION_FALLBACK_NOTICE)
      return new Promise((resolve) => {
        resolveProfile = resolve
      })
    })

    const { result } = renderHook(() => useProfile())

    await waitFor(() => {
      expect(result.current.loadError).toBe(TRANSACTION_FALLBACK_NOTICE)
    })
    resolveProfile?.(null)
    await waitFor(() => {
      expect(result.current.loadError).toBeNull()
    })
  })
})

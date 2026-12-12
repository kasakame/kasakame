import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as Backend from '../../lib/backend'
import { TRANSACTION_FALLBACK_NOTICE } from '../../lib/errors'
import { mockNetwork, mockWallet } from '../../test/wallet'
import { useProfile } from './useProfile'

const fetchMyProfileMock = vi.hoisted(() => vi.fn<(input: { onFallback?: (message: string) => void }) => Promise<unknown>>())
const saveProfileMock = vi.hoisted(() => vi.fn<() => Promise<unknown>>())
const useWalletMock = mockWallet()
const useNetworkMock = mockNetwork()

vi.mock('../../lib/backend', async (importOriginal) => {
  const actual = await importOriginal<typeof Backend>()
  return { ...actual, fetchMyProfile: fetchMyProfileMock, saveProfile: saveProfileMock }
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

  it('normalizes null saved fields to empty strings', async () => {
    fetchMyProfileMock.mockResolvedValue({
      address: 'ADDRESS',
      display_name: 'Old',
      bio: 'Old bio',
      avatar_cid: 'old',
      email: 'old@example.com',
    })
    saveProfileMock.mockResolvedValue({ address: 'ADDRESS', display_name: null, bio: null, avatar_cid: null, email: null })
    const { result } = renderHook(() => useProfile())
    await waitFor(() => {
      expect(result.current.displayName).toBe('Old')
    })

    act(() => {
      result.current.setDisplayName('New')
      result.current.setBio('New bio')
      result.current.setAvatarCid('new')
      result.current.setEmail('new@example.com')
    })
    await act(async () => {
      await result.current.save()
    })

    expect(result.current.displayName).toBe('')
    expect(result.current.bio).toBe('')
    expect(result.current.avatarCid).toBe('')
    expect(result.current.email).toBe('')
  })
})

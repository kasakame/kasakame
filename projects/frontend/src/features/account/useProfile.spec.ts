import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as Backend from '../../lib/backend'
import { MAX_IMAGE_BYTES } from '../../lib/backend'
import { TRANSACTION_FALLBACK_NOTICE } from '../../lib/errors'
import { mockNetwork, mockWallet } from '../../test/wallet'
import { useProfile } from './useProfile'

const fetchMyProfileMock = vi.hoisted(() => vi.fn<(input: { onFallback?: (message: string) => void }) => Promise<unknown>>())
const saveProfileMock = vi.hoisted(() => vi.fn<(input: Backend.ProfileInput) => Promise<unknown>>())
const uploadAvatarMock = vi.hoisted(() => vi.fn<(input: Backend.ImageUpload) => Promise<string>>())
const useWalletMock = mockWallet()
const useNetworkMock = mockNetwork()

vi.mock('../../lib/backend', async (importOriginal) => {
  const actual = await importOriginal<typeof Backend>()
  return { ...actual, fetchMyProfile: fetchMyProfileMock, saveProfile: saveProfileMock, uploadAvatar: uploadAvatarMock }
})
vi.mock('@txnlab/use-wallet-react', () => ({
  useWallet: () => useWalletMock(),
  useNetwork: () => useNetworkMock(),
}))

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
  fetchMyProfileMock.mockResolvedValue(null)
  uploadAvatarMock.mockResolvedValue('QmUploaded')
  useWalletMock.mockReturnValue({
    activeAddress: 'ADDRESS',
    signData: vi.fn<() => Promise<never>>(),
    signTransactions: vi.fn<() => Promise<never>>(),
  })
  useNetworkMock.mockReturnValue({ activeNetworkConfig: { caipChainId: 'algorand:testnet' } })
})

afterEach(() => {
  vi.unstubAllEnvs()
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
    expect(result.current.avatarUploadAvailable).toBe(true)

    const avatar = new File(['avatar'], 'new.png', { type: 'image/png' })
    act(() => {
      result.current.setDisplayName('New')
      result.current.setBio('New bio')
      result.current.selectAvatar(avatar)
      result.current.setEmail('new@example.com')
    })
    await act(async () => {
      await result.current.save()
    })

    expect(uploadAvatarMock).toHaveBeenCalledWith(expect.objectContaining({ file: avatar }))
    expect(saveProfileMock).toHaveBeenCalledWith(
      expect.objectContaining({ avatarCid: 'QmUploaded', displayName: 'New', bio: 'New bio', email: 'new@example.com' }),
    )
    expect(result.current.displayName).toBe('')
    expect(result.current.bio).toBe('')
    expect(result.current.avatarCid).toBe('')
    expect(result.current.avatarFile).toBeNull()
    expect(result.current.email).toBe('')
  })

  it('validates avatar size and clears the selected avatar', async () => {
    const { result } = renderHook(() => useProfile())
    await waitFor(() => {
      expect(result.current.loading).toBe(false)
    })

    act(() => {
      result.current.selectAvatar(new File(['notes'], 'notes.txt', { type: 'text/plain' }))
    })
    expect(result.current.error).toBe('Avatars must be PNG, JPEG, WebP, or GIF.')
    expect(result.current.avatarFile).toBeNull()

    act(() => {
      result.current.selectAvatar(new File([new Uint8Array(MAX_IMAGE_BYTES + 1)], 'big.png', { type: 'image/png' }))
    })
    expect(result.current.error).toBe('Avatar images must be 5 MiB or smaller.')
    expect(result.current.avatarFile).toBeNull()

    const avatar = new File(['avatar'], 'me.png', { type: 'image/png' })
    act(() => {
      result.current.selectAvatar(avatar)
    })
    expect(result.current.error).toBeNull()
    expect(result.current.avatarFile).toBe(avatar)

    act(() => {
      result.current.clearAvatar()
    })
    expect(result.current.avatarFile).toBeNull()
    expect(result.current.avatarCid).toBe('')
  })

  it('keeps the selected avatar when the upload fails', async () => {
    uploadAvatarMock.mockRejectedValue(new Error('Pinning failed. Try again.'))
    const { result } = renderHook(() => useProfile())
    await waitFor(() => {
      expect(result.current.loading).toBe(false)
    })
    const avatar = new File(['avatar'], 'me.png', { type: 'image/png' })
    act(() => {
      result.current.selectAvatar(avatar)
    })

    await act(async () => {
      await result.current.save()
    })

    expect(result.current.error).toBe('Pinning failed. Try again.')
    expect(result.current.avatarFile).toBe(avatar)
    expect(saveProfileMock).not.toHaveBeenCalled()
  })

  it('reports avatar uploads unavailable without a backend', async () => {
    vi.stubEnv('VITE_BACKEND_URL', '')
    const { result } = renderHook(() => useProfile())
    await waitFor(() => {
      expect(result.current.loading).toBe(false)
    })

    expect(result.current.avatarUploadAvailable).toBe(false)
  })

  it('does not reload when the wallet hook returns new signer functions', async () => {
    useWalletMock.mockImplementation(() => ({
      activeAddress: 'ADDRESS',
      signData: vi.fn<() => Promise<never>>(),
      signTransactions: vi.fn<() => Promise<never>>(),
    }))
    const { result } = renderHook(() => useProfile())
    await waitFor(() => {
      expect(result.current.loading).toBe(false)
    })
    expect(fetchMyProfileMock).toHaveBeenCalledTimes(1)

    act(() => {
      result.current.setDisplayName('Changed')
    })

    expect(result.current.displayName).toBe('Changed')
    expect(fetchMyProfileMock).toHaveBeenCalledTimes(1)
  })
})

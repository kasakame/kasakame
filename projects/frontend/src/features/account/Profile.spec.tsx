import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearProfileCache, clearSession, MAX_IMAGE_BYTES } from '../../lib/backend'
import type * as Log from '../../lib/log'
import { logError } from '../../lib/log'
import type { FetchResult } from '../../test/fetch'
import { mockFetch } from '../../test/fetch'
import { required } from '../../test/required'
import type { WalletSignData } from '../../test/wallet'
import { mockNetwork, mockWallet } from '../../test/wallet'
import Profile from './Profile'

const useWalletMock = mockWallet()
const useNetworkMock = mockNetwork()
const signDataMock = vi.fn<WalletSignData>()
const logErrorMock = vi.mocked(logError)

vi.mock('@txnlab/use-wallet-react', () => ({
  useWallet: () => useWalletMock(),
  useNetwork: () => useNetworkMock(),
}))

vi.mock('../../lib/log', async (importOriginal) => {
  const actual = await importOriginal<typeof Log>()
  return {
    ...actual,
    logError: vi.fn<typeof logError>(),
  }
})

describe('Profile', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    clearProfileCache()
    useWalletMock.mockReturnValue({
      activeAddress: 'ADDRESS',
      signData: signDataMock,
    })
    useNetworkMock.mockReturnValue({ activeNetworkConfig: { caipChainId: 'algorand:testnet' } })
    signDataMock.mockResolvedValue({
      data: '',
      signer: new Uint8Array(),
      domain: '',
      signature: new Uint8Array([1, 2, 3]),
      authenticatorData: new Uint8Array([4, 5, 6]),
    })
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
  })

  afterEach(() => {
    clearSession()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('asks to connect when disconnected', async () => {
    useWalletMock.mockReturnValue({ activeAddress: null })
    const onBack = vi.fn<() => void>()
    const user = userEvent.setup()
    render(<Profile onBack={onBack} />)

    expect(screen.getByText(/Connect your wallet to view your profile/u)).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Profile' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(onBack).toHaveBeenCalledOnce()
  })

  it('loads the saved profile into the form', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ nonce: 'abc123' }) })
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ address: 'ADDRESS' }) })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({ display_name: 'Kyogre Fan', bio: 'Collector', avatar_cid: 'QmAvatar', email: 'kyogre@example.com' }),
        }),
    )
    render(<Profile onBack={() => {}} />)

    expect(await screen.findByDisplayValue('Kyogre Fan')).toBeInTheDocument()
    expect(screen.getByDisplayValue('Collector')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Avatar preview' })).toHaveAttribute(
      'src',
      'https://green-cooperative-koi-991.mypinata.cloud/ipfs/QmAvatar',
    )
    expect(screen.queryByLabelText(/Avatar CID/u)).not.toBeInTheDocument()
    expect(screen.getByDisplayValue('kyogre@example.com')).toBeInTheDocument()
  })

  it('sets stable names and autofill hints on the profile controls', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ nonce: 'abc123' }) })
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ address: 'ADDRESS' }) })
        .mockResolvedValueOnce({ ok: false, status: 404, json: () => Promise.resolve({}) }),
    )
    render(<Profile onBack={() => {}} />)
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save Profile' })).toBeEnabled()
    })

    const displayName = screen.getByLabelText(/Display Name/u)
    expect(displayName).toHaveAttribute('name', 'displayName')
    expect(displayName).toHaveAttribute('autocomplete', 'nickname')
    expect(displayName).toHaveAttribute('placeholder', 'e.g. Alex Rivera…')
    expect(displayName).toHaveClass('border-control', 'bg-card')
    expect(displayName).not.toHaveClass('focus:outline-none')
    const bio = screen.getByLabelText(/Bio/u)
    expect(bio).toHaveAttribute('name', 'bio')
    expect(bio).toHaveAttribute('autocomplete', 'off')
    expect(bio).toHaveAttribute('placeholder', 'e.g. Collector and indie game fan…')
    expect(bio).toHaveClass('resize-y')
    expect(bio).not.toHaveClass('resize-none')
    const avatar = screen.getByLabelText('Choose avatar')
    expect(avatar).toHaveAttribute('name', 'avatar')
    expect(avatar).toHaveAttribute('autocomplete', 'off')
    const email = screen.getByLabelText(/Email/u)
    expect(email).toHaveAttribute('type', 'email')
    expect(email).toHaveAttribute('name', 'email')
    expect(email).toHaveAttribute('autocomplete', 'email')
    expect(email).toHaveAttribute('spellcheck', 'false')
    expect(email).toHaveAttribute('placeholder', 'e.g. you@example.com…')
  })

  it('shows an empty form when no profile exists', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ nonce: 'abc123' }) })
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ address: 'ADDRESS' }) })
        .mockResolvedValueOnce({ ok: false, status: 404, json: () => Promise.resolve({}) }),
    )
    render(<Profile onBack={() => {}} />)

    await waitFor(() => {
      expect(screen.getByLabelText(/Display Name/u)).toHaveValue('')
    })
    expect(screen.getByLabelText(/Bio/u)).toHaveValue('')
    expect(screen.queryByRole('img', { name: 'Avatar preview' })).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/Avatar CID/u)).not.toBeInTheDocument()
  })

  it('clears the form when switching to a wallet with no profile', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ nonce: 'a' }) })
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ address: 'ADDRESS' }) })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ display_name: 'Wallet A', bio: 'A bio', avatar_cid: 'QmA', email: 'a@example.com' }),
        })
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ nonce: 'b' }) })
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ address: 'ADDRESS_B' }) })
        .mockResolvedValueOnce({ ok: false, status: 404, json: () => Promise.resolve({}) }),
    )
    const { rerender } = render(<Profile onBack={() => {}} />)
    expect(await screen.findByDisplayValue('Wallet A')).toBeInTheDocument()

    useWalletMock.mockReturnValue({ activeAddress: 'ADDRESS_B', signData: signDataMock })
    rerender(<Profile onBack={() => {}} />)

    await waitFor(() => {
      expect(screen.getByLabelText(/Display Name/u)).toHaveValue('')
    })
    expect(screen.getByLabelText(/Bio/u)).toHaveValue('')
    expect(screen.queryByRole('img', { name: 'Avatar preview' })).not.toBeInTheDocument()
    expect(screen.getByLabelText(/Email/u)).toHaveValue('')
  })

  it('shows a load error and retries without wiping the form', async () => {
    const fetchMock = mockFetch()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ nonce: 'abc123' }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ address: 'ADDRESS' }) })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ display_name: 'Kyogre Fan', bio: 'Collector', email: 'kyogre@example.com' }),
      })
    vi.stubGlobal('fetch', fetchMock)
    const user = userEvent.setup()
    render(<Profile onBack={() => {}} />)

    expect(await screen.findByText(/Could not load your profile/u)).toBeInTheDocument()
    expect(logErrorMock).toHaveBeenCalledWith('profile-load', expect.any(Error))
    await user.click(screen.getByRole('button', { name: 'Retry' }))

    expect(await screen.findByDisplayValue('Kyogre Fan')).toBeInTheDocument()
    expect(screen.getByDisplayValue('kyogre@example.com')).toBeInTheDocument()
    expect(screen.queryByText(/Could not load your profile/u)).not.toBeInTheDocument()
  })

  it('shows empty fields for missing profile data', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ nonce: 'abc123' }) })
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ address: 'ADDRESS' }) })
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ bio: 'Collector' }) }),
    )
    render(<Profile onBack={() => {}} />)

    expect(await screen.findByDisplayValue('Collector')).toBeInTheDocument()
    expect(screen.getByLabelText(/Display Name/u)).toHaveValue('')
  })

  it('selects, previews, and clears an avatar', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ nonce: 'abc123' }) })
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ address: 'ADDRESS' }) })
        .mockResolvedValueOnce({ ok: false, status: 404, json: () => Promise.resolve({}) }),
    )
    const user = userEvent.setup()
    render(<Profile onBack={() => {}} />)
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save Profile' })).toBeEnabled()
    })
    expect(screen.queryByPlaceholderText(/Qm/u)).not.toBeInTheDocument()

    const picker = screen.getByLabelText('Choose avatar')
    fireEvent.change(picker)
    expect(screen.queryByRole('img', { name: 'Avatar preview' })).not.toBeInTheDocument()
    await user.upload(picker, new File(['avatar'], 'me.png', { type: 'image/png' }))

    expect(screen.getByRole('img', { name: 'Avatar preview' })).toHaveAttribute('src', expect.stringMatching(/^blob:/u))
    expect(screen.getByLabelText('Change avatar')).toHaveProperty('value', '')
    expect(screen.getByRole('button', { name: 'Remove avatar' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Remove avatar' }))

    expect(screen.queryByRole('img', { name: 'Avatar preview' })).not.toBeInTheDocument()
    expect(screen.getByLabelText('Choose avatar')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Remove avatar' })).not.toBeInTheDocument()
  })

  it('rejects an avatar larger than 5 MiB', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ nonce: 'abc123' }) })
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ address: 'ADDRESS' }) })
        .mockResolvedValueOnce({ ok: false, status: 404, json: () => Promise.resolve({}) }),
    )
    const user = userEvent.setup()
    render(<Profile onBack={() => {}} />)
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save Profile' })).toBeEnabled()
    })

    await user.upload(
      screen.getByLabelText('Choose avatar'),
      new File([new Uint8Array(MAX_IMAGE_BYTES + 1)], 'large.png', { type: 'image/png' }),
    )

    expect(await screen.findByRole('alert')).toHaveTextContent('Avatar images must be 5 MiB or smaller.')
    expect(screen.queryByRole('img', { name: 'Avatar preview' })).not.toBeInTheDocument()
  })

  it('clears an existing avatar when saved', async () => {
    const fetchMock = mockFetch()
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ nonce: 'abc123' }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ address: 'ADDRESS' }) })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ display_name: 'Kyogre Fan', bio: 'Collector', avatar_cid: 'QmAvatar', email: 'kyogre@example.com' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ display_name: 'Kyogre Fan', bio: 'Collector', avatar_cid: null, email: 'kyogre@example.com' }),
      })
    vi.stubGlobal('fetch', fetchMock)
    const user = userEvent.setup()
    render(<Profile onBack={() => {}} />)

    expect(await screen.findByRole('img', { name: 'Avatar preview' })).toHaveAttribute(
      'src',
      'https://green-cooperative-koi-991.mypinata.cloud/ipfs/QmAvatar',
    )
    await user.click(screen.getByRole('button', { name: 'Remove avatar' }))
    expect(screen.queryByRole('img', { name: 'Avatar preview' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Save Profile' }))

    expect(await screen.findByText('Profile saved.')).toBeInTheDocument()
    expect(fetchMock.mock.calls[3]?.[1]?.body).toBe(JSON.stringify({ avatar_cid: null }))
    expect(screen.queryByRole('img', { name: 'Avatar preview' })).not.toBeInTheDocument()
  })

  it('shows avatar uploads unavailable without a backend', async () => {
    vi.stubEnv('VITE_BACKEND_URL', '')
    render(<Profile onBack={() => {}} />)
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save Profile' })).toBeEnabled()
    })

    expect(screen.getByText('Avatar uploads need the backend configured.')).toBeInTheDocument()
    expect(screen.queryByLabelText(/Choose avatar|Change avatar/u)).not.toBeInTheDocument()
    expect(screen.queryByLabelText(/Avatar CID/u)).not.toBeInTheDocument()
    expect(screen.queryByPlaceholderText(/Qm/u)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Remove avatar' })).not.toBeInTheDocument()
  })

  it('saves the profile and shows success', async () => {
    const fetchMock = mockFetch()
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ nonce: 'abc123' }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ address: 'ADDRESS' }) })
      .mockResolvedValueOnce({ ok: false, status: 404, json: () => Promise.resolve({}) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ cid: 'QmNewAvatar' }) })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ display_name: 'New Name', avatar_cid: 'QmNewAvatar' }),
      })
    vi.stubGlobal('fetch', fetchMock)
    const user = userEvent.setup()
    render(<Profile onBack={() => {}} />)
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save Profile' })).toBeEnabled()
    })

    await user.clear(screen.getByLabelText(/Display Name/u))
    await user.type(screen.getByLabelText(/Display Name/u), 'New Name')
    await user.type(screen.getByLabelText(/Bio/u), 'A collector')
    await user.upload(screen.getByLabelText('Choose avatar'), new File(['avatar'], 'avatar.png', { type: 'image/png' }))
    expect(screen.getByRole('img', { name: 'Avatar preview' })).toHaveAttribute('src', expect.stringMatching(/^blob:/u))
    await user.type(screen.getByLabelText(/Email/u), 'new@example.com')
    await user.click(screen.getByRole('button', { name: 'Save Profile' }))

    expect(screen.getByRole('form', { name: 'Profile' })).toBeInTheDocument()
    expect(await screen.findByRole('status')).toHaveTextContent('Profile saved.')
    expect(screen.getByLabelText(/Display Name/u)).toHaveValue('New Name')
    expect(screen.getByLabelText(/Bio/u)).toHaveValue('')
    const { calls } = fetchMock.mock
    expect(calls[3]?.[0]).toBe('http://backend/uploads?kind=avatar&filename=avatar.png')
    expect(calls[4]?.[1]?.body).toContain('"avatar_cid":"QmNewAvatar"')
    expect(screen.getByRole('img', { name: 'Avatar preview' })).toHaveAttribute(
      'src',
      'https://green-cooperative-koi-991.mypinata.cloud/ipfs/QmNewAvatar',
    )
  })

  it('saves only the fields the user changed', async () => {
    const fetchMock = mockFetch()
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ nonce: 'abc123' }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ address: 'ADDRESS' }) })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ display_name: 'Old Name', bio: 'Kept bio', email: 'kept@example.com' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ display_name: 'New Name', bio: 'Kept bio', email: 'kept@example.com' }),
      })
    vi.stubGlobal('fetch', fetchMock)
    const user = userEvent.setup()
    render(<Profile onBack={() => {}} />)

    await screen.findByDisplayValue('Old Name')
    await user.clear(screen.getByLabelText(/Display Name/u))
    await user.type(screen.getByLabelText(/Display Name/u), 'New Name')
    await user.click(screen.getByRole('button', { name: 'Save Profile' }))

    expect(await screen.findByText('Profile saved.')).toBeInTheDocument()
    const { calls } = fetchMock.mock
    const saveInit = calls[3]?.[1]
    expect(saveInit?.body).toStrictEqual(JSON.stringify({ display_name: 'New Name' }))
  })

  it('reports no changes when nothing was edited', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ nonce: 'abc123' }) })
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ address: 'ADDRESS' }) })
        .mockResolvedValueOnce({ ok: false, status: 404, json: () => Promise.resolve({}) }),
    )
    const user = userEvent.setup()
    render(<Profile onBack={() => {}} />)

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save Profile' })).toBeEnabled()
    })
    await user.click(screen.getByRole('button', { name: 'Save Profile' }))

    expect(await screen.findByText('No changes.')).toBeInTheDocument()
  })

  it('shows an error when saving fails', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ nonce: 'abc123' }) })
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ address: 'ADDRESS' }) })
        .mockResolvedValueOnce({ ok: false, status: 404, json: () => Promise.resolve({}) })
        .mockResolvedValueOnce({ ok: false, status: 400, json: () => Promise.resolve({}) }),
    )
    const user = userEvent.setup()
    render(<Profile onBack={() => {}} />)

    await user.type(screen.getByLabelText(/Display Name/u), 'New Name')
    await user.click(screen.getByRole('button', { name: 'Save Profile' }))

    expect(await screen.findByText('Saving failed. Try again.')).toBeInTheDocument()
    expect(logErrorMock).toHaveBeenCalledWith('profile-save', expect.any(Error))
  })

  it('goes back from the form', async () => {
    vi.stubGlobal('fetch', mockFetch().mockResolvedValue({ ok: false, status: 404, json: () => Promise.resolve({}) }))
    const onBack = vi.fn<() => void>()
    const user = userEvent.setup()
    render(<Profile onBack={onBack} />)

    await user.click(screen.getByRole('button', { name: '← Back' }))
    expect(onBack).toHaveBeenCalledOnce()
  })

  it('does not update the form when unmounted before a successful load finishes', async () => {
    let resolveProfile: ((value: { ok: boolean; status: number; json: () => Promise<unknown> }) => void) | undefined
    const fetchMock = mockFetch()
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ nonce: 'abc123' }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ address: 'ADDRESS' }) })
      .mockReturnValueOnce(
        new Promise<FetchResult>((resolve) => {
          resolveProfile = resolve
        }),
      )
    vi.stubGlobal('fetch', fetchMock)
    const { unmount } = render(<Profile onBack={() => {}} />)
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(3)
    })
    unmount()

    required(
      resolveProfile,
      'profile fetch was not called',
    )({ ok: true, status: 200, json: () => Promise.resolve({ display_name: 'Late' }) })
    await new Promise((resolve) => {
      setTimeout(resolve, 10)
    })
  })

  it('does not show a load error after unmounting', async () => {
    let rejectProfile: ((reason: unknown) => void) | undefined
    const fetchMock = mockFetch()
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ nonce: 'abc123' }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ address: 'ADDRESS' }) })
      .mockReturnValueOnce(
        new Promise<FetchResult>((_resolve, reject) => {
          rejectProfile = reject
        }),
      )
    vi.stubGlobal('fetch', fetchMock)
    const { unmount } = render(<Profile onBack={() => {}} />)
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(3)
    })
    unmount()

    required(rejectProfile, 'profile fetch was not called')(new Error('offline'))
    await new Promise((resolve) => {
      setTimeout(resolve, 10)
    })
  })
})

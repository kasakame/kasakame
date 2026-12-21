import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { clearAccountCaches } from '../lib/backend'
import { logout } from '../lib/backend'
import { WALLET_NETWORK_COPY } from '../lib/errors'
import type * as Log from '../lib/log'
import { logDebug, logError } from '../lib/log'
import { mockFetch } from '../test/fetch'
import { required } from '../test/required'
import type { WalletConnect, WalletLike, WalletSignData } from '../test/wallet'
import { mockNetwork, mockWallet, walletContext } from '../test/wallet'
import ConnectWallet from './ConnectWallet'

const wallets: WalletLike[] = [
  {
    id: 'pera',
    metadata: { name: 'Pera Wallet', icon: 'http://icon/pera.png' },
    connect: vi.fn<WalletConnect>().mockResolvedValue([{ address: 'ADDRESS' }]),
    isActive: false,
  },
  {
    id: 'defly',
    metadata: { name: 'Defly Wallet', icon: 'http://icon/defly.png' },
    connect: vi.fn<WalletConnect>().mockResolvedValue([{ address: 'ADDRESS' }]),
    isActive: false,
  },
]

const useWalletMock = mockWallet()
const useNetworkMock = mockNetwork()

vi.mock('@txnlab/use-wallet-react', () => ({
  useWallet: () => walletContext(useWalletMock()),
  useNetwork: () => useNetworkMock(),
}))

vi.mock('./Account', () => ({
  default: () => <div>ACCOUNT_VIEW</div>,
}))

const clearAccountCachesMock = vi.fn<typeof clearAccountCaches>()
const logDebugMock = vi.mocked(logDebug)
const logErrorMock = vi.mocked(logError)

vi.mock('../lib/log', async (importOriginal) => {
  const actual = await importOriginal<typeof Log>()
  return {
    ...actual,
    logDebug: vi.fn<typeof logDebug>(),
    logError: vi.fn<typeof logError>(),
  }
})

vi.mock('../lib/backend', async () => {
  const actual = await vi.importActual('../lib/backend')
  return {
    ...actual,
    clearAccountCaches: (address?: string) => {
      clearAccountCachesMock(address)
    },
  }
})

describe('ConnectWallet', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useNetworkMock.mockReturnValue({ activeNetworkConfig: { caipChainId: 'algorand:testnet' } })
  })

  afterEach(async () => {
    await logout('')
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('renders provider buttons when disconnected', () => {
    useWalletMock.mockReturnValue({ wallets, activeAddress: null })
    render(<ConnectWallet openModal onHide={() => {}} onShow={() => {}} />)

    expect(screen.getByText('Pera Wallet')).toBeInTheDocument()
    expect(screen.getByText('Defly Wallet')).toBeInTheDocument()
  })

  it('opens a labelled native dialog with decorative icons and closes via Close or cancel', async () => {
    useWalletMock.mockReturnValue({ wallets, activeAddress: null })
    const onHide = vi.fn<() => void>()
    const user = userEvent.setup()
    const { rerender } = render(<ConnectWallet openModal onHide={onHide} onShow={() => {}} />)

    const dialog = screen.getByRole('dialog', { name: 'Select wallet provider' })
    expect(dialog).toHaveAttribute('aria-labelledby', 'connect-wallet-title')
    expect(dialog).toHaveAttribute('open')
    expect(screen.getByRole('heading', { name: 'Select wallet provider' })).toBeInTheDocument()
    expect(screen.getAllByAltText('')).toHaveLength(2)

    await user.click(screen.getByRole('button', { name: 'Close' }))
    expect(onHide).toHaveBeenCalledOnce()

    const cancelEvent = new Event('cancel', { cancelable: true })
    fireEvent(dialog, cancelEvent)
    expect(cancelEvent.defaultPrevented).toBe(true)
    expect(onHide).toHaveBeenCalledTimes(2)

    rerender(<ConnectWallet openModal={false} onHide={onHide} onShow={() => {}} />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('connects a provider when clicked', async () => {
    useWalletMock.mockReturnValue({ wallets, activeAddress: null })
    useNetworkMock.mockReturnValue({ activeNetworkConfig: { caipChainId: 'algorand:testnet' } })
    wallets[0]?.connect.mockResolvedValueOnce([{ address: 'ADDRESS' }])
    const user = userEvent.setup()
    render(<ConnectWallet openModal onHide={() => {}} onShow={() => {}} />)

    await user.click(screen.getByText('Pera Wallet'))
    expect(wallets[0]?.connect).toHaveBeenCalled()
  })

  it('stays silent when connecting returns no accounts', async () => {
    useWalletMock.mockReturnValue({ wallets, activeAddress: null })
    useNetworkMock.mockReturnValue({ activeNetworkConfig: { caipChainId: 'algorand:testnet' } })
    wallets[0]?.connect.mockResolvedValueOnce([])
    const user = userEvent.setup()
    render(<ConnectWallet openModal onHide={() => {}} onShow={() => {}} />)

    await user.click(screen.getByText('Pera Wallet'))
    expect(wallets[0]?.connect).toHaveBeenCalled()
    expect(screen.queryByText(/Couldn't connect/u)).not.toBeInTheDocument()
  })

  it('skips pre-warming without an account address', async () => {
    const fetchMock = mockFetch()
    vi.stubGlobal('fetch', fetchMock)
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    useWalletMock.mockReturnValue({ wallets, activeAddress: null })
    wallets[0]?.connect.mockResolvedValueOnce([{ address: '' }])
    const user = userEvent.setup()
    render(<ConnectWallet openModal onHide={() => {}} onShow={() => {}} />)

    await user.click(screen.getByText('Pera Wallet'))
    expect(fetchMock).not.toHaveBeenCalled()
    expect(screen.queryByText(/Couldn't connect/u)).not.toBeInTheDocument()
  })

  it('skips pre-warming when no backend URL is configured', async () => {
    const fetchMock = mockFetch()
    vi.stubGlobal('fetch', fetchMock)
    vi.stubEnv('VITE_BACKEND_URL', '')
    const signData = vi.fn<WalletSignData>()
    useWalletMock.mockReturnValue({ wallets, activeAddress: null, signData })
    wallets[0]?.connect.mockResolvedValueOnce([{ address: 'ADDRESS' }])
    const user = userEvent.setup()
    render(<ConnectWallet openModal onHide={() => {}} onShow={() => {}} />)

    await user.click(screen.getByText('Pera Wallet'))
    await waitFor(() => {
      expect(wallets[0]?.connect).toHaveBeenCalled()
    })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(signData).not.toHaveBeenCalled()
    expect(screen.queryByText(/Couldn't connect/u)).not.toBeInTheDocument()
  })

  it('pre-warms the backend session on connect', async () => {
    const signData = vi.fn<WalletSignData>().mockResolvedValue({
      data: '',
      signer: new Uint8Array(),
      domain: '',
      signature: new Uint8Array([1]),
      authenticatorData: new Uint8Array([2]),
    })
    useWalletMock.mockReturnValue({ wallets, activeAddress: null, signData })
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch()
      .mockResolvedValueOnce({ status: 401, json: () => Promise.resolve({}) })
      .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ nonce: 'n' }) })
      .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ address: 'ADDRESS' }) })
    vi.stubGlobal('fetch', fetchMock)
    const user = userEvent.setup()
    render(<ConnectWallet openModal onHide={() => {}} onShow={() => {}} />)

    await user.click(screen.getByText('Pera Wallet'))
    await waitFor(() => {
      expect(signData).toHaveBeenCalled()
    })
    expect(fetchMock.mock.calls[0]?.[0]).toBe('http://backend/me')
    expect(fetchMock.mock.calls[0]?.[1]).toStrictEqual({ credentials: 'include' })
    expect(fetchMock.mock.calls[1]?.[1]).toMatchObject({ credentials: 'include' })
    expect(screen.queryByText(/Couldn't connect/u)).not.toBeInTheDocument()
  })

  it('skips sign-in on connect when GET /me already has a session', async () => {
    const signData = vi.fn<WalletSignData>()
    useWalletMock.mockReturnValue({ wallets, activeAddress: null, signData })
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch().mockResolvedValue({ status: 200, json: () => Promise.resolve({ address: 'ADDRESS' }) })
    vi.stubGlobal('fetch', fetchMock)
    const user = userEvent.setup()
    render(<ConnectWallet openModal onHide={() => {}} onShow={() => {}} />)

    await user.click(screen.getByText('Pera Wallet'))
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('http://backend/me', { credentials: 'include' })
    })
    expect(signData).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('checks GET /me on load and does not prompt when no session exists', async () => {
    const signData = vi.fn<WalletSignData>()
    useWalletMock.mockReturnValue({ wallets, activeAddress: 'ADDRESS', signData })
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch().mockResolvedValue({ status: 401, json: () => Promise.resolve({}) })
    vi.stubGlobal('fetch', fetchMock)
    render(<ConnectWallet openModal onHide={() => {}} onShow={() => {}} />)

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('http://backend/me', { credentials: 'include' })
    })
    expect(signData).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('detects an existing session on load without prompting the wallet', async () => {
    const signData = vi.fn<WalletSignData>()
    useWalletMock.mockReturnValue({ wallets, activeAddress: 'ADDRESS', signData })
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch().mockResolvedValue({ status: 200, json: () => Promise.resolve({ address: 'ADDRESS' }) })
    vi.stubGlobal('fetch', fetchMock)
    render(<ConnectWallet openModal onHide={() => {}} onShow={() => {}} />)

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('http://backend/me', { credentials: 'include' })
    })
    expect(signData).not.toHaveBeenCalled()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('logs a backend prewarm failure at debug without failing connect', async () => {
    const failure = new Error('Method not supported: signData')
    const signData = vi.fn<WalletSignData>().mockRejectedValue(failure)
    wallets[0]?.connect.mockResolvedValueOnce([{ address: 'PREWARM-FAIL-ADDRESS' }])
    useWalletMock.mockReturnValue({ wallets, activeAddress: null, signData })
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce({ status: 401, json: () => Promise.resolve({}) })
        .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ nonce: 'n' }) }),
    )
    const user = userEvent.setup()
    render(<ConnectWallet openModal onHide={() => {}} onShow={() => {}} />)

    await user.click(screen.getByText('Pera Wallet'))
    await waitFor(() => {
      expect(logDebugMock).toHaveBeenCalledWith('session-prewarm', failure)
    })
    expect(logErrorMock).not.toHaveBeenCalled()
    expect(screen.queryByText(/Couldn't connect/u)).not.toBeInTheDocument()
  })

  it('renders the account view and logout when connected', () => {
    const pera = required(wallets[0], 'pera wallet missing from mock')
    const activeWallet = { ...pera, isActive: true, disconnect: vi.fn<() => Promise<void>>() }
    useWalletMock.mockReturnValue({ wallets: [activeWallet], activeAddress: 'ADDRESS' })
    render(<ConnectWallet openModal onHide={() => {}} onShow={() => {}} />)

    expect(screen.getByText('ACCOUNT_VIEW')).toBeInTheDocument()
    expect(screen.getByText('Logout')).toBeInTheDocument()
  })

  it('disconnects the active wallet on logout', async () => {
    const pera = required(wallets[0], 'pera wallet missing from mock')
    const disconnect = vi.fn<() => Promise<void>>()
    const activeWallet = { ...pera, isActive: true, disconnect }
    useWalletMock.mockReturnValue({ wallets: [activeWallet], activeAddress: 'ADDRESS' })
    const user = userEvent.setup()
    render(<ConnectWallet openModal onHide={() => {}} onShow={() => {}} />)

    await user.click(screen.getByText('Logout'))
    expect(disconnect).toHaveBeenCalled()
    expect(clearAccountCachesMock).toHaveBeenCalled()
  })

  it('cleans up and reloads when no wallet is active on logout', async () => {
    const inactiveWallets = wallets.map((w) => ({ ...w, isActive: false }))
    useWalletMock.mockReturnValue({ wallets: inactiveWallets, activeAddress: 'ADDRESS' })
    const removeItemSpy = vi.spyOn(Storage.prototype, 'removeItem')
    const reloadSpy = vi.fn<() => void>()
    Object.defineProperty(globalThis, 'location', {
      configurable: true,
      // eslint-disable-next-line @typescript-eslint/no-misused-spread -- jsdom `Location` is replaced with a plain mock object
      value: { ...globalThis.location, reload: reloadSpy },
    })
    const user = userEvent.setup()
    render(<ConnectWallet openModal onHide={() => {}} onShow={() => {}} />)

    await user.click(screen.getByText('Logout'))
    expect(removeItemSpy).toHaveBeenCalledWith('@txnlab/use-wallet:v5')
    await waitFor(() => {
      expect(reloadSpy).toHaveBeenCalled()
    })
    expect(clearAccountCachesMock).toHaveBeenCalled()
  })

  it('posts to /auth/logout with credentials on explicit logout', async () => {
    const pera = required(wallets[0], 'pera wallet missing from mock')
    const disconnect = vi.fn<() => Promise<void>>()
    const activeWallet = { ...pera, isActive: true, disconnect }
    useWalletMock.mockReturnValue({ wallets: [activeWallet], activeAddress: 'ADDRESS' })
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch()
      .mockResolvedValueOnce({ status: 401, json: () => Promise.resolve({}) })
      .mockResolvedValue({ status: 200, json: () => Promise.resolve({ ok: true }) })
    vi.stubGlobal('fetch', fetchMock)
    const user = userEvent.setup()
    render(<ConnectWallet openModal onHide={() => {}} onShow={() => {}} />)

    await user.click(screen.getByText('Logout'))
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('http://backend/auth/logout', { method: 'POST', credentials: 'include' })
    })
    expect(disconnect).toHaveBeenCalled()
    expect(clearAccountCachesMock).toHaveBeenCalled()
  })

  it('cancels prewarm sign-in when the account disconnects first', async () => {
    const signData = vi.fn<WalletSignData>()
    let resolveMe: ((value: { status: number; json: () => Promise<unknown> }) => void) | undefined
    const fetchMock = mockFetch()
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveMe = resolve
        }),
      )
      .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ ok: true }) })
    vi.stubGlobal('fetch', fetchMock)
    const pera = required(wallets[0], 'pera wallet missing from mock')
    const disconnect = vi.fn<() => Promise<void>>().mockResolvedValue()
    const activeWallet = { ...pera, isActive: true, disconnect }
    useWalletMock.mockReturnValue({ wallets: [pera], activeAddress: null, signData })
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const user = userEvent.setup()
    const { rerender } = render(<ConnectWallet openModal onHide={() => {}} onShow={() => {}} />)

    await user.click(screen.getByText('Pera Wallet'))
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('http://backend/me', { credentials: 'include' })
    })
    useWalletMock.mockReturnValue({ wallets: [activeWallet], activeAddress: 'ADDRESS', signData })
    rerender(<ConnectWallet openModal onHide={() => {}} onShow={() => {}} />)
    await user.click(screen.getByText('Logout'))
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('http://backend/auth/logout', { method: 'POST', credentials: 'include' })
    })
    required(resolveMe, 'session check was not requested')({ status: 401, json: () => Promise.resolve({}) })
    await new Promise((resolve) => {
      setTimeout(resolve, 0)
    })

    expect(signData).not.toHaveBeenCalled()
    expect(fetchMock.mock.calls.map(([url]) => url)).toStrictEqual(['http://backend/me', 'http://backend/auth/logout'])
  })

  it('logs disconnect failures on logout and posts logout again on the next switch', async () => {
    const pera = required(wallets[0], 'pera wallet missing from mock')
    const failure = new Error('disconnect failed')
    const disconnect = vi.fn<() => Promise<void>>().mockRejectedValue(failure)
    const activeWallet = { ...pera, isActive: true, disconnect }
    useWalletMock.mockReturnValue({ wallets: [activeWallet], activeAddress: 'ADDRESS-A' })
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch()
      .mockResolvedValueOnce({ status: 401, json: () => Promise.resolve({}) })
      .mockResolvedValue({ status: 200, json: () => Promise.resolve({ ok: true }) })
    vi.stubGlobal('fetch', fetchMock)
    const user = userEvent.setup()
    const { rerender } = render(<ConnectWallet openModal onHide={() => {}} onShow={() => {}} />)
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('http://backend/me', { credentials: 'include' })
    })

    await user.click(screen.getByText('Logout'))
    await waitFor(() => {
      expect(logErrorMock).toHaveBeenCalledWith('logout', failure)
      expect(fetchMock).toHaveBeenCalledWith('http://backend/auth/logout', { method: 'POST', credentials: 'include' })
    })

    useWalletMock.mockReturnValue({ wallets, activeAddress: 'ADDRESS-B' })
    rerender(<ConnectWallet openModal onHide={() => {}} onShow={() => {}} />)
    await waitFor(() => {
      const logoutCalls = fetchMock.mock.calls.filter(([url]) => url === 'http://backend/auth/logout')
      expect(logoutCalls).toHaveLength(2)
    })
  })

  it('does not post /auth/logout twice when the wallet disconnects after explicit logout', async () => {
    const pera = required(wallets[0], 'pera wallet missing from mock')
    const disconnect = vi.fn<() => Promise<void>>().mockResolvedValue()
    const activeWallet = { ...pera, isActive: true, disconnect }
    useWalletMock.mockReturnValue({ wallets: [activeWallet], activeAddress: 'ADDRESS' })
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch()
      .mockResolvedValueOnce({ status: 401, json: () => Promise.resolve({}) })
      .mockResolvedValue({ status: 200, json: () => Promise.resolve({ ok: true }) })
    vi.stubGlobal('fetch', fetchMock)
    const user = userEvent.setup()
    const { rerender } = render(<ConnectWallet openModal onHide={() => {}} onShow={() => {}} />)

    await user.click(screen.getByText('Logout'))
    await waitFor(() => {
      expect(disconnect).toHaveBeenCalled()
    })
    await new Promise((resolve) => {
      setTimeout(resolve, 0)
    })
    useWalletMock.mockReturnValue({ wallets: [activeWallet], activeAddress: null })
    rerender(<ConnectWallet openModal onHide={() => {}} onShow={() => {}} />)

    const logoutCalls = fetchMock.mock.calls.filter(([url]) => url === 'http://backend/auth/logout')
    expect(logoutCalls).toHaveLength(1)
  })

  it('logs out when the active address switches', async () => {
    useWalletMock.mockReturnValue({ wallets, activeAddress: 'ADDRESS-A' })
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch()
      .mockResolvedValueOnce({ status: 401, json: () => Promise.resolve({}) })
      .mockResolvedValue({ status: 200, json: () => Promise.resolve({ ok: true }) })
    vi.stubGlobal('fetch', fetchMock)
    const { rerender } = render(<ConnectWallet openModal onHide={() => {}} onShow={() => {}} />)
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('http://backend/me', { credentials: 'include' })
    })

    useWalletMock.mockReturnValue({ wallets, activeAddress: 'ADDRESS-B' })
    rerender(<ConnectWallet openModal onHide={() => {}} onShow={() => {}} />)

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('http://backend/auth/logout', { method: 'POST', credentials: 'include' })
    })
  })

  it('logs out when the active address disconnects', async () => {
    useWalletMock.mockReturnValue({ wallets, activeAddress: 'ADDRESS-B' })
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch()
      .mockResolvedValueOnce({ status: 401, json: () => Promise.resolve({}) })
      .mockResolvedValue({ status: 200, json: () => Promise.resolve({ ok: true }) })
    vi.stubGlobal('fetch', fetchMock)
    const { rerender } = render(<ConnectWallet openModal onHide={() => {}} onShow={() => {}} />)
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('http://backend/me', { credentials: 'include' })
    })

    useWalletMock.mockReturnValue({ wallets, activeAddress: null })
    rerender(<ConnectWallet openModal onHide={() => {}} onShow={() => {}} />)

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith('http://backend/auth/logout', { method: 'POST', credentials: 'include' })
    })
  })

  it('clears account caches when the active address changes or disconnects', () => {
    clearAccountCachesMock.mockClear()
    useWalletMock.mockReturnValue({ wallets, activeAddress: 'ADDRESS-A' })
    const { rerender } = render(<ConnectWallet openModal onHide={() => {}} onShow={() => {}} />)
    expect(clearAccountCachesMock).not.toHaveBeenCalled()

    useWalletMock.mockReturnValue({ wallets, activeAddress: 'ADDRESS-B' })
    rerender(<ConnectWallet openModal onHide={() => {}} onShow={() => {}} />)
    expect(clearAccountCachesMock).toHaveBeenCalledWith('ADDRESS-A')

    useWalletMock.mockReturnValue({ wallets, activeAddress: null })
    rerender(<ConnectWallet openModal onHide={() => {}} onShow={() => {}} />)
    expect(clearAccountCachesMock).toHaveBeenLastCalledWith('ADDRESS-B')
  })

  it('renders the KMD wallet as "LocalNet Wallet" without an icon', () => {
    const kmdWallet = {
      id: 'kmd',
      metadata: { name: 'LocalNet', icon: 'http://icon/kmd.png' },
      connect: vi.fn<WalletConnect>(),
      isActive: false,
    }
    useWalletMock.mockReturnValue({ wallets: [kmdWallet], activeAddress: null })
    render(<ConnectWallet openModal onHide={() => {}} onShow={() => {}} />)

    expect(screen.getByText('LocalNet Wallet')).toBeInTheDocument()
    expect(screen.queryByAltText('wallet_icon_kmd')).not.toBeInTheDocument()
  })

  it('shows an error when connecting fails', async () => {
    useWalletMock.mockReturnValue({ wallets, activeAddress: null })
    const defly = required(wallets[1], 'defly wallet missing from mock')
    const failure = new Error('no extension')
    defly.connect.mockRejectedValueOnce(failure)
    const onHide = vi.fn<() => void>()
    const onShow = vi.fn<() => void>()
    const user = userEvent.setup()
    render(<ConnectWallet openModal onHide={onHide} onShow={onShow} />)

    await user.click(screen.getByText('Defly Wallet'))
    expect(await screen.findByRole('alert')).toHaveTextContent(/Couldn't connect to Defly Wallet/u)
    expect(logErrorMock).toHaveBeenCalledWith('connect', failure, { walletId: 'defly' })
    expect(logDebugMock).not.toHaveBeenCalled()
    expect(onHide).toHaveBeenCalled()
    expect(onShow).toHaveBeenCalled()
  })

  it('shows the switch-network message when the wallet is on another chain', async () => {
    const pera = required(wallets[0], 'pera wallet missing from mock')
    useWalletMock.mockReturnValue({ wallets: [pera], activeAddress: null })
    pera.connect.mockRejectedValueOnce(
      Object.assign(new Error('There was an error while connecting'), { data: { type: 'CONNECT_NETWORK_MISMATCH' } }),
    )
    const onShow = vi.fn<() => void>()
    const user = userEvent.setup()
    render(<ConnectWallet openModal onHide={() => {}} onShow={onShow} />)

    await user.click(screen.getByText('Pera Wallet'))
    expect(await screen.findByText(WALLET_NETWORK_COPY)).toBeInTheDocument()
    expect(onShow).toHaveBeenCalled()
  })

  it('offers only wallets available on this network and explains the rest', () => {
    const pera = required(wallets[0], 'pera wallet missing from mock')
    const defly = required(wallets[1], 'defly wallet missing from mock')
    useWalletMock.mockReturnValue({ wallets: [pera, defly], availableWallets: [pera], activeAddress: null })
    render(<ConnectWallet openModal onHide={() => {}} onShow={() => {}} />)

    expect(screen.getByText('Pera Wallet')).toBeInTheDocument()
    expect(screen.queryByText('Defly Wallet')).not.toBeInTheDocument()
    expect(screen.getByText('Not available on this network: Defly Wallet.')).toBeInTheDocument()
  })

  it('logs a dismissal at debug and stays silent in the UI', async () => {
    useWalletMock.mockReturnValue({ wallets, activeAddress: null })
    const defly = required(wallets[1], 'defly wallet missing from mock')
    const failure = new Error('Connect modal is closed by user')
    defly.connect.mockRejectedValueOnce(failure)
    const onShow = vi.fn<() => void>()
    const user = userEvent.setup()
    render(<ConnectWallet openModal onHide={() => {}} onShow={onShow} />)

    await user.click(screen.getByText('Defly Wallet'))
    await waitFor(() => {
      expect(onShow).toHaveBeenCalled()
    })
    expect(logDebugMock).toHaveBeenCalledWith('connect', failure, { walletId: 'defly' })
    expect(logErrorMock).not.toHaveBeenCalled()
    expect(screen.queryByText(/Couldn't connect/u)).not.toBeInTheDocument()
  })

  it('hides the menu when a provider flow starts', async () => {
    useWalletMock.mockReturnValue({ wallets, activeAddress: null })
    const onHide = vi.fn<() => void>()
    const onShow = vi.fn<() => void>()
    const user = userEvent.setup()
    render(<ConnectWallet openModal onHide={onHide} onShow={onShow} />)

    await user.click(screen.getByText('Defly Wallet'))
    expect(onHide).toHaveBeenCalled()
    expect(onShow).not.toHaveBeenCalled()
  })
})

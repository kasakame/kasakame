import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as Log from '../../lib/log'
import { logError } from '../../lib/log'
import type { WalletConnect, WalletManagerMock } from '../../test/wallet'
import { mockNetwork, mockWallet, walletContext } from '../../test/wallet'
import Nav from './Nav'

const useWalletMock = mockWallet()
const useNetworkMock = mockNetwork()
const { getWalletManagerMock } = vi.hoisted(() => ({ getWalletManagerMock: vi.fn<() => WalletManagerMock>() }))
const logErrorMock = vi.mocked(logError)

vi.mock('@txnlab/use-wallet-react', () => ({
  useWallet: () => walletContext(useWalletMock()),
  useNetwork: () => useNetworkMock(),
}))

vi.mock('../../lib/log', async (importOriginal) => {
  const actual = await importOriginal<typeof Log>()
  return {
    ...actual,
    logError: vi.fn<typeof logError>(),
  }
})

vi.mock('../../lib/wallets', () => ({
  loadWalletManager: () => Promise.resolve(getWalletManagerMock()),
}))

const defaultProps = {
  onNavigateHome: () => {},
  onNavigateProfile: () => {},
  onNavigatePledges: () => {},
  onNavigateSettings: () => {},
  searchQuery: '',
  onSearchChange: () => {},
}

type NavTestProps = Omit<ComponentProps<typeof Nav>, 'walletOpen' | 'onWalletOpenChange'>

function ControlledNav(props: NavTestProps) {
  const [walletOpen, setWalletOpen] = useState(false)
  return <Nav {...props} walletOpen={walletOpen} onWalletOpenChange={setWalletOpen} />
}

const realVisibility = Object.getOwnPropertyDescriptor(document, 'visibilityState')

function showTab() {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
}

function hideTab() {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
}

describe('Nav', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useWalletMock.mockReturnValue({ activeAddress: null, wallets: [] })
    useNetworkMock.mockReturnValue({ activeNetworkConfig: { caipChainId: 'algorand:testnet' } })
    getWalletManagerMock.mockReturnValue({ getWallet: () => undefined })
  })

  afterEach(() => {
    if (realVisibility) Object.defineProperty(document, 'visibilityState', realVisibility)
  })

  it('renders the brand and connect button when disconnected', () => {
    render(<ControlledNav {...defaultProps} />)
    expect(screen.getByRole('banner')).toBeInTheDocument()
    expect(screen.getByText('kasakame')).toBeInTheDocument()
    expect(screen.getByText('Connect wallet')).toBeInTheDocument()
  })

  it('reports navbar search input changes and keeps Enter from submitting', async () => {
    const onSearchChange = vi.fn<(query: string) => void>()
    const user = userEvent.setup()
    render(<ControlledNav {...defaultProps} searchQuery="First" onSearchChange={onSearchChange} />)
    const search = screen.getByRole('searchbox', { name: 'Search campaigns by title' })

    expect(search).toHaveValue('First')
    await user.type(search, 'x{Enter}')
    expect(onSearchChange).toHaveBeenCalledWith('Firstx')
  })

  it('exposes aria-expanded and dismisses the menu and account dialog with Escape', async () => {
    useWalletMock.mockReturnValue({ activeAddress: 'CONNECTED', wallets: [] })
    const user = userEvent.setup()
    render(<ControlledNav {...defaultProps} />)

    const menuButton = screen.getByRole('button', { name: 'Menu' })
    expect(menuButton).toHaveAttribute('aria-expanded', 'false')
    await user.click(menuButton)
    expect(menuButton).toHaveAttribute('aria-expanded', 'true')
    await user.keyboard('{ArrowDown}')
    const profileItem = screen.getByRole('button', { name: 'Profile' })
    profileItem.focus()
    await user.keyboard('{Escape}')
    expect(menuButton).toHaveAttribute('aria-expanded', 'false')
    expect(menuButton).toHaveFocus()
    expect(screen.queryByRole('button', { name: 'Profile' })).not.toBeInTheDocument()

    const accountButton = screen.getByRole('button', { name: 'Account' })
    expect(accountButton).toHaveAttribute('aria-expanded', 'false')
    await user.click(accountButton)
    expect(accountButton).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(accountButton).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('renders the ellipsed address and account button when connected', () => {
    useWalletMock.mockReturnValue({ activeAddress: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789' })
    render(<ControlledNav {...defaultProps} />)
    expect(screen.getByText('ABCDEF...456789')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Account' })).toBeInTheDocument()
  })

  it('calls onNavigateHome when the brand is clicked', async () => {
    const onNavigateHome = vi.fn<() => void>()
    const user = userEvent.setup()
    render(<ControlledNav {...defaultProps} onNavigateHome={onNavigateHome} />)
    await user.click(screen.getByText('kasakame'))
    expect(onNavigateHome).toHaveBeenCalled()
  })

  it('opens the wallet modal when the connect button is clicked', async () => {
    const user = userEvent.setup()
    render(<ControlledNav {...defaultProps} />)
    await user.click(screen.getByText('Connect wallet'))
    expect(screen.getByText('Select wallet provider')).toBeInTheDocument()
  })

  it('reopens the menu when connecting fails', async () => {
    const connect = vi.fn<WalletConnect>().mockRejectedValue(new Error('no extension'))
    useWalletMock.mockReturnValue({
      activeAddress: null,
      wallets: [{ id: 'pera', metadata: { name: 'Pera Wallet', icon: '' }, connect, isActive: false }],
    })
    const user = userEvent.setup()
    render(<ControlledNav {...defaultProps} />)
    await user.click(screen.getByText('Connect wallet'))
    await user.click(screen.getByText('Pera Wallet'))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(await screen.findByText(/Couldn't connect to Pera Wallet/u)).toBeInTheDocument()
  })

  it('keeps the menu open when disconnecting while it is open', async () => {
    useWalletMock.mockReturnValue({ activeAddress: 'CONNECTED', wallets: [] })
    const user = userEvent.setup()
    const { rerender } = render(<ControlledNav {...defaultProps} />)
    await user.click(screen.getByRole('button', { name: 'Account' }))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    useWalletMock.mockReturnValue({ activeAddress: null, wallets: [] })
    rerender(<ControlledNav {...defaultProps} />)
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })

  it('hides the menu when a provider flow starts', async () => {
    const connect = vi.fn<WalletConnect>().mockResolvedValue([{ address: 'ADDRESS' }])
    useWalletMock.mockReturnValue({
      activeAddress: null,
      wallets: [{ id: 'pera', metadata: { name: 'Pera Wallet', icon: '' }, connect, isActive: false }],
    })
    const user = userEvent.setup()
    render(<ControlledNav {...defaultProps} />)
    await user.click(screen.getByText('Connect wallet'))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await user.click(screen.getByText('Pera Wallet'))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('closes the wallet banner after a successful connect', async () => {
    useWalletMock.mockReturnValue({ activeAddress: null, wallets: [] })
    const user = userEvent.setup()
    const { rerender } = render(<ControlledNav {...defaultProps} />)
    await user.click(screen.getByText('Connect wallet'))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    useWalletMock.mockReturnValue({ activeAddress: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789', wallets: [] })
    rerender(<ControlledNav {...defaultProps} />)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('toggles the wallet banner when the connect button is clicked twice', async () => {
    useWalletMock.mockReturnValue({ activeAddress: null, wallets: [] })
    const user = userEvent.setup()
    render(<ControlledNav {...defaultProps} />)
    await user.click(screen.getByText('Connect wallet'))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await user.click(screen.getByText('Connect wallet'))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('closes the wallet banner when clicking outside the nav', async () => {
    useWalletMock.mockReturnValue({ activeAddress: null, wallets: [] })
    const user = userEvent.setup()
    render(
      <>
        <ControlledNav {...defaultProps} />
        <main>page content</main>
      </>,
    )
    await user.click(screen.getByText('Connect wallet'))
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    await user.click(screen.getByText('page content'))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('hides the menu button when disconnected', () => {
    useWalletMock.mockReturnValue({ activeAddress: null, wallets: [] })
    render(<ControlledNav {...defaultProps} />)
    expect(screen.queryByRole('button', { name: 'Menu' })).not.toBeInTheDocument()
  })

  it('opens the menu and navigates to each section', async () => {
    const props = {
      onNavigateHome: vi.fn<() => void>(),
      onNavigateProfile: vi.fn<() => void>(),
      onNavigatePledges: vi.fn<() => void>(),
      onNavigateSettings: vi.fn<() => void>(),
      searchQuery: '',
      onSearchChange: vi.fn<(query: string) => void>(),
    }
    useWalletMock.mockReturnValue({ activeAddress: 'CONNECTED', wallets: [] })
    const user = userEvent.setup()
    render(<ControlledNav {...props} />)

    await user.click(screen.getByRole('button', { name: 'Menu' }))
    await user.click(screen.getByRole('button', { name: 'Profile' }))
    expect(props.onNavigateProfile).toHaveBeenCalledOnce()
    expect(screen.queryByRole('button', { name: 'Profile' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Menu' }))
    await user.click(screen.getByRole('button', { name: 'My Pledges' }))
    expect(props.onNavigatePledges).toHaveBeenCalledOnce()

    await user.click(screen.getByRole('button', { name: 'Menu' }))
    expect(screen.queryByRole('button', { name: 'My Projects' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Settings' }))
    expect(props.onNavigateSettings).toHaveBeenCalledOnce()
  })

  it('closes the menu when clicking outside of it', async () => {
    useWalletMock.mockReturnValue({ activeAddress: 'CONNECTED', wallets: [] })
    const user = userEvent.setup()
    render(
      <>
        <ControlledNav {...defaultProps} />
        <main>page content</main>
      </>,
    )
    await user.click(screen.getByRole('button', { name: 'Menu' }))
    expect(screen.getByRole('button', { name: 'Profile' })).toBeInTheDocument()
    await user.click(screen.getByText('page content'))
    expect(screen.queryByRole('button', { name: 'Profile' })).not.toBeInTheDocument()
  })

  it('revalidates the bridge when the tab becomes visible', async () => {
    const resumeSession = vi.fn<() => Promise<unknown>>().mockResolvedValue(['ADDRESS'])
    getWalletManagerMock.mockReturnValue({ getWallet: (key: string) => (key === 'defly' ? { resumeSession } : undefined) })
    useWalletMock.mockReturnValue({ activeAddress: 'ADDRESS', activeWallet: { walletKey: 'defly' }, wallets: [] })
    showTab()
    render(<ControlledNav {...defaultProps} />)

    document.dispatchEvent(new Event('visibilitychange'))
    await waitFor(() => {
      expect(resumeSession).toHaveBeenCalledOnce()
    })
  })

  it('skips revalidation while the tab is hidden', async () => {
    const resumeSession = vi.fn<() => Promise<unknown>>().mockResolvedValue(['ADDRESS'])
    getWalletManagerMock.mockReturnValue({ getWallet: () => ({ resumeSession }) })
    useWalletMock.mockReturnValue({ activeAddress: 'ADDRESS', activeWallet: { walletKey: 'defly' }, wallets: [] })
    hideTab()
    render(<ControlledNav {...defaultProps} />)

    document.dispatchEvent(new Event('visibilitychange'))
    await waitFor(() => {
      expect(screen.getByText('kasakame')).toBeInTheDocument()
    })
    expect(resumeSession).not.toHaveBeenCalled()
  })

  it('logs a dead bridge failure and keeps the UI quiet', async () => {
    const failure = new Error('No accounts found!')
    const resumeSession = vi.fn<() => Promise<unknown>>().mockRejectedValue(failure)
    getWalletManagerMock.mockReturnValue({ getWallet: () => ({ resumeSession }) })
    useWalletMock.mockReturnValue({ activeAddress: 'ADDRESS', activeWallet: { walletKey: 'defly' }, wallets: [] })
    showTab()
    render(<ControlledNav {...defaultProps} />)

    document.dispatchEvent(new Event('visibilitychange'))
    await waitFor(() => {
      expect(resumeSession).toHaveBeenCalledOnce()
      expect(logErrorMock).toHaveBeenCalledWith('session-liveness', expect.any(Error))
    })
    expect(logErrorMock.mock.calls[0]?.[1]).toHaveProperty('cause', failure)
    expect(screen.queryByText(/session expired/iu)).not.toBeInTheDocument()
  })

  it('stops revalidating after unmount', async () => {
    const resumeSession = vi.fn<() => Promise<unknown>>().mockResolvedValue(['ADDRESS'])
    getWalletManagerMock.mockReturnValue({ getWallet: () => ({ resumeSession }) })
    useWalletMock.mockReturnValue({ activeAddress: 'ADDRESS', activeWallet: { walletKey: 'defly' }, wallets: [] })
    showTab()
    const { unmount } = render(<ControlledNav {...defaultProps} />)
    unmount()

    document.dispatchEvent(new Event('visibilitychange'))
    await waitFor(() => {
      expect(screen.queryByText('kasakame')).not.toBeInTheDocument()
    })
    expect(resumeSession).not.toHaveBeenCalled()
  })
})

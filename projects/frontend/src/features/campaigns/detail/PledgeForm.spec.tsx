import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchSpendableBalance } from '../../../lib/algorand'
import { syncCatalogCampaign } from '../../../lib/backend'
import { logError } from '../../../lib/log'
import { pledge } from '../../../lib/transaction'
import type { WalletMock } from '../../../test/wallet'
import { mockWallet } from '../../../test/wallet'
import PledgeForm from './PledgeForm'

const pledgeMock = vi.mocked(pledge)
const fetchSpendableBalanceMock = vi.mocked(fetchSpendableBalance)
const logErrorMock = vi.mocked(logError)
const syncCatalogCampaignMock = vi.mocked(syncCatalogCampaign)

vi.mock('../../../lib/log', () => ({
  logError: vi.fn<typeof logError>(),
}))

vi.mock('../../../lib/algorand', () => ({
  fetchSpendableBalance: vi.fn<typeof fetchSpendableBalance>(),
}))

vi.mock('../../../lib/transaction', () => ({
  pledge: vi.fn<typeof pledge>(),
}))

vi.mock('../../../lib/backend', () => ({
  syncCatalogCampaign: vi.fn<typeof syncCatalogCampaign>(),
}))

const disconnectMock = vi.fn<() => Promise<void>>()

const activeWalletSession: WalletMock = {
  activeAddress: 'ADDRESS',
  activeWallet: { disconnect: disconnectMock },
  transactionSigner: {},
}

const useWalletMock = mockWallet()

vi.mock('@txnlab/use-wallet-react', () => ({
  useWallet: () => useWalletMock(),
}))

vi.mock('../../../lib/wallets', async (importOriginal) => {
  const actual: { disconnectQuietly: (wallet: unknown) => Promise<void> } = await importOriginal()
  return {
    disconnectQuietly: actual.disconnectQuietly,
    loadWalletManager: () => Promise.resolve({ getWallet: () => undefined }),
  }
})

describe('PledgeForm', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    disconnectMock.mockResolvedValue(undefined)
    useWalletMock.mockReturnValue(activeWalletSession)
    pledgeMock.mockResolvedValue({ txIds: ['TX'], confirmedRound: 99n })
    syncCatalogCampaignMock.mockResolvedValue(undefined)
    fetchSpendableBalanceMock.mockResolvedValue(1_000_000_000n)
  })

  it('wraps the pledge controls in a labelled form with an explicit amount label', () => {
    render(<PledgeForm appId={42n} address="ADDRESS" onPledged={() => {}} />)

    expect(screen.getByRole('form', { name: 'Back this campaign' })).toBeInTheDocument()
    expect(screen.getByLabelText('Amount (ALGO)')).toBe(screen.getByPlaceholderText('Amount in ALGO'))
  })

  it('submits a pledge and calls onPledged', async () => {
    pledgeMock.mockResolvedValue({ txIds: ['TX'], confirmedRound: 99n })
    const onPledged = vi.fn<() => void>()
    const user = userEvent.setup()
    render(<PledgeForm appId={42n} address="ADDRESS" onPledged={onPledged} />)

    await user.type(screen.getByPlaceholderText('Amount in ALGO'), '5')
    await user.click(screen.getByRole('button', { name: 'Pledge' }))

    expect(pledgeMock).toHaveBeenCalledWith(42n, { address: 'ADDRESS', signer: {} }, 5_000_000n)
    expect(syncCatalogCampaignMock).toHaveBeenCalledWith(42n)
    expect(onPledged).toHaveBeenCalled()
    expect(await screen.findByText(/Confirmed in round 99/u)).toBeInTheDocument()
    expect(screen.getByText('Pledge sent!')).toHaveAttribute('role', 'status')
    expect(screen.getByRole('link', { name: 'View transaction' })).toHaveAttribute('href', 'https://lora.algokit.io/localnet/tx/TX')
  })

  it('does not block a pledge on a pending catalog sync hint', async () => {
    syncCatalogCampaignMock.mockReturnValue(new Promise<void>(() => {}))
    const onPledged = vi.fn<() => void>()
    const user = userEvent.setup()
    render(<PledgeForm appId={42n} address="ADDRESS" onPledged={onPledged} />)

    await user.type(screen.getByPlaceholderText('Amount in ALGO'), '5')
    await user.click(screen.getByRole('button', { name: 'Pledge' }))

    expect(await screen.findByText('Pledge sent!')).toBeInTheDocument()
    expect(onPledged).toHaveBeenCalled()
    expect(syncCatalogCampaignMock).toHaveBeenCalledWith(42n)
  })

  it('rejects a pledge below the 0.1 ALGO minimum', async () => {
    const user = userEvent.setup()
    render(<PledgeForm appId={42n} address="ADDRESS" onPledged={() => {}} />)

    await user.type(screen.getByPlaceholderText('Amount in ALGO'), '0.000001')
    await user.click(screen.getByRole('button', { name: 'Pledge' }))

    expect(await screen.findByText(/Minimum pledge is 0.1 ALGO/u)).toBeInTheDocument()
    expect(pledgeMock).not.toHaveBeenCalled()
  })

  it('accepts a pledge exactly at the 0.1 ALGO minimum and shows the round when the node omits it', async () => {
    pledgeMock.mockResolvedValue({ txIds: ['TX'] })
    const onPledged = vi.fn<() => void>()
    const user = userEvent.setup()
    render(<PledgeForm appId={42n} address="ADDRESS" onPledged={onPledged} />)

    await user.type(screen.getByPlaceholderText('Amount in ALGO'), '0.1')
    await user.click(screen.getByRole('button', { name: 'Pledge' }))

    expect(pledgeMock).toHaveBeenCalledWith(42n, { address: 'ADDRESS', signer: {} }, 100_000n)
    expect(onPledged).toHaveBeenCalled()
    expect(await screen.findByText(/Confirmed ·/u)).toBeInTheDocument()
  })

  it('rejects a pledge above the 10 billion ALGO cap', async () => {
    const user = userEvent.setup()
    render(<PledgeForm appId={42n} address="ADDRESS" onPledged={() => {}} />)

    await user.type(screen.getByPlaceholderText('Amount in ALGO'), '10000000001')
    await user.click(screen.getByRole('button', { name: 'Pledge' }))

    expect(await screen.findByText(/Pledge must be 10 billion ALGO or less/u)).toBeInTheDocument()
    expect(pledgeMock).not.toHaveBeenCalled()
  })

  it('rejects a pledge the wallet cannot cover with fees', async () => {
    fetchSpendableBalanceMock.mockResolvedValue(5_000_000n)
    const user = userEvent.setup()
    render(<PledgeForm appId={42n} address="ADDRESS" onPledged={() => {}} />)

    await user.type(screen.getByPlaceholderText('Amount in ALGO'), '5')
    await user.click(screen.getByRole('button', { name: 'Pledge' }))

    expect(await screen.findByText(/at least 5\.01 ALGO/u)).toBeInTheDocument()
    expect(pledgeMock).not.toHaveBeenCalled()
  })

  it('blocks a pledge when the wallet balance cannot be read', async () => {
    fetchSpendableBalanceMock.mockRejectedValue(new Error('offline'))
    const user = userEvent.setup()
    render(<PledgeForm appId={42n} address="ADDRESS" onPledged={() => {}} />)

    await user.type(screen.getByPlaceholderText('Amount in ALGO'), '5')
    await user.click(screen.getByRole('button', { name: 'Pledge' }))

    expect(await screen.findByText(/Could not read your wallet balance/u)).toBeInTheDocument()
    expect(pledgeMock).not.toHaveBeenCalled()
  })

  it('shows an error message when pledge fails', async () => {
    pledgeMock.mockRejectedValue(new Error('boom'))
    const user = userEvent.setup()
    render(<PledgeForm appId={42n} address="ADDRESS" onPledged={() => {}} />)

    await user.type(screen.getByPlaceholderText('Amount in ALGO'), '5')
    await user.click(screen.getByRole('button', { name: 'Pledge' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/Failed to pledge/u)
  })

  it('suggests reconnecting when the wallet session is dead', async () => {
    pledgeMock.mockRejectedValue(new Error('PeraWalletConnect was not initialized correctly.'))
    const user = userEvent.setup()
    render(<PledgeForm appId={42n} address="ADDRESS" onPledged={() => {}} />)

    await user.type(screen.getByPlaceholderText('Amount in ALGO'), '5')
    await user.click(screen.getByRole('button', { name: 'Pledge' }))

    expect(await screen.findByText(/Connect your wallet again/u)).toBeInTheDocument()
    expect(disconnectMock).toHaveBeenCalledOnce()
  })

  it('tells the user to reconnect manually when there is no wallet to clear', async () => {
    useWalletMock.mockReturnValue({ activeAddress: 'ADDRESS', activeWallet: null, transactionSigner: {} })
    pledgeMock.mockRejectedValue(new Error('PeraWalletConnect was not initialized correctly.'))
    const user = userEvent.setup()
    render(<PledgeForm appId={42n} address="ADDRESS" onPledged={() => {}} />)

    await user.type(screen.getByPlaceholderText('Amount in ALGO'), '5')
    await user.click(screen.getByRole('button', { name: 'Pledge' }))

    expect(await screen.findByText(/Disconnect and reconnect your wallet/u)).toBeInTheDocument()
  })

  it('reports a rejection plainly and logs the failure', async () => {
    pledgeMock.mockRejectedValue(new Error('Transaction rejected by user'))
    const user = userEvent.setup()
    render(<PledgeForm appId={42n} address="ADDRESS" onPledged={() => {}} />)

    await user.type(screen.getByPlaceholderText('Amount in ALGO'), '5')
    await user.click(screen.getByRole('button', { name: 'Pledge' }))

    expect(await screen.findByText(/Transaction rejected in your wallet/u)).toBeInTheDocument()
    expect(logErrorMock).toHaveBeenCalledWith('pledge', expect.any(Error))
    expect(syncCatalogCampaignMock).not.toHaveBeenCalled()
  })

  it('shows an error for invalid amounts', async () => {
    const user = userEvent.setup()
    render(<PledgeForm appId={42n} address="ADDRESS" onPledged={() => {}} />)

    await user.type(screen.getByPlaceholderText('Amount in ALGO'), '1.1234567')
    await user.click(screen.getByRole('button', { name: 'Pledge' }))

    expect(await screen.findByText(/Enter a valid amount in ALGO with up to 6 decimals/u)).toBeInTheDocument()
    expect(pledgeMock).not.toHaveBeenCalled()
  })

  it('disables the button without a transaction signer', async () => {
    useWalletMock.mockReturnValue({ transactionSigner: null })
    const user = userEvent.setup()
    render(<PledgeForm appId={42n} address="ADDRESS" onPledged={() => {}} />)

    const button = screen.getByRole('button', { name: 'Pledge' })
    expect(button).toBeDisabled()
    await user.click(button)
    expect(pledgeMock).not.toHaveBeenCalled()
  })
})

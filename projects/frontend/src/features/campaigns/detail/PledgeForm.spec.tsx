import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { logError } from '../../../lib/log'
import { pledge } from '../../../lib/transaction'
import type { WalletMock } from '../../../test/wallet'
import { mockWallet } from '../../../test/wallet'
import PledgeForm from './PledgeForm'

const pledgeMock = vi.mocked(pledge)
const logErrorMock = vi.mocked(logError)

vi.mock('../../../lib/log', () => ({
  logError: vi.fn<typeof logError>(),
}))

vi.mock('../../../lib/transaction', async () => {
  const actual: { disconnectQuietly: (wallet: unknown) => Promise<void> } = await vi.importActual('../../../lib/transaction')
  return {
    pledge: vi.fn<typeof pledge>(),
    disconnectQuietly: actual.disconnectQuietly,
  }
})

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

describe('PledgeForm', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    disconnectMock.mockResolvedValue(undefined)
    useWalletMock.mockReturnValue(activeWalletSession)
    pledgeMock.mockResolvedValue({ txIds: ['TX'], confirmedRound: 99n })
  })

  it('submits a pledge and calls onPledged', async () => {
    pledgeMock.mockResolvedValue({ txIds: ['TX'], confirmedRound: 99n })
    const onPledged = vi.fn<() => void>()
    const user = userEvent.setup()
    render(<PledgeForm appId={42n} onPledged={onPledged} />)

    await user.type(screen.getByPlaceholderText('Amount in ALGO'), '5')
    await user.click(screen.getByRole('button', { name: 'Pledge' }))

    expect(pledgeMock).toHaveBeenCalledWith(42n, { address: 'ADDRESS', signer: {} }, 5_000_000n)
    expect(onPledged).toHaveBeenCalled()
    expect(await screen.findByText(/Confirmed in round 99/u)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'View transaction' })).toHaveAttribute('href', 'https://lora.algokit.io/localnet/tx/TX')
  })

  it('rejects a pledge below the 0.1 ALGO minimum', async () => {
    const user = userEvent.setup()
    render(<PledgeForm appId={42n} onPledged={() => {}} />)

    await user.type(screen.getByPlaceholderText('Amount in ALGO'), '0.000001')
    await user.click(screen.getByRole('button', { name: 'Pledge' }))

    expect(await screen.findByText(/Minimum pledge is 0.1 ALGO/u)).toBeInTheDocument()
    expect(pledgeMock).not.toHaveBeenCalled()
  })

  it('accepts a pledge exactly at the 0.1 ALGO minimum and shows the round when the node omits it', async () => {
    pledgeMock.mockResolvedValue({ txIds: ['TX'] })
    const onPledged = vi.fn<() => void>()
    const user = userEvent.setup()
    render(<PledgeForm appId={42n} onPledged={onPledged} />)

    await user.type(screen.getByPlaceholderText('Amount in ALGO'), '0.1')
    await user.click(screen.getByRole('button', { name: 'Pledge' }))

    expect(pledgeMock).toHaveBeenCalledWith(42n, { address: 'ADDRESS', signer: {} }, 100_000n)
    expect(onPledged).toHaveBeenCalled()
    expect(await screen.findByText(/Confirmed ·/u)).toBeInTheDocument()
  })

  it('shows an error message when pledge fails', async () => {
    pledgeMock.mockRejectedValue(new Error('boom'))
    const user = userEvent.setup()
    render(<PledgeForm appId={42n} onPledged={() => {}} />)

    await user.type(screen.getByPlaceholderText('Amount in ALGO'), '5')
    await user.click(screen.getByRole('button', { name: 'Pledge' }))

    expect(await screen.findByText(/Failed to pledge/u)).toBeInTheDocument()
  })

  it('suggests reconnecting when the wallet session is dead', async () => {
    pledgeMock.mockRejectedValue(new Error('PeraWalletConnect was not initialized correctly.'))
    const user = userEvent.setup()
    render(<PledgeForm appId={42n} onPledged={() => {}} />)

    await user.type(screen.getByPlaceholderText('Amount in ALGO'), '5')
    await user.click(screen.getByRole('button', { name: 'Pledge' }))

    expect(await screen.findByText(/Connect your wallet again/u)).toBeInTheDocument()
    expect(disconnectMock).toHaveBeenCalledOnce()
  })

  it('tells the user to reconnect manually when there is no wallet to clear', async () => {
    useWalletMock.mockReturnValue({ activeAddress: 'ADDRESS', activeWallet: null, transactionSigner: {} })
    pledgeMock.mockRejectedValue(new Error('PeraWalletConnect was not initialized correctly.'))
    const user = userEvent.setup()
    render(<PledgeForm appId={42n} onPledged={() => {}} />)

    await user.type(screen.getByPlaceholderText('Amount in ALGO'), '5')
    await user.click(screen.getByRole('button', { name: 'Pledge' }))

    expect(await screen.findByText(/Disconnect and reconnect your wallet/u)).toBeInTheDocument()
  })

  it('hints at connecting when disconnected', () => {
    useWalletMock.mockReturnValue({ activeAddress: null, activeWallet: null, transactionSigner: {} })
    render(<PledgeForm appId={42n} onPledged={() => {}} />)

    expect(screen.getByText(/Connect your wallet to pledge/u)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Pledge' })).toBeDisabled()
  })

  it('reports a rejection plainly and logs the failure', async () => {
    pledgeMock.mockRejectedValue(new Error('Transaction rejected by user'))
    const user = userEvent.setup()
    render(<PledgeForm appId={42n} onPledged={() => {}} />)

    await user.type(screen.getByPlaceholderText('Amount in ALGO'), '5')
    await user.click(screen.getByRole('button', { name: 'Pledge' }))

    expect(await screen.findByText(/Transaction rejected in your wallet/u)).toBeInTheDocument()
    expect(logErrorMock).toHaveBeenCalledWith('pledge', expect.any(Error))
  })

  it('shows an error for invalid amounts', async () => {
    const user = userEvent.setup()
    render(<PledgeForm appId={42n} onPledged={() => {}} />)

    await user.type(screen.getByPlaceholderText('Amount in ALGO'), 'abc')
    await user.click(screen.getByRole('button', { name: 'Pledge' }))

    expect(await screen.findByText(/Failed to pledge/u)).toBeInTheDocument()
  })

  it('does nothing when the wallet is not connected', async () => {
    useWalletMock.mockReturnValue({ activeAddress: null, transactionSigner: null })
    const user = userEvent.setup()
    render(<PledgeForm appId={42n} onPledged={() => {}} />)

    const button = screen.getByRole('button', { name: 'Pledge' })
    expect(button).toBeDisabled()
    await user.click(button)
    expect(pledgeMock).not.toHaveBeenCalled()
  })
})

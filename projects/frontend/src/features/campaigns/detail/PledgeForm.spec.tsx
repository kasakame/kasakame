import { MAX_PLEDGE_MICRO_ALGOS } from '@kasakame/constants'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchSpendableBalance } from '../../../lib/algorand'
import { syncCatalogCampaign } from '../../../lib/backend'
import type { CampaignViewModel } from '../../../lib/campaign'
import { formatDeadline } from '../../../lib/format'
import { logError } from '../../../lib/log'
import { pledge } from '../../../lib/transaction'
import { CAMPAIGN_NOW_SECONDS, campaignViewModel } from '../../../test/campaign'
import type { WalletMock } from '../../../test/wallet'
import { mockWallet } from '../../../test/wallet'
import PledgeForm from './PledgeForm'

const pledgeMock = vi.mocked(pledge)
const OPEN_CAMPAIGN = campaignViewModel('open')

function renderPledgeForm(campaign: CampaignViewModel = OPEN_CAMPAIGN, onPledged: () => void = () => {}): void {
  render(<PledgeForm address="ADDRESS" campaign={campaign} nowSeconds={CAMPAIGN_NOW_SECONDS} onPledged={onPledged} />)
}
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
    renderPledgeForm()

    expect(screen.getByRole('form', { name: 'Back this campaign' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 2, name: 'Back this campaign' })).toBeInTheDocument()
    const amount = screen.getByLabelText('Amount (ALGO)')
    expect(amount).toBe(screen.getByPlaceholderText('e.g. 5 ALGO…'))
    expect(amount).toHaveAttribute('name', 'amount')
    expect(amount).toHaveAttribute('autocomplete', 'off')
    expect(amount).toHaveAttribute('aria-describedby', 'pledge-minimum')
    expect(amount).not.toHaveAttribute('aria-invalid')
    expect(screen.getByText('Minimum 0.1 ALGO.')).toHaveAttribute('id', 'pledge-minimum')
    expect(screen.getByText(/In the final 24 hours, a campaign that has reached its goal is protected/u)).toBeInTheDocument()
    expect(screen.getByText(/One-day campaigns get this protection as soon as they reach their goal/u)).toBeInTheDocument()
  })

  it('submits a pledge and calls onPledged', async () => {
    pledgeMock.mockResolvedValue({ txIds: ['TX'], confirmedRound: 99n })
    const onPledged = vi.fn<() => void>()
    const user = userEvent.setup()
    renderPledgeForm(OPEN_CAMPAIGN, onPledged)

    await user.type(screen.getByPlaceholderText('e.g. 5 ALGO…'), '5')
    await user.click(screen.getByRole('button', { name: 'Pledge' }))

    expect(pledgeMock).toHaveBeenCalledWith(42n, { address: 'ADDRESS', signer: {} }, 5_000_000n)
    expect(syncCatalogCampaignMock).toHaveBeenCalledWith(42n)
    expect(onPledged).toHaveBeenCalled()
    expect(await screen.findByText(/Confirmed in round 99/u)).toBeInTheDocument()
    expect(screen.getByText('Pledge sent!')).toHaveAttribute('role', 'status')
    expect(screen.getByRole('link', { name: 'View transaction (opens in a new tab)' })).toHaveAttribute(
      'href',
      'https://lora.algokit.io/localnet/tx/TX',
    )
  })

  it('does not block a pledge on a pending catalog sync hint', async () => {
    syncCatalogCampaignMock.mockReturnValue(new Promise<void>(() => {}))
    const onPledged = vi.fn<() => void>()
    const user = userEvent.setup()
    renderPledgeForm(OPEN_CAMPAIGN, onPledged)

    await user.type(screen.getByPlaceholderText('e.g. 5 ALGO…'), '5')
    await user.click(screen.getByRole('button', { name: 'Pledge' }))

    expect(await screen.findByText('Pledge sent!')).toBeInTheDocument()
    expect(onPledged).toHaveBeenCalled()
    expect(syncCatalogCampaignMock).toHaveBeenCalledWith(42n)
  })

  it('rejects a pledge below the 0.1 ALGO minimum', async () => {
    const user = userEvent.setup()
    renderPledgeForm()
    const amount = screen.getByPlaceholderText('e.g. 5 ALGO…')

    await user.type(amount, '0.000001')
    await user.click(screen.getByRole('button', { name: 'Pledge' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(/Minimum pledge is 0.1 ALGO/u)
    expect(alert).toHaveAttribute('id', 'pledge-message')
    expect(alert).toHaveClass('text-danger')
    expect(amount).toHaveAttribute('aria-invalid', 'true')
    expect(amount).toHaveAttribute('aria-describedby', 'pledge-minimum pledge-message')
    expect(pledgeMock).not.toHaveBeenCalled()

    await user.type(amount, '1')
    expect(amount).not.toHaveAttribute('aria-invalid')
    expect(amount).toHaveAttribute('aria-describedby', 'pledge-minimum')
    expect(screen.queryByText(/Minimum pledge is 0.1 ALGO/u)).not.toBeInTheDocument()
  })

  it('accepts a pledge exactly at the 0.1 ALGO minimum and shows the round when the node omits it', async () => {
    pledgeMock.mockResolvedValue({ txIds: ['TX'] })
    const onPledged = vi.fn<() => void>()
    const user = userEvent.setup()
    renderPledgeForm(OPEN_CAMPAIGN, onPledged)

    await user.type(screen.getByPlaceholderText('e.g. 5 ALGO…'), '0.1')
    await user.click(screen.getByRole('button', { name: 'Pledge' }))

    expect(pledgeMock).toHaveBeenCalledWith(42n, { address: 'ADDRESS', signer: {} }, 100_000n)
    expect(onPledged).toHaveBeenCalled()
    expect(await screen.findByText(/Confirmed ·/u)).toBeInTheDocument()
  })

  it('rejects a pledge above the 10 billion ALGO cap', async () => {
    const user = userEvent.setup()
    renderPledgeForm()

    await user.type(screen.getByPlaceholderText('e.g. 5 ALGO…'), '10000000001')
    await user.click(screen.getByRole('button', { name: 'Pledge' }))

    expect(await screen.findByText(/Pledge must be 10 billion ALGO or less/u)).toBeInTheDocument()
    expect(pledgeMock).not.toHaveBeenCalled()
  })

  it('rejects a pledge the wallet cannot cover with fees', async () => {
    fetchSpendableBalanceMock.mockResolvedValue(5_000_000n)
    const user = userEvent.setup()
    renderPledgeForm()

    await user.type(screen.getByPlaceholderText('e.g. 5 ALGO…'), '5')
    await user.click(screen.getByRole('button', { name: 'Pledge' }))

    expect(await screen.findByText(/at least 5\.01 ALGO/u)).toBeInTheDocument()
    expect(screen.getByPlaceholderText('e.g. 5 ALGO…')).not.toHaveAttribute('aria-invalid')
    expect(pledgeMock).not.toHaveBeenCalled()
  })

  it('blocks a pledge when the wallet balance cannot be read', async () => {
    fetchSpendableBalanceMock.mockRejectedValue(new Error('offline'))
    const user = userEvent.setup()
    renderPledgeForm()

    await user.type(screen.getByPlaceholderText('e.g. 5 ALGO…'), '5')
    await user.click(screen.getByRole('button', { name: 'Pledge' }))

    expect(await screen.findByText(/Could not read your wallet balance/u)).toBeInTheDocument()
    expect(pledgeMock).not.toHaveBeenCalled()
  })

  it('shows an error message when pledge fails', async () => {
    pledgeMock.mockRejectedValue(new Error('boom'))
    const user = userEvent.setup()
    renderPledgeForm()

    await user.type(screen.getByPlaceholderText('e.g. 5 ALGO…'), '5')
    await user.click(screen.getByRole('button', { name: 'Pledge' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(/Failed to pledge/u)
    expect(alert).toHaveClass('text-danger')
  })

  it('suggests reconnecting when the wallet session is dead', async () => {
    pledgeMock.mockRejectedValue(new Error('PeraWalletConnect was not initialized correctly.'))
    const user = userEvent.setup()
    renderPledgeForm()

    await user.type(screen.getByPlaceholderText('e.g. 5 ALGO…'), '5')
    await user.click(screen.getByRole('button', { name: 'Pledge' }))

    expect(await screen.findByText(/Connect your wallet again/u)).toBeInTheDocument()
    expect(disconnectMock).toHaveBeenCalledOnce()
  })

  it('tells the user to reconnect manually when there is no wallet to clear', async () => {
    useWalletMock.mockReturnValue({ activeAddress: 'ADDRESS', activeWallet: null, transactionSigner: {} })
    pledgeMock.mockRejectedValue(new Error('PeraWalletConnect was not initialized correctly.'))
    const user = userEvent.setup()
    renderPledgeForm()

    await user.type(screen.getByPlaceholderText('e.g. 5 ALGO…'), '5')
    await user.click(screen.getByRole('button', { name: 'Pledge' }))

    expect(await screen.findByText(/Disconnect and reconnect your wallet/u)).toBeInTheDocument()
  })

  it('reports a rejection plainly and logs the failure', async () => {
    pledgeMock.mockRejectedValue(new Error('Transaction rejected by user'))
    const user = userEvent.setup()
    renderPledgeForm()

    await user.type(screen.getByPlaceholderText('e.g. 5 ALGO…'), '5')
    await user.click(screen.getByRole('button', { name: 'Pledge' }))

    expect(await screen.findByText(/Transaction rejected in your wallet/u)).toBeInTheDocument()
    expect(logErrorMock).toHaveBeenCalledWith('pledge', expect.any(Error))
    expect(syncCatalogCampaignMock).not.toHaveBeenCalled()
  })

  it('shows an error for invalid amounts', async () => {
    const user = userEvent.setup()
    renderPledgeForm()

    await user.type(screen.getByPlaceholderText('e.g. 5 ALGO…'), '1.1234567')
    await user.click(screen.getByRole('button', { name: 'Pledge' }))

    expect(await screen.findByText(/Enter a valid amount in ALGO with up to 6 decimals/u)).toBeInTheDocument()
    expect(pledgeMock).not.toHaveBeenCalled()
  })

  it('disables the button without a transaction signer', async () => {
    useWalletMock.mockReturnValue({ transactionSigner: null })
    const user = userEvent.setup()
    renderPledgeForm()

    const button = screen.getByRole('button', { name: 'Pledge' })
    expect(button).toBeDisabled()
    await user.click(button)
    expect(pledgeMock).not.toHaveBeenCalled()
  })

  it('rejects a pledge above the remaining capacity of a capped campaign', async () => {
    const campaign = campaignViewModel('open', {
      hardCapMicroAlgos: 20_000_000n,
      remainingCapacityMicroAlgos: 5_000_000n,
      raisedMicroAlgos: 15_000_000n,
    })
    const user = userEvent.setup()
    renderPledgeForm(campaign)

    expect(screen.getByText('Remaining capacity: 5 ALGO')).toBeInTheDocument()
    expect(screen.getByPlaceholderText('e.g. 5 ALGO…')).toHaveAttribute('aria-describedby', 'pledge-guidance pledge-minimum')
    await user.type(screen.getByPlaceholderText('e.g. 5 ALGO…'), '6')
    await user.click(screen.getByRole('button', { name: 'Pledge' }))

    expect(await screen.findByText('Pledge must be at most the remaining capacity of 5 ALGO.')).toBeInTheDocument()
    expect(pledgeMock).not.toHaveBeenCalled()
  })

  it('accepts a pledge equal to the remaining capacity', async () => {
    const campaign = campaignViewModel('open', {
      hardCapMicroAlgos: 20_000_000n,
      remainingCapacityMicroAlgos: 5_000_000n,
      raisedMicroAlgos: 15_000_000n,
    })
    const onPledged = vi.fn<() => void>()
    const user = userEvent.setup()
    renderPledgeForm(campaign, onPledged)

    await user.type(screen.getByPlaceholderText('e.g. 5 ALGO…'), '5')
    await user.click(screen.getByRole('button', { name: 'Pledge' }))

    expect(pledgeMock).toHaveBeenCalledWith(42n, { address: 'ADDRESS', signer: {} }, 5_000_000n)
    expect(onPledged).toHaveBeenCalled()
  })

  it('disables pledging and explains the Max Goal is reached at zero capacity', () => {
    const campaign = campaignViewModel('open', { hardCapMicroAlgos: 20_000_000n, remainingCapacityMicroAlgos: 0n })
    renderPledgeForm(campaign)

    expect(
      screen.getByText(
        /This campaign has reached its Max Goal and no longer accepts pledges\. Cancel and claim rules still follow the deadline\./u,
      ),
    ).toBeInTheDocument()
    expect(screen.queryByText(/Remaining capacity:/u)).not.toBeInTheDocument()
    expect(screen.getByPlaceholderText('e.g. 5 ALGO…')).toBeDisabled()
    expect(screen.getByPlaceholderText('e.g. 5 ALGO…')).toHaveAttribute('aria-describedby', 'pledge-guidance pledge-minimum')
    expect(screen.getByRole('button', { name: 'Pledge' })).toBeDisabled()
    fireEvent.submit(screen.getByRole('form', { name: 'Back this campaign' }))
    expect(pledgeMock).not.toHaveBeenCalled()
  })

  it('keeps the contract pledge maximum when reported remaining capacity is higher', async () => {
    const campaign = campaignViewModel('open', {
      hardCapMicroAlgos: MAX_PLEDGE_MICRO_ALGOS + 1n,
      remainingCapacityMicroAlgos: MAX_PLEDGE_MICRO_ALGOS + 1n,
      raisedMicroAlgos: 0n,
    })
    const user = userEvent.setup()
    renderPledgeForm(campaign)

    await user.type(screen.getByPlaceholderText('e.g. 5 ALGO…'), '10000000001')
    await user.click(screen.getByRole('button', { name: 'Pledge' }))

    expect(await screen.findByText('Pledge must be 10 billion ALGO or less.')).toBeInTheDocument()
    expect(pledgeMock).not.toHaveBeenCalled()
  })

  it('disables pledging and shows when a scheduled campaign opens', () => {
    const startsAt = CAMPAIGN_NOW_SECONDS + 3_600n
    const campaign = campaignViewModel('open', { startsAtSeconds: startsAt })
    renderPledgeForm(campaign)

    expect(screen.getByText(`Pledging opens on ${formatDeadline(startsAt)} (in 1h 0m).`)).toBeInTheDocument()
    expect(screen.getByPlaceholderText('e.g. 5 ALGO…')).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Pledge' })).toBeDisabled()
    fireEvent.submit(screen.getByRole('form', { name: 'Back this campaign' }))
    expect(pledgeMock).not.toHaveBeenCalled()
  })

  it('keeps pledging enabled once a scheduled campaign has started', () => {
    const campaign = campaignViewModel('open', { startsAtSeconds: CAMPAIGN_NOW_SECONDS - 60n })
    renderPledgeForm(campaign)

    expect(screen.queryByText(/Pledging opens/u)).not.toBeInTheDocument()
    expect(screen.getByPlaceholderText('e.g. 5 ALGO…')).toBeEnabled()
  })
})

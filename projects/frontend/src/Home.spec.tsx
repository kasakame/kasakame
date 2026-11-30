import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Home from './Home'
import { mockWallet } from './test/wallet'

const useWalletMock = mockWallet()

vi.mock('@txnlab/use-wallet-react', () => ({
  useWallet: () => useWalletMock(),
}))

vi.mock('./features/layout', () => ({
  Nav: ({ onNavigateHome, onNavigatePledges }: { onNavigateHome: () => void; onNavigatePledges: () => void }) => (
    <>
      <button type="button" onClick={onNavigateHome}>
        NAV_HOME
      </button>
      <button type="button" onClick={onNavigatePledges}>
        NAV_PLEDGES
      </button>
    </>
  ),
  Footer: () => <footer>FOOTER</footer>,
}))

vi.mock('./features/campaigns', () => ({
  CampaignList: ({ onSelectCampaign }: { onSelectCampaign: (id: bigint) => void }) => (
    <button
      type="button"
      onClick={() => {
        onSelectCampaign(42n)
      }}
    >
      OPEN_CAMPAIGN_42
    </button>
  ),
  CampaignDetail: ({ appId, onBack }: { appId: bigint; onBack: () => void }) => (
    <div>
      DETAIL_{appId.toString()}
      <button type="button" onClick={onBack}>
        BACK
      </button>
    </div>
  ),
  CreateCampaignForm: ({ onCreated, onCancel }: { onCreated: (id: bigint) => void; onCancel: () => void }) => (
    <div>
      CREATE_FORM
      <button
        type="button"
        onClick={() => {
          onCreated(99n)
        }}
      >
        CREATED_99
      </button>
      <button type="button" onClick={onCancel}>
        CANCEL
      </button>
    </div>
  ),
  MyPledges: () => <div>MY_PLEDGES</div>,
}))

describe('Home', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useWalletMock.mockReturnValue({})
  })

  afterEach(() => {
    // Reset the history state so tests don't leak between cases.
    globalThis.history.replaceState(null, '')
  })

  it('renders the campaign list by default', () => {
    render(<Home />)
    expect(screen.getByText('Campaigns')).toBeInTheDocument()
  })

  it('disables creating when disconnected', () => {
    render(<Home />)

    expect(screen.getByRole('button', { name: '+ New campaign' })).toBeDisabled()
    expect(screen.getByText(/Connect your wallet to create a campaign/u)).toBeInTheDocument()
  })

  it('opens the create view when connected', async () => {
    useWalletMock.mockReturnValue({ activeAddress: 'ADDRESS' })
    const user = userEvent.setup()
    render(<Home />)
    const button = screen.getByRole('button', { name: '+ New campaign' })

    expect(button).toBeEnabled()
    expect(screen.queryByText(/Connect your wallet to create a campaign/u)).not.toBeInTheDocument()
    await user.click(button)

    expect(screen.getByText('CREATE_FORM')).toBeInTheDocument()
  })

  it('opens the detail view when a campaign is selected', async () => {
    const user = userEvent.setup()
    render(<Home />)

    await user.click(screen.getByText('OPEN_CAMPAIGN_42'))

    expect(screen.getByText('DETAIL_42')).toBeInTheDocument()
  })

  it('returns to the list from the detail back button', async () => {
    const user = userEvent.setup()
    render(<Home />)

    await user.click(screen.getByText('OPEN_CAMPAIGN_42'))
    expect(screen.getByText('DETAIL_42')).toBeInTheDocument()

    await user.click(screen.getByText('BACK'))
    expect(screen.getByText('Campaigns')).toBeInTheDocument()
  })

  it('restores the list when a popstate has no state', () => {
    render(<Home />)

    globalThis.history.pushState(null, '')
    globalThis.dispatchEvent(new PopStateEvent('popstate', { state: null }))

    expect(screen.getByText('Campaigns')).toBeInTheDocument()
  })

  it('navigates home from the brand button', async () => {
    const user = userEvent.setup()
    render(<Home />)

    await user.click(screen.getByText('OPEN_CAMPAIGN_42'))
    await user.click(screen.getByText('NAV_HOME'))

    expect(screen.getByText('Campaigns')).toBeInTheDocument()
  })
})

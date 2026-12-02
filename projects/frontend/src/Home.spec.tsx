import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Home from './Home'
import { mockWallet } from './test/wallet'

const useWalletMock = mockWallet()

vi.mock('@txnlab/use-wallet-react', () => ({
  useWallet: () => useWalletMock(),
}))

vi.mock('./features/layout', () => ({
  Nav: ({
    onNavigateHome,
    onNavigateProfile,
    onNavigatePledges,
    onNavigateProjects,
    onNavigateSettings,
  }: {
    onNavigateHome: () => void
    onNavigateProfile: () => void
    onNavigatePledges: () => void
    onNavigateProjects: () => void
    onNavigateSettings: () => void
  }) => (
    <>
      <button type="button" onClick={onNavigateHome}>
        NAV_HOME
      </button>
      <button type="button" onClick={onNavigateProfile}>
        NAV_PROFILE
      </button>
      <button type="button" onClick={onNavigatePledges}>
        NAV_PLEDGES
      </button>
      <button type="button" onClick={onNavigateProjects}>
        NAV_PROJECTS
      </button>
      <button type="button" onClick={onNavigateSettings}>
        NAV_SETTINGS
      </button>
    </>
  ),
  Footer: () => <footer>FOOTER</footer>,
}))

vi.mock('./features/account', () => ({
  Profile: ({ onBack }: { onBack: () => void }) => (
    <div>
      PROFILE
      <button type="button" onClick={onBack}>
        PROFILE_BACK
      </button>
    </div>
  ),
  Settings: ({ onBack }: { onBack: () => void }) => (
    <div>
      SETTINGS
      <button type="button" onClick={onBack}>
        SETTINGS_BACK
      </button>
    </div>
  ),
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
  MyPledges: ({ onSelectCampaign, onBack }: { onSelectCampaign: (id: bigint) => void; onBack: () => void }) => (
    <div>
      MY_PLEDGES
      <button
        type="button"
        onClick={() => {
          onSelectCampaign(7n)
        }}
      >
        PLEDGE_7
      </button>
      <button type="button" onClick={onBack}>
        PLEDGES_BACK
      </button>
    </div>
  ),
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
    expect(screen.getByText('FOOTER')).toBeInTheDocument()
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

  it('opens the created campaign', async () => {
    useWalletMock.mockReturnValue({ activeAddress: 'ADDRESS' })
    const user = userEvent.setup()
    render(<Home />)

    await user.click(screen.getByRole('button', { name: '+ New campaign' }))
    await user.click(screen.getByText('CREATED_99'))

    expect(screen.getByText('DETAIL_99')).toBeInTheDocument()
  })

  it('cancels creation with a history back', async () => {
    useWalletMock.mockReturnValue({ activeAddress: 'ADDRESS' })
    const user = userEvent.setup()
    render(<Home />)

    await user.click(screen.getByRole('button', { name: '+ New campaign' }))
    await user.click(screen.getByText('CANCEL'))

    await waitFor(() => {
      expect(screen.getByText('Campaigns')).toBeInTheDocument()
    })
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

  it('navigates home from the brand button', async () => {
    const user = userEvent.setup()
    render(<Home />)

    await user.click(screen.getByText('OPEN_CAMPAIGN_42'))
    await user.click(screen.getByText('NAV_HOME'))

    expect(screen.getByText('Campaigns')).toBeInTheDocument()
  })

  it('navigates to the profile and back', async () => {
    const user = userEvent.setup()
    render(<Home />)

    await user.click(screen.getByText('NAV_PROFILE'))
    expect(screen.getByText('PROFILE')).toBeInTheDocument()

    await user.click(screen.getByText('PROFILE_BACK'))
    expect(screen.getByText('Campaigns')).toBeInTheDocument()
  })

  it('opens a campaign from my pledges', async () => {
    const user = userEvent.setup()
    render(<Home />)

    await user.click(screen.getByText('NAV_PLEDGES'))
    await user.click(screen.getByText('PLEDGE_7'))

    expect(screen.getByText('DETAIL_7')).toBeInTheDocument()
  })

  it('returns to the list from my pledges', async () => {
    const user = userEvent.setup()
    render(<Home />)

    await user.click(screen.getByText('NAV_PLEDGES'))
    await user.click(screen.getByText('PLEDGES_BACK'))

    expect(screen.getByText('Campaigns')).toBeInTheDocument()
  })

  it('navigates to my projects and back', async () => {
    const user = userEvent.setup()
    render(<Home />)

    await user.click(screen.getByText('NAV_PROJECTS'))
    expect(screen.getByText('My Projects')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByText('Campaigns')).toBeInTheDocument()
  })

  it('navigates to settings and back', async () => {
    const user = userEvent.setup()
    render(<Home />)

    await user.click(screen.getByText('NAV_SETTINGS'))
    expect(screen.getByText('SETTINGS')).toBeInTheDocument()

    await user.click(screen.getByText('SETTINGS_BACK'))
    expect(screen.getByText('Campaigns')).toBeInTheDocument()
  })

  it.each([
    [{ kind: 'list' }, 'Campaigns'],
    [{ kind: 'create' }, 'CREATE_FORM'],
    [{ kind: 'detail', appId: 5n }, 'DETAIL_5'],
    [{ kind: 'profile' }, 'PROFILE'],
    [{ kind: 'pledges' }, 'MY_PLEDGES'],
    [{ kind: 'projects' }, 'My Projects'],
    [{ kind: 'settings' }, 'SETTINGS'],
  ])('restores %o from browser state', (state, text) => {
    render(<Home />)

    act(() => {
      globalThis.dispatchEvent(new PopStateEvent('popstate', { state }))
    })

    expect(screen.getByText(text)).toBeInTheDocument()
  })

  it.each([[null], ['list'], [{}], [{ kind: 'detail' }], [{ kind: 'detail', appId: 5 }], [{ kind: 'bogus' }]])(
    'falls back to the list for %o browser state',
    (state) => {
      render(<Home />)

      act(() => {
        globalThis.dispatchEvent(new PopStateEvent('popstate', { state }))
      })

      expect(screen.getByText('Campaigns')).toBeInTheDocument()
    },
  )
})

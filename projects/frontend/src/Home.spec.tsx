import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import Home from './Home'
import type * as CampaignsFeature from './features/campaigns'
import { mockWallet } from './test/wallet'

const useWalletMock = mockWallet()
const scrollToMock = vi.fn<(x: number, y: number) => void>()

vi.mock('@txnlab/use-wallet-react', () => ({
  useWallet: () => useWalletMock(),
}))

vi.mock('./features/layout', () => ({
  Nav: ({
    onNavigateHome,
    onNavigateProfile,
    onNavigatePledges,
    onNavigateSettings,
    searchQuery,
    onSearchChange,
    walletOpen,
  }: {
    onNavigateHome: () => void
    onNavigateProfile: () => void
    onNavigatePledges: () => void
    onNavigateSettings: () => void
    searchQuery: string
    onSearchChange: (query: string) => void
    walletOpen: boolean
    onWalletOpenChange: (open: boolean) => void
  }) => (
    <>
      <span>{`NAV_WALLET:${String(walletOpen)}`}</span>
      <input
        type="search"
        aria-label="NAV_SEARCH"
        value={searchQuery}
        onChange={(event) => {
          onSearchChange(event.currentTarget.value)
        }}
      />
      <button type="button" onClick={onNavigateHome}>
        NAV_HOME
      </button>
      <button type="button" onClick={onNavigateProfile}>
        NAV_PROFILE
      </button>
      <button type="button" onClick={onNavigatePledges}>
        NAV_PLEDGES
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

vi.mock('./features/campaigns', async (importOriginal) => {
  const actual = await importOriginal<typeof CampaignsFeature>()
  return {
    ...actual,
    CampaignList: ({
      onSelectCampaign,
      searchQuery = '',
      filters,
      onFiltersChange,
    }: {
      onSelectCampaign: (id: bigint) => void
      searchQuery?: string
      filters: CampaignsFeature.BrowseFilters
      onFiltersChange: (filters: CampaignsFeature.BrowseFilters) => void
    }) => (
      <>
        <span>{`LIST_SEARCH:${searchQuery}`}</span>
        <span>{`LIST_FILTERS:${filters.status}|${filters.category}|${filters.sort}`}</span>
        <button
          type="button"
          onClick={() => {
            onFiltersChange({ status: 'open', category: 'Games', sort: 'ending-soon' })
          }}
        >
          SET_FILTERS
        </button>
        <button
          type="button"
          onClick={() => {
            onFiltersChange({ status: 'all', category: '', sort: 'newest' })
          }}
        >
          CLEAR_FILTERS
        </button>
        <button
          type="button"
          onClick={() => {
            onSelectCampaign(42n)
          }}
        >
          OPEN_CAMPAIGN_42
        </button>
      </>
    ),
    CampaignDetail: ({ appId, onBack, onConnectWallet }: { appId: bigint; onBack: () => void; onConnectWallet: () => void }) => (
      <div>
        DETAIL_{appId.toString()}
        <button type="button" onClick={onConnectWallet}>
          CONNECT_DETAIL
        </button>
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
  }
})

function setUrl(url: string) {
  globalThis.history.replaceState(null, '', url)
}

describe('Home', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useWalletMock.mockReturnValue({})
    setUrl('/')
    document.title = 'kasakame'
    vi.stubGlobal('scrollTo', scrollToMock)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    setUrl('/')
  })

  it('renders the campaign list by default', () => {
    render(<Home />)
    expect(screen.getByRole('heading', { level: 1, name: 'Campaigns' })).toBeInTheDocument()
    expect(screen.getByText('FOOTER')).toBeInTheDocument()
    expect(document.title).toBe('kasakame')
  })

  it('opens the wallet selector from a campaign detail prompt', async () => {
    const user = userEvent.setup()
    render(<Home />)
    await user.click(screen.getByRole('button', { name: 'OPEN_CAMPAIGN_42' }))
    expect(screen.getByText('NAV_WALLET:false')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'CONNECT_DETAIL' }))
    expect(screen.getByText('NAV_WALLET:true')).toBeInTheDocument()
  })

  it('updates document.title for each view and resets on Browse', async () => {
    useWalletMock.mockReturnValue({ activeAddress: 'ADDRESS' })
    const user = userEvent.setup()
    render(<Home />)

    await user.click(screen.getByRole('button', { name: '+ New campaign' }))
    expect(document.title).toBe('Create a campaign · kasakame')
    await user.click(screen.getByText('CANCEL'))
    await waitFor(() => {
      expect(screen.getByText('Campaigns')).toBeInTheDocument()
    })
    expect(document.title).toBe('kasakame')

    await user.click(screen.getByRole('button', { name: 'OPEN_CAMPAIGN_42' }))
    expect(document.title).toBe('Campaign details · kasakame')
    await user.click(screen.getByRole('button', { name: 'BACK' }))
    expect(document.title).toBe('kasakame')

    await user.click(screen.getByText('NAV_PROFILE'))
    expect(document.title).toBe('Profile · kasakame')
    await user.click(screen.getByText('NAV_PLEDGES'))
    expect(document.title).toBe('My Pledges · kasakame')
    await user.click(screen.getByText('NAV_SETTINGS'))
    expect(document.title).toBe('Settings · kasakame')
    await user.click(screen.getByText('NAV_HOME'))
    expect(document.title).toBe('kasakame')
  })

  it('provides a skip link to main content as the first focusable element', async () => {
    const user = userEvent.setup()
    render(<Home />)
    const skipLink = screen.getByRole('link', { name: 'Skip to main content' })
    const main = screen.getByRole('main')

    expect(skipLink).toHaveAttribute('href', '#main-content')
    expect(skipLink).toHaveClass('sr-only', 'focus:not-sr-only')
    expect(main).toHaveAttribute('id', 'main-content')
    expect(main).toHaveAttribute('tabindex', '-1')
    await user.tab()
    expect(skipLink).toHaveFocus()
    await user.click(skipLink)
    expect(main).toHaveFocus()
  })

  it('shares the navbar search query with the browse list and clears it', async () => {
    const user = userEvent.setup()
    render(<Home />)
    const search = screen.getByRole('searchbox', { name: 'NAV_SEARCH' })

    await user.type(search, 'first')
    expect(screen.getByText('LIST_SEARCH:first')).toBeInTheDocument()

    await user.clear(search)
    expect(screen.getByText('LIST_SEARCH:')).toBeInTheDocument()
  })

  it('persists browse filters in the URL without scrolling and clears them', async () => {
    const user = userEvent.setup()
    render(<Home />)
    expect(screen.getByText('LIST_FILTERS:all||newest')).toBeInTheDocument()

    await user.click(screen.getByText('SET_FILTERS'))
    expect(screen.getByText('LIST_FILTERS:open|Games|ending-soon')).toBeInTheDocument()
    expect(globalThis.location.search).toBe('?status=active&category=Games&sort=ending-soon')
    expect(scrollToMock).not.toHaveBeenCalled()

    await user.click(screen.getByText('SET_FILTERS'))
    expect(globalThis.location.search).toBe('?status=active&category=Games&sort=ending-soon')

    globalThis.history.replaceState('kasakame', '', globalThis.location.href)
    await user.click(screen.getByText('CLEAR_FILTERS'))
    expect(screen.getByText('LIST_FILTERS:all||newest')).toBeInTheDocument()
    expect(globalThis.location.search).toBe('')
  })

  it('initializes browse filters from the URL and normalizes unknown values', () => {
    setUrl('/?status=funded&category=books&sort=most-funded')
    const { unmount } = render(<Home />)
    expect(screen.getByText('LIST_FILTERS:successful|Books|most-funded')).toBeInTheDocument()
    unmount()

    setUrl('/?status=bogus&category=Unknown&sort=bogus')
    render(<Home />)
    expect(screen.getByText('LIST_FILTERS:all||newest')).toBeInTheDocument()
  })

  it('restores browse filters from the URL on popstate', () => {
    render(<Home />)

    act(() => {
      globalThis.history.replaceState(null, '', '/?status=active&category=Games&sort=ending-soon')
      globalThis.dispatchEvent(new PopStateEvent('popstate'))
    })

    expect(screen.getByText('LIST_FILTERS:open|Games|ending-soon')).toBeInTheDocument()
    expect(scrollToMock).toHaveBeenCalledWith(0, 0)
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
    expect(globalThis.location.search).toBe('?view=create')
    expect(scrollToMock).toHaveBeenCalledWith(0, 0)
  })

  it('opens the created campaign and replaces the create entry', async () => {
    useWalletMock.mockReturnValue({ activeAddress: 'ADDRESS' })
    const user = userEvent.setup()
    render(<Home />)

    await user.click(screen.getByRole('button', { name: '+ New campaign' }))
    await user.click(screen.getByText('CREATED_99'))

    expect(screen.getByText('DETAIL_99')).toBeInTheDocument()
    expect(globalThis.location.search).toBe('?campaign=99')
  })

  it('returns to the list after creating a campaign', async () => {
    useWalletMock.mockReturnValue({ activeAddress: 'ADDRESS' })
    const user = userEvent.setup()
    render(<Home />)

    await user.click(screen.getByRole('button', { name: '+ New campaign' }))
    await user.click(screen.getByText('CREATED_99'))
    await user.click(screen.getByText('BACK'))

    await waitFor(() => {
      expect(screen.getByText('Campaigns')).toBeInTheDocument()
    })
    expect(globalThis.location.search).toBe('')
  })

  it('cancels creation in-app after navigating from the list', async () => {
    useWalletMock.mockReturnValue({ activeAddress: 'ADDRESS' })
    const user = userEvent.setup()
    render(<Home />)

    await user.click(screen.getByRole('button', { name: '+ New campaign' }))
    await user.click(screen.getByText('CANCEL'))

    await waitFor(() => {
      expect(screen.getByText('Campaigns')).toBeInTheDocument()
    })
    expect(globalThis.location.search).toBe('')
  })

  it('cancels creation in-app when the create view was deep-linked', async () => {
    useWalletMock.mockReturnValue({ activeAddress: 'ADDRESS' })
    setUrl('/?view=create')
    const user = userEvent.setup()
    render(<Home />)

    expect(screen.getByText('CREATE_FORM')).toBeInTheDocument()
    await user.click(screen.getByText('CANCEL'))

    expect(screen.getByText('Campaigns')).toBeInTheDocument()
    expect(globalThis.location.search).toBe('')
  })

  it('returns to the list when backing out of a deep-linked created campaign', async () => {
    useWalletMock.mockReturnValue({ activeAddress: 'ADDRESS' })
    setUrl('/?view=create')
    const user = userEvent.setup()
    render(<Home />)

    await user.click(screen.getByText('CREATED_99'))
    expect(screen.getByText('DETAIL_99')).toBeInTheDocument()
    await user.click(screen.getByText('BACK'))

    expect(screen.getByText('Campaigns')).toBeInTheDocument()
    expect(globalThis.location.search).toBe('')
  })

  it('opens the detail view when a campaign is selected', async () => {
    const user = userEvent.setup()
    render(<Home />)

    await user.click(screen.getByText('OPEN_CAMPAIGN_42'))

    expect(screen.getByText('DETAIL_42')).toBeInTheDocument()
    expect(globalThis.location.search).toBe('?campaign=42')
  })

  it('returns to the list from the detail back button', async () => {
    const user = userEvent.setup()
    render(<Home />)

    await user.click(screen.getByText('OPEN_CAMPAIGN_42'))
    expect(screen.getByText('DETAIL_42')).toBeInTheDocument()

    await user.click(screen.getByText('BACK'))
    await waitFor(() => {
      expect(screen.getByText('Campaigns')).toBeInTheDocument()
    })
    expect(globalThis.location.search).toBe('')
  })

  it('falls back to the list when backing out of a deep-linked campaign', async () => {
    setUrl('/?campaign=42')
    const user = userEvent.setup()
    render(<Home />)

    expect(screen.getByText('DETAIL_42')).toBeInTheDocument()
    await user.click(screen.getByText('BACK'))

    expect(screen.getByText('Campaigns')).toBeInTheDocument()
    expect(globalThis.location.search).toBe('')
  })

  it('navigates home from the brand button', async () => {
    const user = userEvent.setup()
    render(<Home />)

    await user.click(screen.getByText('OPEN_CAMPAIGN_42'))
    await user.click(screen.getByText('NAV_HOME'))

    expect(screen.getByText('Campaigns')).toBeInTheDocument()
    expect(globalThis.location.search).toBe('')
  })

  it('navigates to the profile and back', async () => {
    const user = userEvent.setup()
    render(<Home />)

    await user.click(screen.getByText('NAV_PROFILE'))
    expect(screen.getByText('PROFILE')).toBeInTheDocument()
    expect(globalThis.location.search).toBe('?view=profile')

    await user.click(screen.getByText('PROFILE_BACK'))
    await waitFor(() => {
      expect(screen.getByText('Campaigns')).toBeInTheDocument()
    })
  })

  it('opens a campaign from my pledges', async () => {
    const user = userEvent.setup()
    render(<Home />)

    await user.click(screen.getByText('NAV_PLEDGES'))
    expect(globalThis.location.search).toBe('?view=pledges')
    await user.click(screen.getByText('PLEDGE_7'))

    expect(screen.getByText('DETAIL_7')).toBeInTheDocument()
    expect(globalThis.location.search).toBe('?campaign=7')
  })

  it('returns to the list from my pledges', async () => {
    const user = userEvent.setup()
    render(<Home />)

    await user.click(screen.getByText('NAV_PLEDGES'))
    await user.click(screen.getByText('PLEDGES_BACK'))

    await waitFor(() => {
      expect(screen.getByText('Campaigns')).toBeInTheDocument()
    })
  })

  it('navigates to settings and back', async () => {
    const user = userEvent.setup()
    render(<Home />)

    await user.click(screen.getByText('NAV_SETTINGS'))
    expect(screen.getByText('SETTINGS')).toBeInTheDocument()
    expect(globalThis.location.search).toBe('?view=settings')

    await user.click(screen.getByText('SETTINGS_BACK'))
    await waitFor(() => {
      expect(screen.getByText('Campaigns')).toBeInTheDocument()
    })
  })

  it('does not push duplicate history entries for the current view', async () => {
    const user = userEvent.setup()
    render(<Home />)

    await user.click(screen.getByText('NAV_HOME'))
    expect(scrollToMock).not.toHaveBeenCalled()

    await user.click(screen.getByText('NAV_PROFILE'))
    expect(scrollToMock).toHaveBeenCalledTimes(1)

    await user.click(screen.getByText('NAV_PROFILE'))
    expect(scrollToMock).toHaveBeenCalledTimes(1)
    expect(globalThis.location.search).toBe('?view=profile')
  })

  it('does not push a canonical URL over the same view with extra parameters', async () => {
    setUrl('/?view=profile&utm_source=x')
    const user = userEvent.setup()
    render(<Home />)

    expect(screen.getByText('PROFILE')).toBeInTheDocument()
    await user.click(screen.getByText('NAV_PROFILE'))

    expect(scrollToMock).not.toHaveBeenCalled()
    expect(globalThis.location.search).toBe('?view=profile&utm_source=x')
  })

  it('ignores repeated back requests while a history back is pending', async () => {
    const user = userEvent.setup()
    const backSpy = vi.spyOn(globalThis.history, 'back')
    render(<Home />)

    await user.click(screen.getByText('NAV_PROFILE'))
    fireEvent.click(screen.getByText('PROFILE_BACK'))
    fireEvent.click(screen.getByText('PROFILE_BACK'))

    expect(backSpy).toHaveBeenCalledOnce()
    await waitFor(() => {
      expect(screen.getByText('Campaigns')).toBeInTheDocument()
    })
  })

  it('scrolls to the top on popstate view transitions', () => {
    render(<Home />)

    act(() => {
      globalThis.history.replaceState(null, '', '/?view=profile')
      globalThis.dispatchEvent(new PopStateEvent('popstate'))
    })

    expect(screen.getByText('PROFILE')).toBeInTheDocument()
    expect(scrollToMock).toHaveBeenCalledWith(0, 0)
  })

  it.each([
    ['/?campaign=42', 'DETAIL_42'],
    ['/?view=create', 'CREATE_FORM'],
    ['/?view=profile', 'PROFILE'],
    ['/?view=pledges', 'MY_PLEDGES'],
    ['/?view=settings', 'SETTINGS'],
  ])('initializes %s on mount', (url, text) => {
    setUrl(url)
    render(<Home />)

    expect(screen.getByText(text)).toBeInTheDocument()
  })

  it.each([
    '/?campaign=abc',
    '/?campaign=0',
    '/?campaign=-5',
    '/?campaign=',
    '/?campaign=abc&view=create',
    '/?view=bogus',
    '/?view=list',
    '/',
  ])('falls back to the list for %s', (url) => {
    setUrl(url)
    render(<Home />)

    expect(screen.getByText('Campaigns')).toBeInTheDocument()
    expect(screen.queryByText('CREATE_FORM')).not.toBeInTheDocument()
  })

  it.each([
    ['/?campaign=5', 'DETAIL_5'],
    ['/?view=create', 'CREATE_FORM'],
    ['/?view=profile', 'PROFILE'],
    ['/?view=pledges', 'MY_PLEDGES'],
    ['/?view=settings', 'SETTINGS'],
    ['/', 'Campaigns'],
  ])('restores %s from the URL on popstate', (url, text) => {
    render(<Home />)

    act(() => {
      globalThis.history.replaceState(null, '', url)
      globalThis.dispatchEvent(new PopStateEvent('popstate'))
    })

    expect(screen.getByText(text)).toBeInTheDocument()
  })
})

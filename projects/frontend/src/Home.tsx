import { useWallet } from '@txnlab/use-wallet-react'
import { Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { Profile, Settings } from './features/account'
import type { BrowseFilters } from './features/campaigns'
import {
  CampaignDetail,
  CampaignList,
  CreateCampaignForm,
  DEFAULT_BROWSE_FILTERS,
  MyPledges,
  parseBrowseFilters,
  serializeBrowseFilters,
} from './features/campaigns'
import { Footer, Nav } from './features/layout'
import { documentTitle } from './lib/documentTitle'

type View =
  | { kind: 'list'; filters: BrowseFilters }
  | { kind: 'detail'; appId: bigint }
  | { kind: 'create' }
  | { kind: 'profile' }
  | { kind: 'pledges' }
  | { kind: 'settings' }

const IN_APP_HISTORY_STATE = 'kasakame'
const CAMPAIGN_PARAM = 'campaign'
const VIEW_PARAM = 'view'
const VIEW_TITLES = {
  create: 'Create a campaign',
  profile: 'Profile',
  pledges: 'My Pledges',
  settings: 'Settings',
} as const

function listView(params: URLSearchParams): View {
  return { kind: 'list', filters: parseBrowseFilters(params) }
}

function viewFromLocation(): View {
  const params = new URLSearchParams(globalThis.location.search)
  const campaign = params.get(CAMPAIGN_PARAM)
  if (campaign !== null) {
    return /^[1-9]\d*$/u.test(campaign) ? { kind: 'detail', appId: BigInt(campaign) } : listView(params)
  }
  const view = params.get(VIEW_PARAM)
  switch (view) {
    case 'create':
    case 'profile':
    case 'pledges':
    case 'settings':
      return { kind: view }
    default:
      return listView(params)
  }
}

function urlForView(view: View): string {
  const params = view.kind === 'list' ? serializeBrowseFilters(view.filters) : new URLSearchParams()
  if (view.kind === 'detail') params.set(CAMPAIGN_PARAM, view.appId.toString())
  else if (view.kind !== 'list') params.set(VIEW_PARAM, view.kind)
  const query = params.toString()
  return query === '' ? globalThis.location.pathname : `${globalThis.location.pathname}?${query}`
}

const Home = () => {
  const [view, setView] = useState<View>(() => viewFromLocation())
  const [searchQuery, setSearchQuery] = useState('')
  const [walletOpen, setWalletOpen] = useState(false)
  const backPending = useRef(false)
  const mainRef = useRef<HTMLElement>(null)
  const { activeAddress } = useWallet()

  const navigate = useCallback((next: View, options?: { replace?: boolean; scroll?: boolean }) => {
    const url = urlForView(next)
    if (urlForView(viewFromLocation()) === url) return
    if (options?.replace) {
      globalThis.history.replaceState(globalThis.history.state === IN_APP_HISTORY_STATE ? IN_APP_HISTORY_STATE : null, '', url)
    } else {
      // Mark pushed entries so Back only calls history.back while it stays in-app.
      globalThis.history.pushState(IN_APP_HISTORY_STATE, '', url)
    }
    setView(next)
    if (options?.scroll !== false) globalThis.scrollTo(0, 0)
  }, [])

  const goBack = useCallback(() => {
    if (globalThis.history.state === IN_APP_HISTORY_STATE) {
      if (backPending.current) return
      backPending.current = true
      globalThis.history.back()
      return
    }
    navigate({ kind: 'list', filters: DEFAULT_BROWSE_FILTERS }, { replace: true })
  }, [navigate])

  const navigateHome = useCallback(() => {
    navigate({ kind: 'list', filters: DEFAULT_BROWSE_FILTERS })
  }, [navigate])
  const navigateProfile = useCallback(() => {
    navigate({ kind: 'profile' })
  }, [navigate])
  const navigatePledges = useCallback(() => {
    navigate({ kind: 'pledges' })
  }, [navigate])
  const navigateSettings = useCallback(() => {
    navigate({ kind: 'settings' })
  }, [navigate])
  const openCampaign = useCallback(
    (appId: bigint) => {
      navigate({ kind: 'detail', appId })
    },
    [navigate],
  )
  const changeBrowseFilters = useCallback(
    (filters: BrowseFilters) => {
      navigate({ kind: 'list', filters }, { replace: true, scroll: false })
    },
    [navigate],
  )

  useEffect(() => {
    const handlePopState = () => {
      backPending.current = false
      setView(viewFromLocation())
      globalThis.scrollTo(0, 0)
    }

    globalThis.addEventListener('popstate', handlePopState)
    return () => {
      globalThis.removeEventListener('popstate', handlePopState)
    }
  }, [])

  useEffect(() => {
    if (view.kind === 'list') document.title = documentTitle()
    else if (view.kind === 'detail') document.title = documentTitle('Campaign details')
    else document.title = documentTitle(VIEW_TITLES[view.kind])
  }, [view])

  return (
    <div className="flex min-h-screen flex-col">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-teal focus:px-4 focus:py-2 focus:text-sm focus:text-white"
        onClick={(event) => {
          event.preventDefault()
          /* v8 ignore next -- main is always mounted beside the skip link. */
          mainRef.current?.focus()
        }}
      >
        Skip to main content
      </a>
      <Nav
        onNavigateHome={navigateHome}
        onNavigateProfile={navigateProfile}
        onNavigatePledges={navigatePledges}
        onNavigateSettings={navigateSettings}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        walletOpen={walletOpen}
        onWalletOpenChange={setWalletOpen}
      />

      <main ref={mainRef} id="main-content" tabIndex={-1} className="mx-auto w-full max-w-4xl flex-1 p-6">
        <Suspense
          fallback={
            <p role="status" className="text-muted">
              Loading…
            </p>
          }
        >
          {view.kind === 'list' && (
            <>
              <div className="mb-6 flex items-center justify-between">
                <h1 className="m-0 text-page-title">Campaigns</h1>
                <button
                  type="button"
                  className="cursor-pointer rounded-md border border-teal bg-teal px-4 py-2 text-sm text-white hover:border-teal-dark hover:bg-teal-dark disabled:cursor-not-allowed disabled:opacity-50"
                  disabled={!activeAddress}
                  title={activeAddress ? undefined : 'Connect your wallet to create a campaign'}
                  onClick={() => {
                    navigate({ kind: 'create' })
                  }}
                >
                  + New campaign
                </button>
              </div>
              {!activeAddress && <p className="mb-6 text-sm text-muted">Connect your wallet to create a campaign.</p>}
              <CampaignList
                onSelectCampaign={openCampaign}
                searchQuery={searchQuery}
                filters={view.filters}
                onFiltersChange={changeBrowseFilters}
              />
            </>
          )}

          {view.kind === 'detail' && (
            <CampaignDetail
              appId={view.appId}
              onBack={goBack}
              onConnectWallet={() => {
                setWalletOpen(true)
              }}
            />
          )}

          {view.kind === 'create' && (
            <CreateCampaignForm
              onCreated={(appId) => {
                navigate({ kind: 'detail', appId }, { replace: true })
              }}
              onCancel={goBack}
            />
          )}

          {view.kind === 'profile' && <Profile onBack={goBack} />}

          {view.kind === 'pledges' && <MyPledges onSelectCampaign={openCampaign} onBack={goBack} />}

          {view.kind === 'settings' && <Settings onBack={goBack} />}
        </Suspense>
      </main>

      <Footer />
    </div>
  )
}

export default Home

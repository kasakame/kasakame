import { SdkError } from '@kasakame/sdk'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchChainTimestamp } from '../../../lib/algorand'
import type * as Backend from '../../../lib/backend'
import { fetchCatalogCampaigns, fetchModeration } from '../../../lib/backend'
import type { CampaignHeader, CampaignListResult, CampaignViewModel } from '../../../lib/campaign'
import {
  clearCachedCampaigns,
  fetchCampaignHeader,
  fetchCampaignIds,
  fetchMyPledgeTotal,
  listCampaigns,
  setCachedCampaigns,
} from '../../../lib/campaign'
import type { logDebug } from '../../../lib/log'
import { logReadError } from '../../../lib/log'
import { jsonResponse, mockFetch } from '../../../test/fetch'
import { required } from '../../../test/required'
import { mockWallet } from '../../../test/wallet'
import { clearCampaignMetadataCache } from '../shared/useCampaignMetadata'
import type { BrowseFilters } from './browseFilters'
import { DEFAULT_BROWSE_FILTERS } from './browseFilters'
import CampaignList from './CampaignList'

// Capture the resolver so the promise settles on demand, letting a test unmount before the async result arrives (covers the `cancelled` guard).
let resolveList: ((value: CampaignListResult) => void) | undefined
let rejectList: ((reason: unknown) => void) | undefined

vi.mock('@txnlab/use-wallet-react', () => ({
  useWallet: () => useWalletMock(),
}))

vi.mock('../../../lib/backend', async (importOriginal) => {
  const actual = await importOriginal<typeof Backend>()
  return {
    ...actual,
    fetchModeration: vi.fn<typeof fetchModeration>(),
    fetchCatalogCampaigns: vi.fn<typeof fetchCatalogCampaigns>(),
  }
})

vi.mock('../../../lib/algorand', () => ({
  fetchChainTimestamp: vi.fn<typeof fetchChainTimestamp>(),
}))

vi.mock('../../../lib/log', () => ({
  logDebug: vi.fn<typeof logDebug>(),
  logReadError: vi.fn<typeof logReadError>(),
}))

vi.mock('../../../lib/campaign', async () => {
  const actual = await vi.importActual('../../../lib/campaign')
  return {
    ...actual,
    listCampaigns: vi.fn<typeof listCampaigns>(),
    fetchMyPledgeTotal: vi.fn<typeof fetchMyPledgeTotal>(),
    fetchCampaignIds: vi.fn<typeof fetchCampaignIds>(),
    fetchCampaignHeader: vi.fn<typeof fetchCampaignHeader>(),
  }
})

const listCampaignsMock = vi.mocked(listCampaigns)
const fetchMyPledgeMock = vi.mocked(fetchMyPledgeTotal)
const enumerateCampaignsMock = vi.mocked(fetchCampaignIds)
const fetchCampaignHeaderMock = vi.mocked(fetchCampaignHeader)
const fetchModerationMock = vi.mocked(fetchModeration)
const fetchCatalogCampaignsMock = vi.mocked(fetchCatalogCampaigns)
const fetchChainTimestampMock = vi.mocked(fetchChainTimestamp)
const logReadErrorMock = vi.mocked(logReadError)
const useWalletMock = mockWallet()
beforeEach(() => {
  clearCachedCampaigns()
  clearCampaignMetadataCache()
  logReadErrorMock.mockClear()
  fetchCatalogCampaignsMock.mockClear()
  fetchCatalogCampaignsMock.mockResolvedValue(undefined)
  fetchChainTimestampMock.mockResolvedValue(1_000_000_000n)
  useWalletMock.mockReturnValue({ activeAddress: null })
  fetchModerationMock.mockResolvedValue(moderation())
  enumerateCampaignsMock.mockResolvedValue(new Set<bigint>())
  fetchCampaignHeaderMock.mockRejectedValue(new SdkError('lookup', 'not indexed', { code: 'campaign-not-indexed' }))
})
afterEach(() => {
  clearCampaignMetadataCache()
  vi.unstubAllGlobals()
})

function moderation(blockedCreators: readonly string[] = [], hiddenCampaignIds: readonly bigint[] = []): Backend.ModerationLists {
  return { blockedCreators: new Set(blockedCreators), hiddenCampaignIds: new Set(hiddenCampaignIds) }
}

function deletedHeader(id: bigint): CampaignHeader {
  return {
    id,
    creator: `CREATOR${id.toString()}`,
    title: `Deleted campaign ${id.toString()}`,
    metadataUri: '',
    goalMicroAlgos: 10_000_000n,
    deadlineSeconds: 900_000_000n,
    raisedMicroAlgos: 4_000_000n,
    status: 'failed',
    deleted: true,
  }
}

function cidFor(label: string): string {
  return `Qm${label}${'x'.repeat(46 - 'Qm'.length - label.length)}`
}

function uriFor(label: string): string {
  return `ipfs://${cidFor(label)}`
}

function metadataResponse(value: unknown) {
  return {
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': 'application/json' }),
    ...jsonResponse(value),
  }
}

function notFoundResponse() {
  return { ok: false, status: 404, headers: new Headers(), body: null, json: () => Promise.resolve(null) }
}

function requestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

function stubMetadataFetch(entries: Readonly<Record<string, unknown>>): void {
  const fetchMock = mockFetch().mockImplementation((input) => {
    const url = requestUrl(input)
    const label = Object.keys(entries).find((candidate) => url.includes(cidFor(candidate)))
    if (label === undefined || entries[label] === null) return Promise.resolve(notFoundResponse())
    return Promise.resolve(metadataResponse(entries[label]))
  })
  vi.stubGlobal('fetch', fetchMock)
}

const nowSeconds = BigInt(Math.floor(Date.now() / 1000))

interface CampaignListHarnessProps {
  onSelectCampaign: (id: bigint) => void
  searchQuery?: string
  initialFilters?: BrowseFilters
  onFiltersChange?: (filters: BrowseFilters) => void
}

function CampaignListHarness({
  onSelectCampaign,
  searchQuery,
  initialFilters = DEFAULT_BROWSE_FILTERS,
  onFiltersChange,
}: CampaignListHarnessProps) {
  const [filters, setFilters] = useState<BrowseFilters>(initialFilters)
  return (
    <CampaignList
      onSelectCampaign={onSelectCampaign}
      searchQuery={searchQuery}
      filters={filters}
      onFiltersChange={(next) => {
        setFilters(next)
        onFiltersChange?.(next)
      }}
    />
  )
}
const campaigns: CampaignViewModel[] = [
  {
    id: 1n,
    creator: 'CREATOR1',
    title: 'First campaign',
    metadataUri: '',
    goalMicroAlgos: 10_000_000n,
    raisedMicroAlgos: 5_000_000n,
    deadlineSeconds: nowSeconds + 86_400n,
    status: 'open',
    claimed: false,
  },
  {
    id: 2n,
    creator: 'CREATOR2',
    title: 'Second campaign',
    metadataUri: 'ipfs://QmSecond',
    goalMicroAlgos: 20_000_000n,
    raisedMicroAlgos: 20_000_000n,
    deadlineSeconds: nowSeconds - 1n,
    status: 'successful',
    claimed: false,
  },
]

describe('CampaignList', () => {
  it('renders campaign cards when campaigns are loaded', async () => {
    listCampaignsMock.mockResolvedValue({ campaigns, nowSeconds: 1_000_000_000n, failures: [] })
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    expect(await screen.findByText('#1')).toBeInTheDocument()
    expect(screen.getByText('#2')).toBeInTheDocument()
  })

  it('renders an empty state when there are no campaigns', async () => {
    listCampaignsMock.mockResolvedValue({ campaigns: [], nowSeconds: 1_000_000_000n, failures: [] })
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    expect(await screen.findByText(/No campaigns yet/u)).toBeInTheDocument()
  })

  it('filters loaded campaigns by title and restores them when cleared without refetching', async () => {
    listCampaignsMock.mockResolvedValue({ campaigns, nowSeconds: 1_000_000_000n, failures: [] })
    const { rerender } = render(<CampaignListHarness onSelectCampaign={() => {}} />)
    expect(await screen.findByText('First campaign')).toBeInTheDocument()
    const catalogCalls = fetchCatalogCampaignsMock.mock.calls.length
    const listCalls = listCampaignsMock.mock.calls.length

    rerender(<CampaignListHarness onSelectCampaign={() => {}} searchQuery="  SECOND " />)
    expect(screen.queryByText('First campaign')).not.toBeInTheDocument()
    expect(screen.getByText('Second campaign')).toBeInTheDocument()
    expect(fetchCatalogCampaignsMock).toHaveBeenCalledTimes(catalogCalls)
    expect(listCampaignsMock).toHaveBeenCalledTimes(listCalls)

    rerender(<CampaignListHarness onSelectCampaign={() => {}} searchQuery="" />)
    expect(screen.getByText('First campaign')).toBeInTheDocument()
    expect(screen.getByText('Second campaign')).toBeInTheDocument()
  })

  it('shows a clear search empty state when no loaded title matches', async () => {
    listCampaignsMock.mockResolvedValue({ campaigns, nowSeconds: 1_000_000_000n, failures: [] })
    const { rerender } = render(<CampaignListHarness onSelectCampaign={() => {}} />)
    expect(await screen.findByText('First campaign')).toBeInTheDocument()

    rerender(<CampaignListHarness onSelectCampaign={() => {}} searchQuery="missing" />)

    expect(screen.getByRole('status')).toHaveTextContent('No campaigns match “missing”. Try another title or clear the search.')
  })

  it('filters the deleted section by title while keeping refund access', async () => {
    listCampaignsMock.mockResolvedValue({ campaigns, nowSeconds: 1_000_000_000n, failures: [] })
    enumerateCampaignsMock.mockResolvedValue(new Set([9n]))
    fetchCampaignHeaderMock.mockResolvedValue(deletedHeader(9n))
    render(<CampaignListHarness onSelectCampaign={() => {}} searchQuery="deleted campaign 9" />)

    expect(await screen.findByText('Deleted campaign 9')).toBeInTheDocument()
    expect(screen.getByText('Deleted campaigns')).toBeInTheDocument()
    expect(screen.queryByText('First campaign')).not.toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('No active campaigns match “deleted campaign 9”.')
  })

  it('loads the page from the backend catalog with cached metadata', async () => {
    fetchCatalogCampaignsMock.mockResolvedValue({
      campaigns: [
        {
          campaign: { ...required(campaigns[0], 'first campaign'), id: 10n, title: 'Catalog campaign', metadataUri: 'ipfs://QmMetadata' },
          metadata: { description: 'Catalog story', image: 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi' },
        },
      ],
      nextOffset: undefined,
      stale: false,
    })
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    expect(await screen.findByText('#10')).toBeInTheDocument()
    expect(screen.getByAltText('Catalog campaign')).toHaveAttribute(
      'src',
      'https://green-cooperative-koi-991.mypinata.cloud/ipfs/bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi',
    )
    expect(fetchCatalogCampaignsMock).toHaveBeenCalledWith({ offset: 0, limit: 24 })
    expect(listCampaignsMock).not.toHaveBeenCalled()
    expect(fetchChainTimestampMock).toHaveBeenCalled()
  })

  it('refills catalog pages when deleted rows leave the page short', async () => {
    const base = required(campaigns[0], 'first campaign')
    const live = (id: number) => ({ campaign: { ...base, id: BigInt(id), title: `Catalog ${id.toString()}` }, metadata: null })
    fetchCatalogCampaignsMock
      .mockResolvedValueOnce({
        campaigns: [
          ...Array.from({ length: 23 }, (_, index) => live(index + 1)),
          { campaign: { ...base, id: 99n, title: 'Catalog deleted', deleted: true, status: 'failed' }, metadata: null },
        ],
        nextOffset: 24,
        stale: false,
      })
      .mockResolvedValueOnce({ campaigns: [live(24)], nextOffset: 25, stale: false })
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    expect(await screen.findByText('#24')).toBeInTheDocument()
    expect(fetchCatalogCampaignsMock).toHaveBeenNthCalledWith(1, { offset: 0, limit: 24 })
    expect(fetchCatalogCampaignsMock).toHaveBeenNthCalledWith(2, { offset: 24, limit: 1 })
    expect(screen.getByRole('button', { name: 'Next' })).toBeEnabled()
  })

  it('bounds catalog refills when deleted rows keep pages short', async () => {
    const base = required(campaigns[0], 'first campaign')
    fetchCatalogCampaignsMock.mockImplementation((options) =>
      Promise.resolve({
        campaigns: [
          { campaign: { ...base, id: BigInt(options.offset + 10), title: `Catalog ${options.offset.toString()}` }, metadata: null },
          { campaign: { ...base, id: 99n, title: 'Catalog deleted', deleted: true, status: 'failed' }, metadata: null },
        ],
        nextOffset: options.offset + options.limit,
        stale: false,
      }),
    )
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    expect(await screen.findByText('#10')).toBeInTheDocument()
    await waitFor(() => {
      expect(fetchCatalogCampaignsMock).toHaveBeenCalledTimes(4)
    })
    expect(listCampaignsMock).not.toHaveBeenCalled()
  })

  it('falls back to the on-chain page when the catalog is unavailable', async () => {
    fetchCatalogCampaignsMock.mockResolvedValue(undefined)
    listCampaignsMock.mockResolvedValue({ campaigns, failures: [], nowSeconds: 1_000_000_000n })
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    expect(await screen.findByText('#1')).toBeInTheDocument()
    expect(fetchCatalogCampaignsMock).toHaveBeenCalledWith({ offset: 0, limit: 24 })
    expect(listCampaignsMock).toHaveBeenCalledWith(undefined, { offset: 0, limit: 24 })
  })

  it('falls back to on-chain discovery when the catalog is stale', async () => {
    fetchCatalogCampaignsMock.mockResolvedValue({
      campaigns: [
        {
          campaign: { ...required(campaigns[0], 'first campaign'), id: 10n, title: 'Stale catalog campaign' },
          metadata: null,
        },
      ],
      nextOffset: undefined,
      stale: true,
    })
    listCampaignsMock.mockResolvedValue({ campaigns, failures: [], nowSeconds: 1_000_000_000n })
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    expect(await screen.findByText('#1')).toBeInTheDocument()
    expect(screen.queryByText('#10')).not.toBeInTheDocument()
    expect(fetchCatalogCampaignsMock).toHaveBeenCalledWith({ offset: 0, limit: 24 })
    expect(listCampaignsMock).toHaveBeenCalledWith(undefined, { offset: 0, limit: 24 })
  })

  it('discards a stale later catalog page and falls back to on-chain discovery', async () => {
    const base = required(campaigns[0], 'first campaign')
    fetchCatalogCampaignsMock
      .mockResolvedValueOnce({
        campaigns: [
          {
            campaign: { ...base, id: 99n, title: 'Catalog deleted', deleted: true, status: 'failed' },
            metadata: null,
          },
        ],
        nextOffset: 24,
        stale: false,
      })
      .mockResolvedValueOnce({ campaigns: [], nextOffset: undefined, stale: true })
    listCampaignsMock.mockResolvedValue({ campaigns, failures: [], nowSeconds: 1_000_000_000n })
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    expect(await screen.findByText('#1')).toBeInTheDocument()
    expect(fetchCatalogCampaignsMock).toHaveBeenNthCalledWith(1, { offset: 0, limit: 24 })
    expect(fetchCatalogCampaignsMock).toHaveBeenNthCalledWith(2, { offset: 24, limit: 24 })
    expect(listCampaignsMock).toHaveBeenCalledWith(undefined, { offset: 0, limit: 24 })
  })

  it('maps status filters to the catalog query', async () => {
    fetchCatalogCampaignsMock.mockResolvedValue({ campaigns: [], nextOffset: undefined, stale: false })
    const user = userEvent.setup()
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    await waitFor(() => {
      expect(fetchCatalogCampaignsMock).toHaveBeenLastCalledWith({ offset: 0, limit: 24 })
    })
    await user.click(screen.getByRole('button', { name: 'Active' }))
    await waitFor(() => {
      expect(fetchCatalogCampaignsMock).toHaveBeenLastCalledWith({ offset: 0, limit: 24, status: 'live' })
    })
    await user.click(screen.getByRole('button', { name: 'Funded' }))
    await waitFor(() => {
      expect(fetchCatalogCampaignsMock).toHaveBeenLastCalledWith({ offset: 0, limit: 24, status: 'funded' })
    })
    await user.click(screen.getByRole('button', { name: 'Failed' }))
    await waitFor(() => {
      expect(fetchCatalogCampaignsMock).toHaveBeenLastCalledWith({ offset: 0, limit: 24, status: 'failed' })
    })
    expect(listCampaignsMock).not.toHaveBeenCalled()
  })

  it('maps category and sort selections to the catalog query', async () => {
    fetchCatalogCampaignsMock.mockResolvedValue({ campaigns: [], nextOffset: undefined, stale: false })
    const onFiltersChange = vi.fn<(filters: BrowseFilters) => void>()
    const user = userEvent.setup()
    render(<CampaignListHarness onSelectCampaign={() => {}} onFiltersChange={onFiltersChange} />)

    await waitFor(() => {
      expect(fetchCatalogCampaignsMock).toHaveBeenLastCalledWith({ offset: 0, limit: 24 })
    })
    await user.selectOptions(screen.getByRole('combobox', { name: 'Category' }), 'Games')
    await waitFor(() => {
      expect(fetchCatalogCampaignsMock).toHaveBeenLastCalledWith({ offset: 0, limit: 24, category: 'Games' })
    })
    await user.selectOptions(screen.getByRole('combobox', { name: 'Sort' }), 'ending-soon')
    await waitFor(() => {
      expect(fetchCatalogCampaignsMock).toHaveBeenLastCalledWith({
        offset: 0,
        limit: 24,
        category: 'Games',
        sort: 'ending-soon',
      })
    })
    expect(onFiltersChange).toHaveBeenNthCalledWith(1, { status: 'all', category: 'Games', sort: 'newest' })
    expect(onFiltersChange).toHaveBeenLastCalledWith({ status: 'all', category: 'Games', sort: 'ending-soon' })
    expect(listCampaignsMock).not.toHaveBeenCalled()

    await user.selectOptions(screen.getByRole('combobox', { name: 'Sort' }), 'newest')
    await waitFor(() => {
      expect(fetchCatalogCampaignsMock).toHaveBeenLastCalledWith({ offset: 0, limit: 24, category: 'Games' })
    })
  })

  it('sorts and filters the on-chain fallback by category', async () => {
    fetchCatalogCampaignsMock.mockResolvedValue(undefined)
    const base = required(campaigns[0], 'first campaign')
    const alpha: CampaignViewModel = {
      ...base,
      id: 1n,
      title: 'Alpha',
      metadataUri: uriFor('Alpha'),
      raisedMicroAlgos: 5_000_000n,
      deadlineSeconds: 100n,
      status: 'open',
    }
    const beta: CampaignViewModel = {
      ...base,
      id: 2n,
      title: 'Beta',
      metadataUri: uriFor('Beta'),
      raisedMicroAlgos: 20_000_000n,
      deadlineSeconds: 100n,
      status: 'successful',
    }
    const gamma: CampaignViewModel = {
      ...base,
      id: 3n,
      title: 'Gamma',
      metadataUri: uriFor('Gamma'),
      raisedMicroAlgos: 20_000_000n,
      deadlineSeconds: 100n,
      status: 'open',
    }
    const delta: CampaignViewModel = {
      ...base,
      id: 4n,
      title: 'Delta',
      metadataUri: uriFor('Delta'),
      raisedMicroAlgos: 1_000_000n,
      deadlineSeconds: 50n,
      status: 'open',
    }
    listCampaignsMock.mockResolvedValue({
      campaigns: [alpha, beta, gamma, delta],
      failures: [],
      nowSeconds: 1_000_000_000n,
    })
    stubMetadataFetch({
      Alpha: { category: 'games' },
      Beta: { category: 'Books' },
      Gamma: { description: 'No category' },
      Delta: null,
    })
    const user = userEvent.setup()
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    expect(await screen.findByText('Delta')).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)).toStrictEqual([
      'Delta',
      'Gamma',
      'Beta',
      'Alpha',
    ])

    await user.selectOptions(screen.getByRole('combobox', { name: 'Sort' }), 'ending-soon')
    expect(screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)).toStrictEqual([
      'Delta',
      'Alpha',
      'Gamma',
      'Beta',
    ])

    await user.selectOptions(screen.getByRole('combobox', { name: 'Sort' }), 'most-funded')
    expect(screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)).toStrictEqual([
      'Gamma',
      'Beta',
      'Alpha',
      'Delta',
    ])

    await user.selectOptions(screen.getByRole('combobox', { name: 'Category' }), 'Games')
    await waitFor(() => {
      expect(screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)).toStrictEqual(['Alpha'])
    })
  })

  it('shows the filter empty state when a category has no matches', async () => {
    listCampaignsMock.mockResolvedValue({ campaigns: [], failures: [], nowSeconds: 1_000_000_000n })
    render(<CampaignListHarness onSelectCampaign={() => {}} initialFilters={{ status: 'all', category: 'Music', sort: 'newest' }} />)

    expect(await screen.findByText('No campaigns match this view.')).toBeInTheDocument()
  })

  it('refills the on-chain category fallback across SDK pages and stops after a page fills', async () => {
    fetchCatalogCampaignsMock.mockResolvedValue(undefined)
    const base = required(campaigns[0], 'first campaign')
    listCampaignsMock
      .mockResolvedValueOnce({
        campaigns: [{ ...base, id: 1n, title: 'Other page', metadataUri: uriFor('Other') }],
        failures: [],
        nowSeconds: 1_000_000_000n,
        nextOffset: 1,
      })
      .mockResolvedValueOnce({
        campaigns: [{ ...base, id: 2n, title: 'Games page', metadataUri: uriFor('Games') }],
        failures: [],
        nowSeconds: 1_000_000_000n,
      })
    stubMetadataFetch({ Games: { category: 'Games' }, Other: { category: 'Books' } })
    const { unmount } = render(
      <CampaignListHarness onSelectCampaign={() => {}} initialFilters={{ status: 'all', category: 'Games', sort: 'newest' }} />,
    )

    expect(await screen.findByText('Games page')).toBeInTheDocument()
    expect(screen.queryByText('Other page')).not.toBeInTheDocument()
    expect(listCampaignsMock).toHaveBeenNthCalledWith(1, undefined, { offset: 0, limit: 24 })
    expect(listCampaignsMock).toHaveBeenNthCalledWith(2, undefined, { offset: 1, limit: 24 })
    unmount()

    const fullPage = Array.from({ length: 24 }, (_, index) => ({
      ...base,
      id: BigInt(index + 10),
      title: `Game ${index.toString()}`,
      metadataUri: uriFor('Games'),
    }))
    listCampaignsMock.mockReset()
    listCampaignsMock.mockResolvedValue({
      campaigns: fullPage,
      failures: [],
      nowSeconds: 1_000_000_000n,
      nextOffset: 24,
    })
    render(<CampaignListHarness onSelectCampaign={() => {}} initialFilters={{ status: 'all', category: 'Games', sort: 'newest' }} />)

    expect(await screen.findByText('Game 23')).toBeInTheDocument()
    expect(listCampaignsMock).toHaveBeenCalledTimes(1)
  })

  it('keeps the on-chain category scan bounded when pages never match', async () => {
    fetchCatalogCampaignsMock.mockResolvedValue(undefined)
    const base = required(campaigns[0], 'first campaign')
    listCampaignsMock.mockImplementation((_viewer, options) =>
      Promise.resolve({
        campaigns: [
          {
            ...base,
            id: BigInt((options?.offset ?? 0) + 1),
            title: `Other ${(options?.offset ?? 0).toString()}`,
            metadataUri: uriFor('Other'),
          },
        ],
        failures: [],
        nowSeconds: 1_000_000_000n,
        nextOffset: (options?.offset ?? 0) + 1,
      }),
    )
    stubMetadataFetch({ Other: { category: 'Books' } })
    render(<CampaignListHarness onSelectCampaign={() => {}} initialFilters={{ status: 'all', category: 'Games', sort: 'newest' }} />)

    expect(await screen.findByText('No campaigns match this view.')).toBeInTheDocument()
    expect(listCampaignsMock).toHaveBeenCalledTimes(4)
  })

  it('keeps deleted campaigns in the on-chain refund section even when the catalog returns them', async () => {
    fetchCatalogCampaignsMock.mockResolvedValue({
      campaigns: [
        { campaign: { ...required(campaigns[0], 'first campaign'), id: 8n, title: 'Catalog live' }, metadata: null },
        {
          campaign: { ...required(campaigns[0], 'first campaign'), id: 9n, title: 'Catalog deleted', deleted: true, status: 'failed' },
          metadata: null,
        },
      ],
      nextOffset: undefined,
      stale: false,
    })
    enumerateCampaignsMock.mockResolvedValue(new Set([9n]))
    fetchCampaignHeaderMock.mockResolvedValue(deletedHeader(9n))
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    expect(await screen.findByText('#8')).toBeInTheDocument()
    expect(await screen.findByText('Deleted campaign 9')).toBeInTheDocument()
    expect(screen.queryByText('Catalog deleted')).not.toBeInTheDocument()
    expect(listCampaignsMock).not.toHaveBeenCalled()
  })

  it('reloads the catalog when the status filter changes', async () => {
    listCampaignsMock.mockResolvedValue({ campaigns, failures: [], nowSeconds: 1_000_000_000n })
    const user = userEvent.setup()
    render(<CampaignListHarness onSelectCampaign={() => {}} />)
    expect(await screen.findByText('#1')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Active' }))

    await waitFor(() => {
      expect(listCampaignsMock).toHaveBeenLastCalledWith(undefined, { offset: 0, limit: 24, status: 'open' })
    })
  })

  it('shows a filter empty state when no campaign matches', async () => {
    listCampaignsMock
      .mockResolvedValueOnce({ campaigns, failures: [], nowSeconds: 1_000_000_000n })
      .mockResolvedValueOnce({ campaigns: [], failures: [], nowSeconds: 1_000_000_000n })
    const user = userEvent.setup()
    render(<CampaignListHarness onSelectCampaign={() => {}} />)
    expect(await screen.findByText('#1')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Failed' }))

    expect(await screen.findByText(/No campaigns match this view/u)).toBeInTheDocument()
  })

  it('refills the page after moderation hides every campaign on it', async () => {
    fetchModerationMock.mockResolvedValue(moderation(['CREATOR1']))
    listCampaignsMock
      .mockResolvedValueOnce({ campaigns: [required(campaigns[0], 'first campaign')], failures: [], nowSeconds: 1_000_000_000n })
      .mockResolvedValueOnce({ campaigns: [required(campaigns[1], 'second campaign')], failures: [], nowSeconds: 1_000_000_000n })
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    expect(await screen.findByText('#2')).toBeInTheDocument()
    expect(screen.queryByText('#1')).not.toBeInTheDocument()
    expect(listCampaignsMock).toHaveBeenLastCalledWith(undefined, expect.objectContaining({ hiddenCreators: ['CREATOR1'] }))
  })

  it('clears the moderation filter when the backend unblocks every creator', async () => {
    fetchModerationMock.mockResolvedValueOnce(moderation(['CREATOR1'])).mockResolvedValue(moderation())
    listCampaignsMock.mockResolvedValue({ campaigns, failures: [], nowSeconds: 1_000_000_000n })
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    await waitFor(() => {
      expect(fetchModerationMock).toHaveBeenCalledTimes(3)
    })
    expect(listCampaignsMock).toHaveBeenLastCalledWith(undefined, { offset: 0, limit: 24 })
    expect(await screen.findByText('#1')).toBeInTheDocument()
  })

  it('hides individually moderated campaigns and refills the page across SDK pages', async () => {
    const first = required(campaigns[0], 'first campaign')
    const second = required(campaigns[1], 'second campaign')
    fetchModerationMock.mockResolvedValue(moderation([], [1n]))
    listCampaignsMock.mockImplementation((_viewer, options) =>
      Promise.resolve(
        options?.offset === 0
          ? {
              campaigns: [first],
              failures: [{ appId: 1n, type: 'network' }],
              nowSeconds: 1_000_000_000n,
              nextOffset: 5,
            }
          : { campaigns: [second], failures: [{ appId: 99n, type: 'network' }], nowSeconds: 1_000_000_000n },
      ),
    )
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    expect(await screen.findByText('#2')).toBeInTheDocument()
    expect(screen.queryByText('#1')).not.toBeInTheDocument()
    expect(await screen.findByText(/Some campaigns could not be loaded/u)).toBeInTheDocument()
    await waitFor(() => {
      expect(listCampaignsMock).toHaveBeenLastCalledWith(undefined, { offset: 5, limit: 24 })
    })
  })

  it('keeps a full refilled page and its next offset without reading another SDK page', async () => {
    const fullPage = Array.from({ length: 24 }, (_, index) => ({
      ...required(campaigns[0], 'campaign fixture missing'),
      id: BigInt(index + 20),
      creator: `CREATOR${(index + 20).toString()}`,
      title: `Campaign ${(index + 20).toString()}`,
    }))
    fetchModerationMock.mockResolvedValue(moderation([], [1n]))
    listCampaignsMock.mockResolvedValue({ campaigns: fullPage, failures: [], nowSeconds: 1_000_000_000n, nextOffset: 24 })
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    expect(await screen.findByText('#20')).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Next' })).toBeInTheDocument()
    await waitFor(() => {
      expect(listCampaignsMock).toHaveBeenCalledTimes(2)
    })
    expect(listCampaignsMock).toHaveBeenLastCalledWith(undefined, { offset: 0, limit: 24 })
  })

  it('bounds moderation refills when every campaign read is hidden', async () => {
    const first = required(campaigns[0], 'first campaign')
    fetchModerationMock.mockResolvedValue(moderation([], [1n]))
    listCampaignsMock.mockImplementation((_viewer, options) => {
      const offset = options?.offset ?? 0
      return Promise.resolve({
        campaigns: [first],
        failures: [],
        nowSeconds: 1_000_000_000n,
        nextOffset: offset + 5,
      })
    })
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    expect(await screen.findByText(/No campaigns yet/u)).toBeInTheDocument()
    await waitFor(() => {
      expect(listCampaignsMock).toHaveBeenCalledTimes(5)
    })
    expect(listCampaignsMock).toHaveBeenLastCalledWith(undefined, { offset: 15, limit: 24 })
  })

  it('refills when moderation swaps one hidden campaign id for another', async () => {
    fetchModerationMock
      .mockResolvedValueOnce(moderation([], [1n]))
      .mockResolvedValueOnce(moderation([], [2n]))
      .mockResolvedValue(moderation([], [2n]))
    listCampaignsMock.mockResolvedValue({ campaigns, failures: [], nowSeconds: 1_000_000_000n })
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    await waitFor(() => {
      expect(screen.getByText('#1')).toBeInTheDocument()
      expect(screen.queryByText('#2')).not.toBeInTheDocument()
      expect(fetchModerationMock).toHaveBeenCalledTimes(3)
    })
    expect(listCampaignsMock).toHaveBeenCalledTimes(3)
  })

  it('keeps rendering when the moderation endpoint is unavailable', async () => {
    fetchModerationMock.mockResolvedValue(undefined)
    listCampaignsMock.mockResolvedValue({ campaigns, failures: [], nowSeconds: 1_000_000_000n })
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    expect(await screen.findByText('#1')).toBeInTheDocument()
    expect(screen.getByText('#2')).toBeInTheDocument()
    expect(listCampaignsMock).toHaveBeenCalledTimes(1)
  })

  it('hides a moderated campaign from the cached instant paint', async () => {
    setCachedCampaigns({ campaigns, nowSeconds: 1_000_000_000n })
    fetchModerationMock.mockResolvedValue(moderation([], [1n]))
    listCampaignsMock.mockReturnValue(
      new Promise<CampaignListResult>(() => {
        // Stays pending so the cached paint remains on screen while moderation applies.
      }),
    )
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    expect(await screen.findByText('#2')).toBeInTheDocument()
    await waitFor(() => {
      expect(screen.queryByText('#1')).not.toBeInTheDocument()
    })
  })

  it('shows the error page when a later page fails instead of the previous cards', async () => {
    listCampaignsMock
      .mockResolvedValueOnce({ campaigns, failures: [], nowSeconds: 1_000_000_000n, nextOffset: 24 })
      .mockRejectedValueOnce(new Error('boom'))
    const user = userEvent.setup()
    render(<CampaignListHarness onSelectCampaign={() => {}} />)
    expect(await screen.findByText('#1')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Next' }))

    expect(await screen.findByText(/Failed to load campaigns/u)).toBeInTheDocument()
    expect(screen.queryByText('#1')).not.toBeInTheDocument()
  })

  it('pages forward and back against the SDK next offset', async () => {
    listCampaignsMock.mockResolvedValue({ campaigns, failures: [], nowSeconds: 1_000_000_000n, nextOffset: 24 })
    const user = userEvent.setup()
    render(<CampaignListHarness onSelectCampaign={() => {}} />)
    expect(await screen.findByText('#1')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(await screen.findByText('Page 2')).toBeInTheDocument()
    expect(listCampaignsMock).toHaveBeenLastCalledWith(undefined, { offset: 24, limit: 24 })
    // The deleted section is global: a later page does not re-enumerate it.
    expect(enumerateCampaignsMock).toHaveBeenCalledTimes(1)

    await user.click(screen.getByRole('button', { name: 'Previous' }))
    expect(await screen.findByText('Page 1')).toBeInTheDocument()
    expect(listCampaignsMock).toHaveBeenLastCalledWith(undefined, { offset: 0, limit: 24 })
  })

  it('hides a blocked creator’s live campaigns and keeps their refundable deleted ones', async () => {
    fetchModerationMock.mockResolvedValue(moderation(['CREATOR1']))
    listCampaignsMock.mockResolvedValue({ campaigns, failures: [], nowSeconds: 1_000_000_000n })
    enumerateCampaignsMock.mockResolvedValue(new Set([9n]))
    fetchCampaignHeaderMock.mockResolvedValue(deletedHeader(9n))
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    expect(await screen.findByText('#2')).toBeInTheDocument()
    await waitFor(() => {
      expect(screen.queryByText('#1')).not.toBeInTheDocument()
    })
    expect(await screen.findByText('Deleted campaign 9')).toBeInTheDocument()
  })

  it('keeps a moderated deleted campaign in the refundable deleted section', async () => {
    fetchModerationMock.mockResolvedValue(moderation([], [9n]))
    listCampaignsMock.mockResolvedValue({ campaigns, failures: [], nowSeconds: 1_000_000_000n })
    enumerateCampaignsMock.mockResolvedValue(new Set([9n]))
    fetchCampaignHeaderMock.mockResolvedValue(deletedHeader(9n))
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    expect(await screen.findByText('Deleted campaign 9')).toBeInTheDocument()
  })

  it('renders the catalog without waiting for the moderation list', async () => {
    fetchModerationMock.mockReturnValue(
      new Promise<Backend.ModerationLists | undefined>(() => {
        // Stays pending: the catalog must not wait for moderation.
      }),
    )
    listCampaignsMock.mockResolvedValue({ campaigns, failures: [], nowSeconds: 1_000_000_000n })
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    expect(await screen.findByText('#1')).toBeInTheDocument()
  })

  it('drops a moderation list that arrives after unmount', async () => {
    let resolveModeration: ((value: Backend.ModerationLists | undefined) => void) | undefined
    fetchModerationMock.mockReturnValue(
      new Promise<Backend.ModerationLists | undefined>((resolve) => {
        resolveModeration = resolve
      }),
    )
    listCampaignsMock.mockResolvedValue({ campaigns, failures: [], nowSeconds: 1_000_000_000n })
    const { unmount } = render(<CampaignListHarness onSelectCampaign={() => {}} />)
    expect(await screen.findByText('#1')).toBeInTheDocument()
    unmount()

    required(resolveModeration, 'moderation was not requested')(moderation(['CREATOR1']))
    await new Promise((r) => {
      setTimeout(r, 0)
    })
  })

  it('renders an error state when loading fails', async () => {
    listCampaignsMock.mockRejectedValue(new Error('boom'))
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    expect(await screen.findByText(/Failed to load campaigns/u)).toBeInTheDocument()
    expect(logReadErrorMock).toHaveBeenCalledWith('browse-load', expect.any(Error))
  })

  it('retries the catalog from the error state without a reload', async () => {
    listCampaignsMock
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({ campaigns, failures: [], nowSeconds: 1_000_000_000n })
    const user = userEvent.setup()
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    await user.click(await screen.findByRole('button', { name: 'Try again' }))

    expect(await screen.findByText('#1')).toBeInTheDocument()
    expect(listCampaignsMock).toHaveBeenCalledTimes(2)
  })

  it('surfaces per-campaign read failures instead of an empty catalog', async () => {
    listCampaignsMock.mockResolvedValue({
      campaigns: [],
      failures: [{ appId: 1n, type: 'network' }],
      nowSeconds: 1_000_000_000n,
    })
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    expect(await screen.findByText(/Some campaigns could not be loaded/u)).toBeInTheDocument()
  })

  it('keeps cached campaigns visible when the background refresh fails', async () => {
    setCachedCampaigns({ campaigns, nowSeconds: 1_000_000_000n })
    listCampaignsMock.mockRejectedValue(new Error('boom'))
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    expect(screen.getByText('#1')).toBeInTheDocument()
    await new Promise((r) => {
      setTimeout(r, 0)
    })
    expect(screen.getByText('#1')).toBeInTheDocument()
    expect(screen.getByText(/Could not reach the indexer\. Showing the last loaded campaigns/u)).toBeInTheDocument()
    expect(screen.queryByText(/Failed to load campaigns/u)).not.toBeInTheDocument()
  })

  it('shows a non-blocking banner when some campaigns fail to read', async () => {
    listCampaignsMock.mockResolvedValue({
      campaigns,
      failures: [{ appId: 9n, type: 'network' }],
      nowSeconds: 1_000_000_000n,
    })
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    expect(await screen.findByText('#1')).toBeInTheDocument()
    expect(screen.getByText(/Some campaigns could not be loaded/u)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('shows the error when an empty cached list cannot refresh', async () => {
    setCachedCampaigns({ campaigns: [], nowSeconds: 1_000_000_000n })
    listCampaignsMock.mockRejectedValue(new Error('boom'))
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    expect(await screen.findByText(/Failed to load campaigns/u)).toBeInTheDocument()
  })

  it('paints cached campaigns instantly without loading', () => {
    setCachedCampaigns({ campaigns, nowSeconds: 1_000_000_000n })
    let resolveRefresh: ((value: CampaignListResult) => void) | undefined
    listCampaignsMock.mockReturnValue(
      new Promise<CampaignListResult>((resolve) => {
        resolveRefresh = resolve
      }),
    )
    render(<CampaignListHarness onSelectCampaign={() => {}} />)
    expect(screen.getByText('#1')).toBeInTheDocument()
    expect(screen.queryByText(/Loading campaigns/u)).not.toBeInTheDocument()

    required(resolveRefresh, 'refresh was not requested')({ campaigns, nowSeconds: 2_000_000_000n, failures: [] })
  })

  it('renders cards fast, then streams pledge totals in', async () => {
    useWalletMock.mockReturnValue({ activeAddress: 'CONNECTED' })
    listCampaignsMock.mockResolvedValue({ campaigns, nowSeconds: 1_000_000_000n, failures: [] })
    let resolvePledge: ((value: bigint) => void) | undefined
    fetchMyPledgeMock.mockReturnValue(
      new Promise<bigint>((resolve) => {
        resolvePledge = resolve
      }),
    )
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    // Cards render while pledge totals are still loading.
    expect(await screen.findByText('#1')).toBeInTheDocument()
    expect(listCampaignsMock).toHaveBeenCalledWith(undefined, { offset: 0, limit: 24 })
    expect(fetchMyPledgeMock).toHaveBeenCalledTimes(2)
    expect(fetchMyPledgeMock).toHaveBeenCalledWith(1n, 'CONNECTED', { vaultFallback: false })
    expect(fetchMyPledgeMock).toHaveBeenCalledWith(2n, 'CONNECTED', { vaultFallback: false })

    required(resolvePledge, 'pledges were not requested')(250_000n)
    expect(await screen.findAllByText(/Your pledge/u)).toHaveLength(2)
  })

  it('keeps the successful pledge totals when one read fails', async () => {
    useWalletMock.mockReturnValue({ activeAddress: 'CONNECTED' })
    listCampaignsMock.mockResolvedValue({ campaigns, nowSeconds: 1_000_000_000n, failures: [] })
    fetchMyPledgeMock.mockImplementation((id: bigint) => (id === 1n ? Promise.reject(new Error('offline')) : Promise.resolve(250_000n)))
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    expect(await screen.findAllByText(/Your pledge/u)).toHaveLength(1)
    expect(screen.getByText('Some pledge totals could not be loaded.')).toBeInTheDocument()
    expect(logReadErrorMock).toHaveBeenCalledWith('browse-pledge', expect.any(Error), 1n)
  })

  it('retries failed pledge totals from the partial-failure notice', async () => {
    useWalletMock.mockReturnValue({ activeAddress: 'CONNECTED' })
    listCampaignsMock.mockResolvedValue({ campaigns, nowSeconds: 1_000_000_000n, failures: [] })
    fetchMyPledgeMock.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(250_000n)
    const user = userEvent.setup()
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    expect(await screen.findByText('Some pledge totals could not be loaded.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Try again' }))

    await waitFor(() => {
      expect(fetchMyPledgeMock).toHaveBeenCalledTimes(4)
    })
    await waitFor(() => {
      expect(screen.queryByText('Some pledge totals could not be loaded.')).not.toBeInTheDocument()
    })
    expect(await screen.findAllByText(/Your pledge/u)).toHaveLength(2)
  })

  it('does not replay pledge totals when the cached list matches the refresh', async () => {
    useWalletMock.mockReturnValue({ activeAddress: 'CONNECTED' })
    setCachedCampaigns({ campaigns, nowSeconds: 1_000_000_000n })
    listCampaignsMock.mockReturnValue(
      new Promise<CampaignListResult>((resolve) => {
        resolveList = resolve
      }),
    )
    let resolvePledge: ((value: bigint) => void) | undefined
    fetchMyPledgeMock.mockReturnValue(
      new Promise<bigint>((resolve) => {
        resolvePledge = resolve
      }),
    )
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    await waitFor(() => {
      expect(fetchMyPledgeMock).toHaveBeenCalledTimes(2)
    })
    required(resolveList, 'refresh was not requested')({ campaigns, nowSeconds: 1_000_000_000n, failures: [] })
    await waitFor(() => {
      expect(screen.getByText('#1')).toBeInTheDocument()
    })

    // The refresh replaced the base array while the cached paint's batch was still in flight; its totals must still land.
    required(resolvePledge, 'pledges were not requested')(250_000n)
    expect(await screen.findAllByText(/Your pledge/u)).toHaveLength(2)
    expect(fetchMyPledgeMock).toHaveBeenCalledTimes(2)
  })

  it('skips pledge totals that fail to load', async () => {
    useWalletMock.mockReturnValue({ activeAddress: 'CONNECTED' })
    listCampaignsMock.mockResolvedValue({ campaigns, nowSeconds: 1_000_000_000n, failures: [] })
    fetchMyPledgeMock.mockRejectedValue(new Error('offline'))
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    expect(await screen.findByText('#1')).toBeInTheDocument()
    await new Promise((r) => {
      setTimeout(r, 0)
    })
    expect(screen.queryByText(/Your pledge/u)).not.toBeInTheDocument()
    expect(screen.getByText('Some pledge totals could not be loaded.')).toBeInTheDocument()
    expect(logReadErrorMock).toHaveBeenCalledWith('browse-pledge', expect.any(Error), 1n)
    expect(logReadErrorMock).toHaveBeenCalledWith('browse-pledge', expect.any(Error), 2n)
  })

  it('uses the vault fallback only for failed campaigns', async () => {
    useWalletMock.mockReturnValue({ activeAddress: 'CONNECTED' })
    const failed: CampaignViewModel = { ...required(campaigns[0], 'campaign fixture missing'), status: 'failed' }
    listCampaignsMock.mockResolvedValue({ campaigns: [failed], nowSeconds: 1_000_000_000n, failures: [] })
    fetchMyPledgeMock.mockResolvedValue(0n)
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    await waitFor(() => {
      expect(fetchMyPledgeMock).toHaveBeenCalledWith(1n, 'CONNECTED', { vaultFallback: true })
    })
  })

  it('re-reads pledge totals without reloading the catalog when the wallet changes', async () => {
    useWalletMock.mockReturnValue({ activeAddress: 'ADDRESS_A' })
    listCampaignsMock.mockResolvedValue({ campaigns, nowSeconds: 1_000_000_000n, failures: [] })
    fetchMyPledgeMock.mockResolvedValue(0n)
    const { rerender } = render(<CampaignListHarness onSelectCampaign={() => {}} />)
    expect(await screen.findByText('#1')).toBeInTheDocument()
    await waitFor(() => {
      expect(fetchMyPledgeMock).toHaveBeenCalledTimes(2)
    })

    useWalletMock.mockReturnValue({ activeAddress: 'ADDRESS_B' })
    rerender(<CampaignListHarness onSelectCampaign={() => {}} />)

    await waitFor(() => {
      expect(fetchMyPledgeMock).toHaveBeenCalledTimes(4)
    })
    expect(listCampaignsMock).toHaveBeenCalledTimes(1)
  })

  it('does not merge pledges when unmounted mid-fill', async () => {
    useWalletMock.mockReturnValue({ activeAddress: 'CONNECTED' })
    listCampaignsMock.mockResolvedValue({ campaigns, nowSeconds: 1_000_000_000n, failures: [] })
    let resolvePledge: ((value: bigint) => void) | undefined
    fetchMyPledgeMock.mockReturnValue(
      new Promise<bigint>((resolve) => {
        resolvePledge = resolve
      }),
    )
    const { unmount } = render(<CampaignListHarness onSelectCampaign={() => {}} />)
    expect(await screen.findByText('#1')).toBeInTheDocument()
    unmount()

    required(resolvePledge, 'pledges were not requested')(250_000n)
    await new Promise((r) => {
      setTimeout(r, 0)
    })
  })

  it('calls onSelectCampaign when a card is clicked', async () => {
    listCampaignsMock.mockResolvedValue({ campaigns, nowSeconds: 1_000_000_000n, failures: [] })
    const onSelectCampaign = vi.fn<(id: bigint) => void>()
    const user = userEvent.setup()
    render(<CampaignListHarness onSelectCampaign={onSelectCampaign} />)

    await user.click(await screen.findByRole('button', { name: 'First campaign' }))
    expect(onSelectCampaign).toHaveBeenCalledWith(1n)
  })

  it('does not update state when unmounted before the load resolves', async () => {
    listCampaignsMock.mockReturnValue(
      new Promise<CampaignListResult>((resolve) => {
        resolveList = resolve
      }),
    )
    const { unmount } = render(<CampaignListHarness onSelectCampaign={() => {}} />)
    // Let the effect reach listCampaigns before unmounting.
    await new Promise((r) => {
      setTimeout(r, 0)
    })
    unmount()

    await new Promise((r) => {
      setTimeout(r, 0)
    })
    resolveList?.({ campaigns, nowSeconds: 1_000_000_000n, failures: [] })
    expect(screen.queryByText('#1')).not.toBeInTheDocument()
  })

  it('does not update state when unmounted before the load rejects', async () => {
    listCampaignsMock.mockReturnValue(
      new Promise<CampaignListResult>((_, reject) => {
        rejectList = reject
      }),
    )
    const { unmount } = render(<CampaignListHarness onSelectCampaign={() => {}} />)
    // Let the effect reach listCampaigns so the component observes the rejection: an unobserved one fails the run as unhandled.
    await new Promise((r) => {
      setTimeout(r, 0)
    })
    unmount()

    await new Promise((r) => {
      setTimeout(r, 0)
    })
    rejectList?.(new Error('boom'))
    expect(screen.queryByText(/Failed to load campaigns/u)).not.toBeInTheDocument()
  })

  it('shows deleted campaigns with pending refunds and opens them', async () => {
    listCampaignsMock.mockResolvedValue({ campaigns, nowSeconds: 1_000_000_000n, failures: [] })
    enumerateCampaignsMock.mockResolvedValue(new Set([9n]))
    fetchCampaignHeaderMock.mockResolvedValue(deletedHeader(9n))
    const onSelectCampaign = vi.fn<(id: bigint) => void>()
    const user = userEvent.setup()
    render(<CampaignListHarness onSelectCampaign={onSelectCampaign} />)

    expect(await screen.findByRole('heading', { level: 2, name: 'Deleted campaigns' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 3, name: 'Deleted campaign 9' })).toBeInTheDocument()
    expect(enumerateCampaignsMock).toHaveBeenCalledWith({ deletedOnly: true })
    expect(fetchCampaignHeaderMock).toHaveBeenCalledTimes(1)
    expect(fetchCampaignHeaderMock).toHaveBeenCalledWith(9n)
    expect(screen.getByText('deleted')).toBeInTheDocument()

    await user.click(screen.getByText('Deleted campaign 9'))
    expect(onSelectCampaign).toHaveBeenCalledWith(9n)
  })

  it('loads the deleted refund section on a filtered deep link and keeps it across filter changes', async () => {
    fetchCatalogCampaignsMock.mockResolvedValue({ campaigns: [], nextOffset: undefined, stale: false })
    enumerateCampaignsMock.mockResolvedValue(new Set([9n]))
    fetchCampaignHeaderMock.mockResolvedValue(deletedHeader(9n))
    const user = userEvent.setup()
    render(<CampaignListHarness onSelectCampaign={() => {}} initialFilters={{ status: 'open', category: 'Games', sort: 'ending-soon' }} />)

    expect(await screen.findByText('Deleted campaign 9')).toBeInTheDocument()
    await user.selectOptions(screen.getByRole('combobox', { name: 'Sort' }), 'most-funded')
    expect(screen.getByText('Deleted campaign 9')).toBeInTheDocument()
    expect(enumerateCampaignsMock).toHaveBeenCalledTimes(1)
  })

  it('skips claimed headers with a recovered total', async () => {
    listCampaignsMock.mockResolvedValue({ campaigns, nowSeconds: 1_000_000_000n, failures: [] })
    enumerateCampaignsMock.mockResolvedValue(new Set([9n]))
    fetchCampaignHeaderMock.mockResolvedValue({ ...deletedHeader(9n), status: 'claimed' })
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    expect(await screen.findByText('#1')).toBeInTheDocument()
    await waitFor(() => {
      expect(fetchCampaignHeaderMock).toHaveBeenCalledWith(9n)
    })
    expect(screen.queryByText('Deleted campaigns')).not.toBeInTheDocument()
  })

  it('skips healthy headers, zero-raised and failed header lookups', async () => {
    listCampaignsMock.mockResolvedValue({ campaigns, nowSeconds: 1_000_000_000n, failures: [] })
    enumerateCampaignsMock.mockResolvedValue(new Set([3n, 4n, 5n]))
    fetchCampaignHeaderMock.mockImplementation((id: bigint) => {
      if (id === 3n) return Promise.resolve({ ...deletedHeader(3n), raisedMicroAlgos: 0n })
      if (id === 4n) return Promise.resolve({ ...deletedHeader(4n), deleted: false })
      return Promise.reject(new Error('offline'))
    })
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    expect(await screen.findByText('#1')).toBeInTheDocument()
    await waitFor(() => {
      expect(fetchCampaignHeaderMock).toHaveBeenCalledTimes(3)
    })
    expect(screen.queryByText('Deleted campaigns')).not.toBeInTheDocument()
  })

  it('still renders the list when the deleted enumeration fails', async () => {
    listCampaignsMock.mockResolvedValue({ campaigns, nowSeconds: 1_000_000_000n, failures: [] })
    enumerateCampaignsMock.mockRejectedValue(new Error('offline'))
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    expect(await screen.findByText('#1')).toBeInTheDocument()
    await waitFor(() => {
      expect(logReadErrorMock).toHaveBeenCalledWith('browse-deleted', expect.any(Error))
    })
    expect(screen.getByText('Some deleted campaigns could not be loaded.')).toBeInTheDocument()
    expect(screen.queryByText('Deleted campaigns')).not.toBeInTheDocument()
  })

  it('retries a failed deleted enumeration from the partial-failure notice', async () => {
    listCampaignsMock.mockResolvedValue({ campaigns, nowSeconds: 1_000_000_000n, failures: [] })
    enumerateCampaignsMock.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(new Set([9n]))
    fetchCampaignHeaderMock.mockResolvedValue(deletedHeader(9n))
    const user = userEvent.setup()
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    expect(await screen.findByText('Some deleted campaigns could not be loaded.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Try again' }))

    expect(await screen.findByText('Deleted campaigns')).toBeInTheDocument()
    expect(enumerateCampaignsMock).toHaveBeenCalledTimes(2)
    expect(screen.queryByText('Some deleted campaigns could not be loaded.')).not.toBeInTheDocument()
  })

  it('keeps the deleted failure notice when the catalog retry fails', async () => {
    setCachedCampaigns({ campaigns, nowSeconds: 1_000_000_000n })
    listCampaignsMock
      .mockResolvedValueOnce({ campaigns, nowSeconds: 1_000_000_000n, failures: [] })
      .mockRejectedValueOnce(new Error('offline'))
    enumerateCampaignsMock.mockRejectedValue(new Error('offline'))
    const user = userEvent.setup()
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    expect(await screen.findByText('Some deleted campaigns could not be loaded.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Try again' }))

    expect(await screen.findByText(/Could not reach the indexer/u)).toBeInTheDocument()
    expect(screen.getByText('Some deleted campaigns could not be loaded.')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(1)
  })

  it('logs a failed deleted header and keeps the other deleted campaigns', async () => {
    listCampaignsMock.mockResolvedValue({ campaigns, nowSeconds: 1_000_000_000n, failures: [] })
    enumerateCampaignsMock.mockResolvedValue(new Set([9n, 10n]))
    fetchCampaignHeaderMock.mockImplementation((id: bigint) =>
      id === 9n ? Promise.reject(new Error('offline')) : Promise.resolve(deletedHeader(10n)),
    )
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    expect(await screen.findByText('Deleted campaign 10')).toBeInTheDocument()
    expect(screen.getByText('Some deleted campaigns could not be loaded.')).toBeInTheDocument()
    expect(logReadErrorMock).toHaveBeenCalledWith('browse-deleted-header', expect.any(Error), 9n)
    expect(screen.queryByText('Deleted campaign 9')).not.toBeInTheDocument()
  })

  it('shows deleted campaigns even when there are no live campaigns', async () => {
    listCampaignsMock.mockResolvedValue({ campaigns: [], nowSeconds: 1_000_000_000n, failures: [] })
    enumerateCampaignsMock.mockResolvedValue(new Set([9n]))
    fetchCampaignHeaderMock.mockResolvedValue(deletedHeader(9n))
    render(<CampaignListHarness onSelectCampaign={() => {}} />)

    expect(await screen.findByText(/No campaigns yet/u)).toBeInTheDocument()
    expect(await screen.findByText('Deleted campaigns')).toBeInTheDocument()
  })

  it('does not update the deleted section when unmounted mid-load', async () => {
    listCampaignsMock.mockResolvedValue({ campaigns, nowSeconds: 1_000_000_000n, failures: [] })
    let resolveEnumerate: ((value: Set<bigint>) => void) | undefined
    enumerateCampaignsMock.mockReturnValue(
      new Promise<Set<bigint>>((resolve) => {
        resolveEnumerate = resolve
      }),
    )
    const { unmount } = render(<CampaignListHarness onSelectCampaign={() => {}} />)
    expect(await screen.findByText('#1')).toBeInTheDocument()
    unmount()

    required(resolveEnumerate, 'enumeration was not requested')(new Set([9n]))
    await new Promise((r) => {
      setTimeout(r, 0)
    })
  })

  it('ignores a deleted enumeration failure after unmount', async () => {
    listCampaignsMock.mockResolvedValue({ campaigns, nowSeconds: 1_000_000_000n, failures: [] })
    let rejectEnumerate: ((reason?: unknown) => void) | undefined
    enumerateCampaignsMock.mockReturnValue(
      new Promise<Set<bigint>>((_, reject) => {
        rejectEnumerate = reject
      }),
    )
    const { unmount } = render(<CampaignListHarness onSelectCampaign={() => {}} />)
    expect(await screen.findByText('#1')).toBeInTheDocument()
    unmount()

    rejectEnumerate?.(new Error('offline'))
    await waitFor(() => {
      expect(logReadErrorMock).toHaveBeenCalledWith('browse-deleted', expect.any(Error))
    })
  })
})

import { SdkError } from '@kasakame/sdk'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CampaignHeader, CampaignListResult, CampaignViewModel } from '../../../lib/campaign'
import {
  clearCachedCampaigns,
  fetchCampaignHeader,
  fetchCampaignIds,
  fetchMyPledgeTotal,
  listCampaigns,
  setCachedCampaigns,
} from '../../../lib/campaign'
import { required } from '../../../test/required'
import { mockWallet } from '../../../test/wallet'
import CampaignList from './CampaignList'

// Capture the resolver so the promise settles on demand, letting a test unmount before the async result arrives (covers the `cancelled` guard).
let resolveList: ((value: CampaignListResult) => void) | undefined
let rejectList: ((reason: unknown) => void) | undefined

vi.mock('@txnlab/use-wallet-react', () => ({
  useWallet: () => useWalletMock(),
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
const useWalletMock = mockWallet()
beforeEach(() => {
  clearCachedCampaigns()
  useWalletMock.mockReturnValue({ activeAddress: null })
  enumerateCampaignsMock.mockResolvedValue(new Set<bigint>())
  fetchCampaignHeaderMock.mockRejectedValue(new SdkError('lookup', 'not indexed', { code: 'campaign-not-indexed' }))
})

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

const nowSeconds = BigInt(Math.floor(Date.now() / 1000))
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
    render(<CampaignList onSelectCampaign={() => {}} />)

    expect(await screen.findByText('#1')).toBeInTheDocument()
    expect(screen.getByText('#2')).toBeInTheDocument()
  })

  it('renders an empty state when there are no campaigns', async () => {
    listCampaignsMock.mockResolvedValue({ campaigns: [], nowSeconds: 1_000_000_000n, failures: [] })
    render(<CampaignList onSelectCampaign={() => {}} />)

    expect(await screen.findByText(/No campaigns yet/u)).toBeInTheDocument()
  })

  it('renders an error state when loading fails', async () => {
    listCampaignsMock.mockRejectedValue(new Error('boom'))
    render(<CampaignList onSelectCampaign={() => {}} />)

    expect(await screen.findByText(/Failed to load campaigns/u)).toBeInTheDocument()
  })

  it('retries the catalog from the error state without a reload', async () => {
    listCampaignsMock
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({ campaigns, failures: [], nowSeconds: 1_000_000_000n })
    const user = userEvent.setup()
    render(<CampaignList onSelectCampaign={() => {}} />)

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
    render(<CampaignList onSelectCampaign={() => {}} />)

    expect(await screen.findByText(/Some campaigns could not be loaded/u)).toBeInTheDocument()
  })

  it('keeps cached campaigns visible when the background refresh fails', async () => {
    setCachedCampaigns({ campaigns, nowSeconds: 1_000_000_000n })
    listCampaignsMock.mockRejectedValue(new Error('boom'))
    render(<CampaignList onSelectCampaign={() => {}} />)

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
    render(<CampaignList onSelectCampaign={() => {}} />)

    expect(await screen.findByText('#1')).toBeInTheDocument()
    expect(screen.getByText(/Some campaigns could not be loaded/u)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('shows the error when an empty cached list cannot refresh', async () => {
    setCachedCampaigns({ campaigns: [], nowSeconds: 1_000_000_000n })
    listCampaignsMock.mockRejectedValue(new Error('boom'))
    render(<CampaignList onSelectCampaign={() => {}} />)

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
    render(<CampaignList onSelectCampaign={() => {}} />)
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
    render(<CampaignList onSelectCampaign={() => {}} />)

    // Cards render while pledge totals are still loading.
    expect(await screen.findByText('#1')).toBeInTheDocument()
    expect(listCampaignsMock).toHaveBeenCalledWith()
    expect(fetchMyPledgeMock).toHaveBeenCalledTimes(2)
    expect(fetchMyPledgeMock).toHaveBeenCalledWith(1n, 'CONNECTED', { vaultFallback: false })
    expect(fetchMyPledgeMock).toHaveBeenCalledWith(2n, 'CONNECTED', { vaultFallback: false })

    required(resolvePledge, 'pledges were not requested')(250_000n)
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
    render(<CampaignList onSelectCampaign={() => {}} />)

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
    render(<CampaignList onSelectCampaign={() => {}} />)

    expect(await screen.findByText('#1')).toBeInTheDocument()
    await new Promise((r) => {
      setTimeout(r, 0)
    })
    expect(screen.queryByText(/Your pledge/u)).not.toBeInTheDocument()
  })

  it('uses the vault fallback only for failed campaigns', async () => {
    useWalletMock.mockReturnValue({ activeAddress: 'CONNECTED' })
    const failed: CampaignViewModel = { ...required(campaigns[0], 'campaign fixture missing'), status: 'failed' }
    listCampaignsMock.mockResolvedValue({ campaigns: [failed], nowSeconds: 1_000_000_000n, failures: [] })
    fetchMyPledgeMock.mockResolvedValue(0n)
    render(<CampaignList onSelectCampaign={() => {}} />)

    await waitFor(() => {
      expect(fetchMyPledgeMock).toHaveBeenCalledWith(1n, 'CONNECTED', { vaultFallback: true })
    })
  })

  it('re-reads pledge totals without reloading the catalog when the wallet changes', async () => {
    useWalletMock.mockReturnValue({ activeAddress: 'ADDRESS_A' })
    listCampaignsMock.mockResolvedValue({ campaigns, nowSeconds: 1_000_000_000n, failures: [] })
    fetchMyPledgeMock.mockResolvedValue(0n)
    const { rerender } = render(<CampaignList onSelectCampaign={() => {}} />)
    expect(await screen.findByText('#1')).toBeInTheDocument()
    await waitFor(() => {
      expect(fetchMyPledgeMock).toHaveBeenCalledTimes(2)
    })

    useWalletMock.mockReturnValue({ activeAddress: 'ADDRESS_B' })
    rerender(<CampaignList onSelectCampaign={() => {}} />)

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
    const { unmount } = render(<CampaignList onSelectCampaign={() => {}} />)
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
    render(<CampaignList onSelectCampaign={onSelectCampaign} />)

    await user.click(await screen.findByText('#1'))
    expect(onSelectCampaign).toHaveBeenCalledWith(1n)
  })

  it('does not update state when unmounted before the load resolves', async () => {
    listCampaignsMock.mockReturnValue(
      new Promise<CampaignListResult>((resolve) => {
        resolveList = resolve
      }),
    )
    const { unmount } = render(<CampaignList onSelectCampaign={() => {}} />)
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
    const { unmount } = render(<CampaignList onSelectCampaign={() => {}} />)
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
    enumerateCampaignsMock.mockResolvedValue(new Set([1n, 2n, 9n]))
    fetchCampaignHeaderMock.mockResolvedValue(deletedHeader(9n))
    const onSelectCampaign = vi.fn<(id: bigint) => void>()
    const user = userEvent.setup()
    render(<CampaignList onSelectCampaign={onSelectCampaign} />)

    expect(await screen.findByText('Deleted campaigns')).toBeInTheDocument()
    expect(enumerateCampaignsMock).toHaveBeenCalledWith({ includeRegistry: false })
    expect(fetchCampaignHeaderMock).toHaveBeenCalledTimes(1)
    expect(fetchCampaignHeaderMock).toHaveBeenCalledWith(9n)
    expect(screen.getByText('deleted')).toBeInTheDocument()

    await user.click(screen.getByText('Deleted campaign 9'))
    expect(onSelectCampaign).toHaveBeenCalledWith(9n)
  })

  it('skips claimed headers with a recovered total', async () => {
    listCampaignsMock.mockResolvedValue({ campaigns, nowSeconds: 1_000_000_000n, failures: [] })
    enumerateCampaignsMock.mockResolvedValue(new Set([9n]))
    fetchCampaignHeaderMock.mockResolvedValue({ ...deletedHeader(9n), status: 'claimed' })
    render(<CampaignList onSelectCampaign={() => {}} />)

    expect(await screen.findByText('#1')).toBeInTheDocument()
    await waitFor(() => {
      expect(fetchCampaignHeaderMock).toHaveBeenCalledWith(9n)
    })
    expect(screen.queryByText('Deleted campaigns')).not.toBeInTheDocument()
  })

  it('skips live ids, healthy headers, zero-raised and failed header lookups', async () => {
    listCampaignsMock.mockResolvedValue({ campaigns, nowSeconds: 1_000_000_000n, failures: [] })
    enumerateCampaignsMock.mockResolvedValue(new Set([1n, 2n, 3n, 4n, 5n]))
    fetchCampaignHeaderMock.mockImplementation((id: bigint) => {
      if (id === 3n) return Promise.resolve({ ...deletedHeader(3n), raisedMicroAlgos: 0n })
      if (id === 4n) return Promise.resolve({ ...deletedHeader(4n), deleted: false })
      return Promise.reject(new Error('offline'))
    })
    render(<CampaignList onSelectCampaign={() => {}} />)

    expect(await screen.findByText('#1')).toBeInTheDocument()
    await waitFor(() => {
      expect(fetchCampaignHeaderMock).toHaveBeenCalledTimes(3)
    })
    expect(fetchCampaignHeaderMock).not.toHaveBeenCalledWith(1n)
    expect(fetchCampaignHeaderMock).not.toHaveBeenCalledWith(2n)
    expect(screen.queryByText('Deleted campaigns')).not.toBeInTheDocument()
  })

  it('still renders the list when the deleted enumeration fails', async () => {
    listCampaignsMock.mockResolvedValue({ campaigns, nowSeconds: 1_000_000_000n, failures: [] })
    enumerateCampaignsMock.mockRejectedValue(new Error('offline'))
    render(<CampaignList onSelectCampaign={() => {}} />)

    expect(await screen.findByText('#1')).toBeInTheDocument()
    await new Promise((r) => {
      setTimeout(r, 0)
    })
    expect(screen.queryByText('Deleted campaigns')).not.toBeInTheDocument()
  })

  it('shows deleted campaigns even when there are no live campaigns', async () => {
    listCampaignsMock.mockResolvedValue({ campaigns: [], nowSeconds: 1_000_000_000n, failures: [] })
    enumerateCampaignsMock.mockResolvedValue(new Set([9n]))
    fetchCampaignHeaderMock.mockResolvedValue(deletedHeader(9n))
    render(<CampaignList onSelectCampaign={() => {}} />)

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
    const { unmount } = render(<CampaignList onSelectCampaign={() => {}} />)
    expect(await screen.findByText('#1')).toBeInTheDocument()
    unmount()

    required(resolveEnumerate, 'enumeration was not requested')(new Set([9n]))
    await new Promise((r) => {
      setTimeout(r, 0)
    })
  })
})

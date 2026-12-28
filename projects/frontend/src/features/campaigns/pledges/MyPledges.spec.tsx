import { SdkError } from '@kasakame/sdk'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchChainTimestamp } from '../../../lib/algorand'
import type { CampaignHeader, CampaignViewModel } from '../../../lib/campaign'
import { fetchCampaignHeader, fetchCampaignIds, fetchMyLeaves } from '../../../lib/campaign'
import { logReadError } from '../../../lib/log'
import { required } from '../../../test/required'
import { mockWallet } from '../../../test/wallet'
import MyPledges from './MyPledges'

const useWalletMock = mockWallet()
const enumerateCampaignsMock = vi.mocked(fetchCampaignIds)
const fetchCampaignHeaderMock = vi.mocked(fetchCampaignHeader)
const fetchMyLeavesMock = vi.mocked(fetchMyLeaves)
const fetchChainTimestampMock = vi.mocked(fetchChainTimestamp)
const logReadErrorMock = vi.mocked(logReadError)
const PLEDGE_AMOUNT = 250_000n

vi.mock('@txnlab/use-wallet-react', () => ({
  useWallet: () => useWalletMock(),
}))

vi.mock('../../../lib/algorand', () => ({
  fetchChainTimestamp: vi.fn<typeof fetchChainTimestamp>(),
}))

vi.mock('../../../lib/campaign', async () => {
  const actual = await vi.importActual('../../../lib/campaign')
  return {
    ...actual,
    fetchCampaignIds: vi.fn<typeof fetchCampaignIds>(),
    fetchCampaignHeader: vi.fn<typeof fetchCampaignHeader>(),
    fetchMyLeaves: vi.fn<typeof fetchMyLeaves>(),
  }
})

vi.mock('../../../lib/log', () => ({
  logReadError: vi.fn<typeof logReadError>(),
}))

vi.mock('../shared/CampaignCard', () => ({
  default: ({ campaign, onSelect }: { campaign: CampaignViewModel; onSelect: (id: bigint) => void }) => (
    <div>
      <button
        type="button"
        onClick={() => {
          onSelect(campaign.id)
        }}
      >
        CARD_{campaign.id.toString()}
      </button>
      <span>PLEDGE_{String(campaign.myPledgeMicroAlgos ?? 'none')}</span>
    </div>
  ),
}))

const nowSeconds = 1_000n

function header(id: bigint, overrides: Partial<CampaignHeader> = {}): CampaignHeader {
  return {
    id,
    creator: `CREATOR${id.toString()}`,
    title: `Campaign ${id.toString()}`,
    metadataUri: '',
    goalMicroAlgos: 10_000_000n,
    deadlineSeconds: nowSeconds + 1_000n,
    raisedMicroAlgos: 5_000_000n,
    status: 'open',
    deleted: false,
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  useWalletMock.mockReturnValue({ activeAddress: 'ADDRESS' })
  enumerateCampaignsMock.mockResolvedValue(new Set<bigint>())
  fetchCampaignHeaderMock.mockRejectedValue(new SdkError('lookup', 'not indexed', { code: 'campaign-not-indexed' }))
  fetchMyLeavesMock.mockResolvedValue([])
  fetchChainTimestampMock.mockResolvedValue(nowSeconds)
})

describe('MyPledges', () => {
  it('prompts to connect when disconnected and goes back', async () => {
    useWalletMock.mockReturnValue({ activeAddress: null })
    const onBack = vi.fn<() => void>()
    const user = userEvent.setup()
    render(<MyPledges onSelectCampaign={() => {}} onBack={onBack} />)

    expect(screen.getByText(/Connect your wallet to see your pledges/u)).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'My Pledges' })).toBeInTheDocument()
    expect(enumerateCampaignsMock).not.toHaveBeenCalled()

    await user.click(screen.getByText('← Back'))
    expect(onBack).toHaveBeenCalled()
  })

  it('reloads when the wallet connects', async () => {
    useWalletMock.mockReturnValue({ activeAddress: null })
    const { rerender } = render(<MyPledges onSelectCampaign={() => {}} onBack={() => {}} />)

    expect(screen.getByText(/Connect your wallet/u)).toBeInTheDocument()

    useWalletMock.mockReturnValue({ activeAddress: 'ADDRESS' })
    enumerateCampaignsMock.mockResolvedValue(new Set([1n]))
    fetchCampaignHeaderMock.mockResolvedValue(header(1n))
    fetchMyLeavesMock.mockResolvedValue([{ position: 0, amount: PLEDGE_AMOUNT, txidHex: 'aa' }])
    rerender(<MyPledges onSelectCampaign={() => {}} onBack={() => {}} />)

    expect(await screen.findByText('CARD_1')).toBeInTheDocument()
  })

  it('renders an empty state when no campaign has live leaves', async () => {
    enumerateCampaignsMock.mockResolvedValue(new Set([1n]))
    fetchCampaignHeaderMock.mockResolvedValue(header(1n))
    render(<MyPledges onSelectCampaign={() => {}} onBack={() => {}} />)

    expect(await screen.findByText(/No live pledges yet/u)).toBeInTheDocument()
  })

  it('shows campaigns with live leaves, deleted ones included, and skips the rest', async () => {
    enumerateCampaignsMock.mockResolvedValue(new Set([1n, 2n, 9n]))
    fetchCampaignHeaderMock.mockImplementation((id: bigint) => {
      if (id === 9n) return Promise.resolve(header(9n, { deleted: true, status: 'claimed' }))
      return Promise.resolve(header(id))
    })
    fetchMyLeavesMock.mockImplementation((id: bigint) => {
      if (id === 1n) {
        return Promise.resolve([
          { position: 0, amount: PLEDGE_AMOUNT, txidHex: 'aa' },
          { position: 3, amount: 150_000n, txidHex: 'bb' },
        ])
      }
      if (id === 9n) return Promise.resolve([{ position: 1, amount: 1_000_000n, txidHex: 'cc' }])
      return Promise.resolve([])
    })
    render(<MyPledges onSelectCampaign={() => {}} onBack={() => {}} />)

    expect(await screen.findByText('CARD_1')).toBeInTheDocument()
    expect(fetchMyLeavesMock).toHaveBeenCalledWith(1n, 'ADDRESS', { vaultFallback: false })
    expect(fetchMyLeavesMock).toHaveBeenCalledWith(9n, 'ADDRESS', { vaultFallback: false })
    expect(screen.getByText('PLEDGE_400000')).toBeInTheDocument()
    expect(screen.getByText('CARD_9')).toBeInTheDocument()
    expect(screen.getByText('PLEDGE_1000000')).toBeInTheDocument()
    expect(screen.queryByText('CARD_2')).not.toBeInTheDocument()
  })

  it('orders open campaigns by soonest deadline before the settled ones', async () => {
    enumerateCampaignsMock.mockResolvedValue(new Set([1n, 2n, 3n, 4n, 5n, 6n]))
    fetchCampaignHeaderMock.mockImplementation((id: bigint) => {
      if (id === 1n) return Promise.resolve(header(id, { deadlineSeconds: nowSeconds + 2_000n }))
      if (id === 2n || id === 3n) return Promise.resolve(header(id, { deadlineSeconds: nowSeconds + 1_000n }))
      if (id === 4n) return Promise.resolve(header(id, { deadlineSeconds: nowSeconds - 1n, raisedMicroAlgos: 1_000_000n }))
      if (id === 6n) return Promise.resolve(header(id, { deadlineSeconds: nowSeconds + 1_500n }))
      return Promise.resolve(header(id, { status: 'claimed' }))
    })
    fetchMyLeavesMock.mockResolvedValue([{ position: 0, amount: PLEDGE_AMOUNT, txidHex: 'aa' }])
    render(<MyPledges onSelectCampaign={() => {}} onBack={() => {}} />)

    await screen.findByText('CARD_5')
    const order = screen.getAllByText(/^CARD_\d+$/u).map((element) => element.textContent)
    expect(order.slice(0, 2).sort()).toStrictEqual(['CARD_2', 'CARD_3'])
    expect(order.slice(2)).toStrictEqual(['CARD_6', 'CARD_1', 'CARD_4', 'CARD_5'])
  })

  it('skips campaigns whose reads fail', async () => {
    enumerateCampaignsMock.mockResolvedValue(new Set([1n, 2n, 3n, 4n]))
    fetchCampaignHeaderMock.mockImplementation((id: bigint) => {
      if (id === 2n) return Promise.reject(new Error('offline'))
      if (id === 3n) return Promise.reject(new SdkError('lookup', 'not indexed', { code: 'campaign-not-indexed' }))
      return Promise.resolve(header(id))
    })
    fetchMyLeavesMock.mockImplementation((id: bigint) => {
      if (id === 3n) return Promise.reject(new Error('offline'))
      return Promise.resolve([{ position: 0, amount: PLEDGE_AMOUNT, txidHex: 'aa' }])
    })
    render(<MyPledges onSelectCampaign={() => {}} onBack={() => {}} />)

    expect(await screen.findByText('CARD_1')).toBeInTheDocument()
    expect(screen.getByText('CARD_4')).toBeInTheDocument()
    expect(screen.queryByText('CARD_2')).not.toBeInTheDocument()
    expect(screen.queryByText('CARD_3')).not.toBeInTheDocument()
    expect(screen.getByText('2 campaigns could not be read.')).toBeInTheDocument()
    expect(logReadErrorMock).toHaveBeenCalledWith('pledges-campaign', expect.any(Error), 2n)
    expect(logReadErrorMock).toHaveBeenCalledWith('pledges-campaign', expect.any(Error), 3n)
  })

  it('names a single campaign that could not be read', async () => {
    enumerateCampaignsMock.mockResolvedValue(new Set([1n, 2n]))
    fetchCampaignHeaderMock.mockImplementation((id: bigint) =>
      id === 2n ? Promise.reject(new Error('offline')) : Promise.resolve(header(id)),
    )
    fetchMyLeavesMock.mockResolvedValue([{ position: 0, amount: PLEDGE_AMOUNT, txidHex: 'aa' }])
    render(<MyPledges onSelectCampaign={() => {}} onBack={() => {}} />)

    expect(await screen.findByText('CARD_1')).toBeInTheDocument()
    expect(await screen.findByText('1 campaign could not be read.')).toBeInTheDocument()
  })

  it('shows only the failure notice when every campaign read fails', async () => {
    enumerateCampaignsMock.mockResolvedValue(new Set([1n, 2n]))
    fetchCampaignHeaderMock.mockRejectedValue(new Error('offline'))
    render(<MyPledges onSelectCampaign={() => {}} onBack={() => {}} />)

    expect(await screen.findByText('2 campaigns could not be read.')).toBeInTheDocument()
    expect(screen.queryByText(/No live pledges yet/u)).not.toBeInTheDocument()
  })

  it('renders an error state when the scan fails', async () => {
    enumerateCampaignsMock.mockRejectedValue(new Error('offline'))
    render(<MyPledges onSelectCampaign={() => {}} onBack={() => {}} />)

    expect(await screen.findByText(/Failed to load your pledges/u)).toBeInTheDocument()
    expect(logReadErrorMock).toHaveBeenCalledWith('pledges-load', expect.any(Error))
  })

  it('keeps the loading state while the first replays are still running', async () => {
    enumerateCampaignsMock.mockResolvedValue(new Set([1n, 2n]))
    fetchCampaignHeaderMock.mockResolvedValue(header(1n))
    let resolveLeaves: ((value: { position: number; amount: bigint; txidHex: string }[]) => void) | undefined
    fetchMyLeavesMock.mockImplementation((id: bigint) => {
      if (id === 1n) {
        return new Promise<{ position: number; amount: bigint; txidHex: string }[]>((resolve) => {
          resolveLeaves = resolve
        })
      }
      return Promise.resolve([])
    })
    render(<MyPledges onSelectCampaign={() => {}} onBack={() => {}} />)

    expect(await screen.findByRole('status')).toHaveTextContent('Loading your pledges…')

    required(resolveLeaves, 'leaves were not requested')([{ position: 0, amount: PLEDGE_AMOUNT, txidHex: 'aa' }])
    expect(await screen.findByText('CARD_1')).toBeInTheDocument()
    expect(screen.queryByText(/Loading your pledges/u)).not.toBeInTheDocument()
  })

  it('opens a campaign from its card', async () => {
    enumerateCampaignsMock.mockResolvedValue(new Set([1n]))
    fetchCampaignHeaderMock.mockResolvedValue(header(1n))
    fetchMyLeavesMock.mockResolvedValue([{ position: 0, amount: PLEDGE_AMOUNT, txidHex: 'aa' }])
    const onSelectCampaign = vi.fn<(id: bigint) => void>()
    const user = userEvent.setup()
    render(<MyPledges onSelectCampaign={onSelectCampaign} onBack={() => {}} />)

    await user.click(await screen.findByText('CARD_1'))
    expect(onSelectCampaign).toHaveBeenCalledWith(1n)
  })

  it('does not update state when unmounted before the scan resolves', async () => {
    let resolveEnumerate: ((value: Set<bigint>) => void) | undefined
    enumerateCampaignsMock.mockReturnValue(
      new Promise<Set<bigint>>((resolve) => {
        resolveEnumerate = resolve
      }),
    )
    const { unmount } = render(<MyPledges onSelectCampaign={() => {}} onBack={() => {}} />)
    // Let the effect reach the scan before unmounting.
    await new Promise((r) => {
      setTimeout(r, 0)
    })
    unmount()

    resolveEnumerate?.(new Set([1n]))
    await new Promise((r) => {
      setTimeout(r, 0)
    })
    expect(fetchCampaignHeaderMock).not.toHaveBeenCalled()
  })

  it('does not update state when unmounted before the scan rejects', async () => {
    let rejectEnumerate: ((reason: unknown) => void) | undefined
    enumerateCampaignsMock.mockReturnValue(
      new Promise<Set<bigint>>((_, reject) => {
        rejectEnumerate = reject
      }),
    )
    const { unmount } = render(<MyPledges onSelectCampaign={() => {}} onBack={() => {}} />)
    await new Promise((r) => {
      setTimeout(r, 0)
    })
    unmount()

    await new Promise((r) => {
      setTimeout(r, 0)
    })
    rejectEnumerate?.(new Error('offline'))
    expect(screen.queryByText(/Failed to load your pledges/u)).not.toBeInTheDocument()
  })

  it('does not merge results when unmounted mid-scan', async () => {
    enumerateCampaignsMock.mockResolvedValue(new Set([1n]))
    fetchCampaignHeaderMock.mockResolvedValue(header(1n))
    let resolveLeaves: ((value: { position: number; amount: bigint; txidHex: string }[]) => void) | undefined
    fetchMyLeavesMock.mockReturnValue(
      new Promise<{ position: number; amount: bigint; txidHex: string }[]>((resolve) => {
        resolveLeaves = resolve
      }),
    )
    const { unmount } = render(<MyPledges onSelectCampaign={() => {}} onBack={() => {}} />)
    await waitFor(() => {
      expect(fetchMyLeavesMock).toHaveBeenCalledWith(1n, 'ADDRESS', { vaultFallback: false })
    })
    unmount()

    required(resolveLeaves, 'leaves were not requested')([{ position: 0, amount: PLEDGE_AMOUNT, txidHex: 'aa' }])
    await new Promise((r) => {
      setTimeout(r, 0)
    })
  })

  it('does not update the failure count when unmounted before a campaign read rejects', async () => {
    enumerateCampaignsMock.mockResolvedValue(new Set([1n]))
    let rejectHeader: ((reason?: unknown) => void) | undefined
    fetchCampaignHeaderMock.mockReturnValue(
      new Promise<CampaignHeader>((_, reject) => {
        rejectHeader = reject
      }),
    )
    const { unmount } = render(<MyPledges onSelectCampaign={() => {}} onBack={() => {}} />)
    await waitFor(() => {
      expect(fetchCampaignHeaderMock).toHaveBeenCalledWith(1n)
    })
    unmount()

    rejectHeader?.(new Error('offline'))
    await waitFor(() => {
      expect(logReadErrorMock).toHaveBeenCalledWith('pledges-campaign', expect.any(Error), 1n)
    })
  })
})

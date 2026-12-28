import { SECONDS_PER_DAY, VAULT_BOX_STATUS_FAILED_HEX } from '@kasakame/constants'
import { SdkError } from '@kasakame/sdk'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchChainTimestamp } from '../../../lib/algorand'
import type * as Backend from '../../../lib/backend'
import { fetchCatalogCampaign, fetchPublicDisplayName, syncCatalogCampaign } from '../../../lib/backend'
import type { CampaignStatus, CampaignViewModel } from '../../../lib/campaign'
import { clearCachedCampaigns, fetchCampaign, getCachedCampaigns, setCachedCampaigns } from '../../../lib/campaign'
import type { logDebug } from '../../../lib/log'
import { logError, logReadError } from '../../../lib/log'
import type { WriteConfirmation } from '../../../lib/transaction'
import {
  cancelPledge,
  claim,
  deleteCampaign,
  fetchMyLeaves,
  fetchVaultBoxOrUndefined,
  fetchVaultConfig,
  refund,
} from '../../../lib/transaction'
import { required } from '../../../test/required'
import type { WalletManagerMock } from '../../../test/wallet'
import { mockWallet } from '../../../test/wallet'
import CampaignDetail from './CampaignDetail'

const getCampaignMock = vi.mocked(fetchCampaign)
const fetchCatalogCampaignMock = vi.mocked(fetchCatalogCampaign)
const fetchPublicDisplayNameMock = vi.mocked(fetchPublicDisplayName)

vi.mock('../../../lib/backend', async (importOriginal) => {
  const actual = await importOriginal<typeof Backend>()
  return {
    ...actual,
    fetchCatalogCampaign: vi.fn<typeof fetchCatalogCampaign>(),
    fetchPublicDisplayName: vi.fn<typeof fetchPublicDisplayName>(),
    syncCatalogCampaign: vi.fn<typeof syncCatalogCampaign>(),
  }
})

const VAULT_BOX_STATUS_FAILED = Number.parseInt(VAULT_BOX_STATUS_FAILED_HEX, 16)
const APP_ID = 42n

function campaignNotFound(): SdkError {
  return new SdkError('lookup', 'campaign not found', { code: 'campaign-not-found' })
}

vi.mock('../../../lib/campaign', async () => {
  const actual = await vi.importActual('../../../lib/campaign')
  return {
    ...actual,
    fetchCampaign: vi.fn<typeof fetchCampaign>(),
  }
})

const claimMock = vi.mocked(claim)
const refundMock = vi.mocked(refund)
const cancelPledgeMock = vi.mocked(cancelPledge)
const deleteCampaignMock = vi.mocked(deleteCampaign)
const fetchMyLeavesMock = vi.mocked(fetchMyLeaves)
const fetchVaultBoxOrUndefinedMock = vi.mocked(fetchVaultBoxOrUndefined)
const fetchVaultConfigMock = vi.mocked(fetchVaultConfig)

vi.mock('../../../lib/transaction', async () => {
  const actual: { refundWindowEndsAt: (settledAt: bigint, window: bigint) => bigint } = await vi.importActual('../../../lib/transaction')
  return {
    claim: vi.fn<typeof claim>(),
    refund: vi.fn<typeof refund>(),
    cancelPledge: vi.fn<typeof cancelPledge>(),
    deleteCampaign: vi.fn<typeof deleteCampaign>(),
    fetchMyLeaves: vi.fn<typeof fetchMyLeaves>(),
    fetchVaultBoxOrUndefined: vi.fn<typeof fetchVaultBoxOrUndefined>(),
    fetchVaultConfig: vi.fn<typeof fetchVaultConfig>(),
    refundWindowEndsAt: actual.refundWindowEndsAt,
  }
})

const logErrorMock = vi.mocked(logError)
const logReadErrorMock = vi.mocked(logReadError)
const syncCatalogCampaignMock = vi.mocked(syncCatalogCampaign)

vi.mock('../../../lib/log', () => ({
  logDebug: vi.fn<typeof logDebug>(),
  logError: vi.fn<typeof logError>(),
  logReadError: vi.fn<typeof logReadError>(),
}))

const useWalletMock = mockWallet()
const disconnectMock = vi.fn<() => Promise<void>>()

const fetchChainTimestampMock = vi.mocked(fetchChainTimestamp)

vi.mock('../../../lib/algorand', () => ({
  fetchChainTimestamp: vi.fn<typeof fetchChainTimestamp>(),
}))

vi.mock('@txnlab/use-wallet-react', () => ({
  useWallet: () => useWalletMock(),
}))

const { getWalletManagerMock } = vi.hoisted(() => ({ getWalletManagerMock: vi.fn<() => WalletManagerMock>() }))

vi.mock('../../../lib/wallets', async () => {
  const actual: { disconnectQuietly: (wallet: unknown) => Promise<void> } = await vi.importActual('../../../lib/wallets')
  return {
    disconnectQuietly: actual.disconnectQuietly,
    loadWalletManager: () => Promise.resolve(getWalletManagerMock()),
  }
})

const { onPledgedRef } = vi.hoisted(() => ({ onPledgedRef: { current: undefined as (() => void) | undefined } }))

vi.mock('./PledgeForm', () => ({
  default: ({ onPledged }: { onPledged: () => void }) => {
    onPledgedRef.current = onPledged
    return (
      <button type="button" onClick={onPledged}>
        PLEDGE_FORM
      </button>
    )
  },
}))

function vaultConfig(window: bigint, sweepTarget: string) {
  // The local SDK adds `registryAppId`; the published package omits it, and a non-fresh object is assignable to both.
  return { registryAppId: 0n, window, sweepTarget }
}

const nowSeconds = BigInt(Math.floor(Date.now() / 1000))

function viewModel(
  status: CampaignStatus,
  overrides: {
    creator?: string
    title?: string
    metadataUri?: string
    myPledgeMicroAlgos?: bigint | undefined
    goalMicroAlgos?: bigint
    raisedMicroAlgos?: bigint
    claimed?: boolean
    startsAtSeconds?: bigint
    hardCapMicroAlgos?: bigint
    remainingCapacityMicroAlgos?: bigint
  } = {},
): CampaignViewModel {
  return {
    id: APP_ID,
    creator: overrides.creator ?? 'CREATOR',
    title: overrides.title ?? '',
    metadataUri: overrides.metadataUri ?? '',
    goalMicroAlgos: overrides.goalMicroAlgos ?? 10_000_000n,
    raisedMicroAlgos: overrides.raisedMicroAlgos ?? 10_000_000n,
    deadlineSeconds: nowSeconds + 86_400n,
    ...(overrides.startsAtSeconds === undefined ? {} : { startsAtSeconds: overrides.startsAtSeconds }),
    ...(overrides.hardCapMicroAlgos === undefined ? {} : { hardCapMicroAlgos: overrides.hardCapMicroAlgos }),
    ...(overrides.remainingCapacityMicroAlgos === undefined ? {} : { remainingCapacityMicroAlgos: overrides.remainingCapacityMicroAlgos }),
    status,
    claimed: overrides.claimed ?? false,
    myPledgeMicroAlgos: overrides.myPledgeMicroAlgos,
  }
}

describe('CampaignDetail', () => {
  afterEach(() => {
    document.title = 'kasakame'
  })

  beforeEach(() => {
    vi.clearAllMocks()
    clearCachedCampaigns()
    fetchCatalogCampaignMock.mockResolvedValue(undefined)
    fetchPublicDisplayNameMock.mockResolvedValue(null)
    syncCatalogCampaignMock.mockResolvedValue(undefined)
    disconnectMock.mockResolvedValue(undefined)
    getWalletManagerMock.mockReturnValue({ getWallet: () => undefined })
    useWalletMock.mockReturnValue({ activeAddress: 'ADDRESS', activeWallet: { disconnect: disconnectMock }, transactionSigner: {} })
    fetchChainTimestampMock.mockResolvedValue(1_000_000_000n)
    fetchMyLeavesMock.mockResolvedValue([])
    fetchVaultBoxOrUndefinedMock.mockResolvedValue(undefined)
    fetchVaultConfigMock.mockResolvedValue(vaultConfig(730n * BigInt(SECONDS_PER_DAY), 'TARGET'))
    claimMock.mockResolvedValue({ txIds: ['CLAIMTX'], confirmedRound: 99n })
    refundMock.mockResolvedValue({ txIds: ['REFUNDTX'], confirmedRound: 99n })
    cancelPledgeMock.mockResolvedValue({ txIds: ['CANCELTX'], confirmedRound: 99n })
    deleteCampaignMock.mockResolvedValue({ txIds: ['DELETETX'], confirmedRound: 99n })
  })

  it('shows a loading state initially', () => {
    getCampaignMock.mockReturnValue(new Promise(() => {}))
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)
    expect(screen.getByRole('heading', { level: 1, name: 'Campaign details' })).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent('Loading campaign…')
    expect(document.title).toBe('Campaign details · kasakame')
  })

  it('loads detail summary and metadata from the backend catalog', async () => {
    fetchCatalogCampaignMock.mockResolvedValue({
      campaign: viewModel('open', { title: 'Catalog title', metadataUri: 'ipfs://QmCatalog' }),
      metadata: { description: 'Catalog story', category: 'books', image: 'ipfs://QmCover' },
    })
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    expect(await screen.findByText('Catalog title')).toBeInTheDocument()
    expect(document.title).toBe('Catalog title · kasakame')
    expect(screen.getByText('Catalog story')).toBeInTheDocument()
    expect(screen.getByText('Category: books')).toBeInTheDocument()
    expect(screen.getByAltText('Catalog title')).toHaveAttribute('src', 'https://green-cooperative-koi-991.mypinata.cloud/ipfs/QmCover')
    expect(fetchCatalogCampaignMock).toHaveBeenCalledWith(APP_ID)
    expect(getCampaignMock).not.toHaveBeenCalled()
  })

  it('falls back to on-chain detail when the catalog is unavailable', async () => {
    getCampaignMock.mockResolvedValue(viewModel('open', { title: 'Chain title' }))
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    expect(await screen.findByText('Chain title')).toBeInTheDocument()
    expect(fetchCatalogCampaignMock).toHaveBeenCalledWith(APP_ID)
    expect(getCampaignMock).toHaveBeenCalledWith(APP_ID, 1_000_000_000n)
  })

  it('refreshes from chain state after a pledge even when the catalog is available', async () => {
    fetchCatalogCampaignMock.mockResolvedValue({
      campaign: viewModel('open', { title: 'Catalog title' }),
      metadata: null,
    })
    getCampaignMock.mockResolvedValue(viewModel('open', { title: 'Chain title' }))
    const user = userEvent.setup()
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    expect(await screen.findByText('Catalog title')).toBeInTheDocument()
    await user.click(screen.getByText('PLEDGE_FORM'))
    await waitFor(() => {
      expect(getCampaignMock).toHaveBeenCalledOnce()
    })
    expect(await screen.findByText('Chain title')).toBeInTheDocument()
    expect(fetchCatalogCampaignMock).toHaveBeenCalledOnce()
  })

  it('paints a cached campaign instantly without loading', () => {
    setCachedCampaigns({ campaigns: [viewModel('open')], nowSeconds: 1_000_000_000n })
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    expect(screen.getByRole('heading', { level: 1, name: 'Campaign #42' })).toBeInTheDocument()
    expect(screen.queryByText(/Loading campaign/u)).not.toBeInTheDocument()
  })

  it('loads catalog metadata in the background for a cached campaign', async () => {
    setCachedCampaigns({ campaigns: [viewModel('open')], nowSeconds: 1_000_000_000n })
    getCampaignMock.mockResolvedValue(viewModel('open'))
    fetchCatalogCampaignMock.mockResolvedValue({
      campaign: viewModel('open'),
      metadata: { description: 'Catalog story', category: 'books' },
    })
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    expect(screen.getByText('Campaign #42')).toBeInTheDocument()
    expect(await screen.findByText('Catalog story')).toBeInTheDocument()
    expect(screen.getByText('Category: books')).toBeInTheDocument()
    expect(getCampaignMock).toHaveBeenCalledWith(APP_ID, 1_000_000_000n)
  })

  it('ignores catalog metadata that arrives after switching campaigns', async () => {
    setCachedCampaigns({ campaigns: [viewModel('open')], nowSeconds: 1_000_000_000n })
    getCampaignMock.mockResolvedValue(viewModel('open'))
    let resolveCatalog: ((value: Awaited<ReturnType<typeof fetchCatalogCampaign>>) => void) | undefined
    fetchCatalogCampaignMock
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveCatalog = resolve
        }),
      )
      .mockResolvedValueOnce(undefined)
    const { rerender } = render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)
    expect(screen.getByText('Campaign #42')).toBeInTheDocument()

    rerender(<CampaignDetail appId={43n} onBack={() => {}} onConnectWallet={() => {}} />)
    expect(await screen.findByText('Campaign #42')).toBeInTheDocument()
    await act(async () => {
      required(
        resolveCatalog,
        'catalog read was not requested',
      )({
        campaign: viewModel('open', { title: 'Second campaign' }),
        metadata: { description: 'Stale catalog' },
      })
      await Promise.resolve()
    })
    expect(screen.queryByText('Stale catalog')).not.toBeInTheDocument()
  })

  it('derives the viewer pledge total from the single leaf read', async () => {
    getCampaignMock.mockResolvedValue(viewModel('open'))
    fetchMyLeavesMock.mockResolvedValue([{ position: 0, amount: 250_000n, txidHex: 'aa' }])
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    expect(await screen.findByText('0.25 ALGO')).toBeInTheDocument()
    expect(getCampaignMock).toHaveBeenCalledWith(APP_ID, 1_000_000_000n)
    expect(fetchMyLeavesMock).toHaveBeenCalledWith(APP_ID, 'ADDRESS', { vaultFallback: false })
  })

  it('loads normally when the cache misses the campaign', async () => {
    setCachedCampaigns({ campaigns: [viewModel('open')], nowSeconds: 1_000_000_000n })
    let resolveLoad: ((value: CampaignViewModel) => void) | undefined
    getCampaignMock.mockReturnValue(
      new Promise<CampaignViewModel>((resolve) => {
        resolveLoad = resolve
      }),
    )
    render(<CampaignDetail appId={43n} onBack={() => {}} onConnectWallet={() => {}} />)

    expect(screen.getByText(/Loading campaign/u)).toBeInTheDocument()
    required(resolveLoad, 'campaign was not requested')(viewModel('open'))
    expect(await screen.findByText('Campaign #42')).toBeInTheDocument()
  })

  it('resets the view when the campaign id changes', async () => {
    getCampaignMock.mockResolvedValue(viewModel('open'))
    const { rerender } = render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)
    expect(await screen.findByText('Campaign #42')).toBeInTheDocument()

    getCampaignMock.mockReturnValue(new Promise(() => {}))
    rerender(<CampaignDetail appId={43n} onBack={() => {}} onConnectWallet={() => {}} />)

    expect(await screen.findByText(/Loading campaign/u)).toBeInTheDocument()
    expect(screen.queryByText('Campaign #42')).not.toBeInTheDocument()
  })

  it('ignores a refund window read for a campaign the user already left', async () => {
    getCampaignMock.mockResolvedValue(viewModel('failed'))
    let resolveFirstBox: ((value: Awaited<ReturnType<typeof fetchVaultBoxOrUndefined>>) => void) | undefined
    fetchVaultBoxOrUndefinedMock.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveFirstBox = resolve
      }),
    )
    const { rerender } = render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    // The second campaign is unsettled; only a leaked first-campaign read could show a settled end date.
    getCampaignMock.mockResolvedValue({ ...viewModel('failed'), id: 43n, title: 'Second campaign' })
    fetchVaultBoxOrUndefinedMock.mockResolvedValueOnce({ status: 1, settledAt: 0n, paidIn: 0n, paidOut: 0n })
    rerender(<CampaignDetail appId={43n} onBack={() => {}} onConnectWallet={() => {}} />)
    expect(await screen.findByText('Second campaign')).toBeInTheDocument()

    await act(async () => {
      required(
        resolveFirstBox,
        'first vault box was not requested',
      )({
        status: VAULT_BOX_STATUS_FAILED,
        settledAt: 100n,
        paidIn: 0n,
        paidOut: 0n,
      })
      await Promise.resolve()
    })
    expect(screen.queryByText(/Refunds are open until/u)).not.toBeInTheDocument()
  })

  it('ignores a slow read for a campaign the user already left', async () => {
    let resolveFirst: ((value: CampaignViewModel) => void) | undefined
    getCampaignMock.mockReturnValueOnce(
      new Promise<CampaignViewModel>((resolve) => {
        resolveFirst = resolve
      }),
    )
    const { rerender } = render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    getCampaignMock.mockResolvedValueOnce({ ...viewModel('open'), id: 43n, title: 'Second campaign' })
    rerender(<CampaignDetail appId={43n} onBack={() => {}} onConnectWallet={() => {}} />)
    expect(await screen.findByText('Second campaign')).toBeInTheDocument()

    await act(async () => {
      required(resolveFirst, 'first campaign was not requested')(viewModel('open'))
      await Promise.resolve()
    })
    expect(screen.queryByText('Campaign #42')).not.toBeInTheDocument()
    expect(screen.getByText('Second campaign')).toBeInTheDocument()
  })

  it('ignores a failed read for a campaign the user already left', async () => {
    let rejectFirst: ((reason: unknown) => void) | undefined
    getCampaignMock.mockReturnValueOnce(
      new Promise<CampaignViewModel>((_, reject) => {
        rejectFirst = reject
      }),
    )
    const { rerender } = render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    getCampaignMock.mockResolvedValueOnce({ ...viewModel('open'), id: 43n, title: 'Second campaign' })
    rerender(<CampaignDetail appId={43n} onBack={() => {}} onConnectWallet={() => {}} />)
    expect(await screen.findByText('Second campaign')).toBeInTheDocument()

    await act(async () => {
      required(rejectFirst, 'first campaign was not requested')(new Error('boom'))
      await Promise.resolve()
    })
    expect(screen.queryByText(/Failed to load campaign/u)).not.toBeInTheDocument()
    expect(screen.getByText('Second campaign')).toBeInTheDocument()
    expect(logReadErrorMock).not.toHaveBeenCalledWith('detail-load', expect.anything(), expect.anything())
  })

  it('keeps the newer refresh when an older one lands late', async () => {
    getCampaignMock.mockResolvedValueOnce(viewModel('open', { title: 'Initial' }))
    const user = userEvent.setup()
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)
    await screen.findByText('Initial')

    let resolveFirst: ((value: CampaignViewModel) => void) | undefined
    getCampaignMock.mockReturnValueOnce(
      new Promise<CampaignViewModel>((resolve) => {
        resolveFirst = resolve
      }),
    )
    await user.click(screen.getByText('PLEDGE_FORM'))
    getCampaignMock.mockResolvedValueOnce(viewModel('open', { title: 'Newer' }))
    await user.click(screen.getByText('PLEDGE_FORM'))
    expect(await screen.findByText('Newer')).toBeInTheDocument()

    await act(async () => {
      required(resolveFirst, 'first refresh was not requested')(viewModel('open', { title: 'Older' }))
      await Promise.resolve()
    })
    expect(screen.queryByText('Older')).not.toBeInTheDocument()
    expect(screen.getByText('Newer')).toBeInTheDocument()
  })

  it('ignores a failed refresh that lands after a newer one', async () => {
    getCampaignMock.mockResolvedValueOnce(viewModel('open', { title: 'Initial' }))
    const user = userEvent.setup()
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)
    await screen.findByText('Initial')

    let rejectFirst: ((reason: unknown) => void) | undefined
    getCampaignMock.mockReturnValueOnce(
      new Promise<CampaignViewModel>((_, reject) => {
        rejectFirst = reject
      }),
    )
    await user.click(screen.getByText('PLEDGE_FORM'))
    getCampaignMock.mockResolvedValueOnce(viewModel('open', { title: 'Newer' }))
    await user.click(screen.getByText('PLEDGE_FORM'))
    expect(await screen.findByText('Newer')).toBeInTheDocument()

    await act(async () => {
      required(rejectFirst, 'first refresh was not requested')(new Error('boom'))
      await Promise.resolve()
    })
    expect(screen.queryByText(/Could not refresh data/u)).not.toBeInTheDocument()
    expect(screen.getByText('Newer')).toBeInTheDocument()
    expect(logReadErrorMock).not.toHaveBeenCalledWith('detail-spend-refresh', expect.anything(), expect.anything())
  })

  it('drops an action result for a campaign the user already left', async () => {
    getCampaignMock.mockResolvedValue(viewModel('successful', { creator: 'ADDRESS' }))
    let resolveClaim: ((value: WriteConfirmation) => void) | undefined
    claimMock.mockReturnValue(
      new Promise<WriteConfirmation>((resolve) => {
        resolveClaim = resolve
      }),
    )
    const user = userEvent.setup()
    const { rerender } = render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)
    await user.click(await screen.findByText('Claim funds'))

    getCampaignMock.mockResolvedValue({ ...viewModel('open'), id: 43n, title: 'Second campaign' })
    rerender(<CampaignDetail appId={43n} onBack={() => {}} onConnectWallet={() => {}} />)
    expect(await screen.findByText('Second campaign')).toBeInTheDocument()

    await act(async () => {
      required(resolveClaim, 'claim was not submitted')({ txIds: ['CLAIMTX'], confirmedRound: 99n })
      await Promise.resolve()
    })
    expect(screen.queryByText('Claim submitted!')).not.toBeInTheDocument()
    expect(screen.queryByText(/Confirmed in round/u)).not.toBeInTheDocument()
    expect(screen.getByText('Second campaign')).toBeInTheDocument()
  })

  it('drops an action failure for a campaign the user already left', async () => {
    getCampaignMock.mockResolvedValue(viewModel('successful', { creator: 'ADDRESS' }))
    let rejectClaim: ((reason: unknown) => void) | undefined
    claimMock.mockReturnValue(
      new Promise<WriteConfirmation>((_, reject) => {
        rejectClaim = reject
      }),
    )
    const user = userEvent.setup()
    const { rerender } = render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)
    await user.click(await screen.findByText('Claim funds'))

    getCampaignMock.mockResolvedValue({ ...viewModel('open'), id: 43n, title: 'Second campaign' })
    rerender(<CampaignDetail appId={43n} onBack={() => {}} onConnectWallet={() => {}} />)
    expect(await screen.findByText('Second campaign')).toBeInTheDocument()

    await act(async () => {
      required(rejectClaim, 'claim was not submitted')(new Error('boom'))
      await Promise.resolve()
    })
    expect(screen.queryByText(/Transaction failed/u)).not.toBeInTheDocument()
    expect(screen.getByText('Second campaign')).toBeInTheDocument()
  })

  it('keeps the new campaign busy when a previous campaign action settles', async () => {
    getCampaignMock.mockResolvedValueOnce(viewModel('successful', { creator: 'ADDRESS' }))
    let resolveFirst: ((value: WriteConfirmation) => void) | undefined
    claimMock
      .mockReturnValueOnce(
        new Promise<WriteConfirmation>((resolve) => {
          resolveFirst = resolve
        }),
      )
      .mockReturnValueOnce(new Promise<WriteConfirmation>(() => {}))
    const user = userEvent.setup()
    const { rerender } = render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)
    await user.click(await screen.findByText('Claim funds'))

    getCampaignMock.mockResolvedValue({ ...viewModel('successful', { creator: 'ADDRESS' }), id: 43n, title: 'Second campaign' })
    rerender(<CampaignDetail appId={43n} onBack={() => {}} onConnectWallet={() => {}} />)
    expect(await screen.findByText('Second campaign')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Claim funds' }))
    expect(await screen.findByRole('button', { name: 'Claiming…' })).toBeDisabled()

    await act(async () => {
      required(resolveFirst, 'first claim was not submitted')({ txIds: ['CLAIMTX'], confirmedRound: 99n })
      await Promise.resolve()
    })
    expect(screen.getByRole('button', { name: 'Claiming…' })).toBeDisabled()
    expect(screen.queryByText('Claim submitted!')).not.toBeInTheDocument()
  })

  it('keeps a new action busy after returning to the same campaign', async () => {
    getCampaignMock.mockResolvedValue(viewModel('successful', { creator: 'ADDRESS' }))
    let resolveFirst: ((value: WriteConfirmation) => void) | undefined
    claimMock
      .mockReturnValueOnce(
        new Promise<WriteConfirmation>((resolve) => {
          resolveFirst = resolve
        }),
      )
      .mockReturnValueOnce(new Promise<WriteConfirmation>(() => {}))
    const user = userEvent.setup()
    const { rerender } = render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)
    await user.click(await screen.findByText('Claim funds'))

    getCampaignMock.mockResolvedValue({ ...viewModel('successful', { creator: 'ADDRESS' }), id: 43n, title: 'Second campaign' })
    rerender(<CampaignDetail appId={43n} onBack={() => {}} onConnectWallet={() => {}} />)
    expect(await screen.findByText('Second campaign')).toBeInTheDocument()

    getCampaignMock.mockResolvedValue(viewModel('successful', { creator: 'ADDRESS' }))
    rerender(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)
    await user.click(await screen.findByRole('button', { name: 'Claim funds' }))
    expect(await screen.findByRole('button', { name: 'Claiming…' })).toBeDisabled()

    await act(async () => {
      required(resolveFirst, 'first claim was not submitted')({ txIds: ['CLAIMTX'], confirmedRound: 99n })
      await Promise.resolve()
    })
    expect(screen.getByRole('button', { name: 'Claiming…' })).toBeDisabled()
    expect(screen.queryByText('Claim submitted!')).not.toBeInTheDocument()
  })

  it('drops a refresh started for a campaign the user already left', async () => {
    getCampaignMock.mockResolvedValueOnce(viewModel('open', { title: 'First campaign' }))
    const { rerender } = render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)
    await screen.findByText('First campaign')
    const lateRefresh = required(onPledgedRef.current, 'pledge form was not rendered')

    getCampaignMock.mockResolvedValue({ ...viewModel('open'), id: 43n, title: 'Second campaign' })
    rerender(<CampaignDetail appId={43n} onBack={() => {}} onConnectWallet={() => {}} />)
    expect(await screen.findByText('Second campaign')).toBeInTheDocument()

    getCampaignMock.mockResolvedValueOnce(viewModel('open', { title: 'Stale campaign' }))
    await act(async () => {
      lateRefresh()
      await Promise.resolve()
    })
    expect(screen.queryByText('Stale campaign')).not.toBeInTheDocument()
    expect(screen.getByText('Second campaign')).toBeInTheDocument()
  })

  it('renders the campaign once loaded', async () => {
    getCampaignMock.mockResolvedValue(viewModel('open'))
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    expect(await screen.findByText('Campaign #42')).toBeInTheDocument()
  })

  it('shows the scheduled state on detail', async () => {
    getCampaignMock.mockResolvedValue(viewModel('open', { startsAtSeconds: 1_000_000_000n + 3_600n }))
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    expect(await screen.findByText('scheduled')).toBeInTheDocument()
    expect(screen.getByText('Starts')).toBeInTheDocument()
    expect(screen.getByText('Starts in')).toBeInTheDocument()
    expect(screen.getByText('1h 0m')).toBeInTheDocument()
  })

  it('shows the Max Goal and remaining capacity on detail', async () => {
    getCampaignMock.mockResolvedValue(
      viewModel('open', {
        raisedMicroAlgos: 15_000_000n,
        hardCapMicroAlgos: 20_000_000n,
        remainingCapacityMicroAlgos: 5_000_000n,
      }),
    )
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    expect(await screen.findByText('Max Goal')).toBeInTheDocument()
    expect(screen.getByText('20 ALGO')).toBeInTheDocument()
    expect(screen.getByText('Remaining capacity')).toBeInTheDocument()
    expect(screen.getByText('5 ALGO')).toBeInTheDocument()
  })

  it('renders a zero percent when the goal is zero', async () => {
    getCampaignMock.mockResolvedValue(viewModel('open', { goalMicroAlgos: 0n, raisedMicroAlgos: 5_000_000n }))
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    await screen.findByText('Campaign #42')
    expect(screen.getByText(/ALGO raised of/u)).toBeInTheDocument()
  })

  it('renders without pledges when the leaves lookup fails', async () => {
    getCampaignMock.mockResolvedValue(viewModel('open'))
    fetchMyLeavesMock.mockRejectedValue(new Error('offline'))
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    expect(await screen.findByText('Campaign #42')).toBeInTheDocument()
    expect(screen.getByText('PLEDGE_FORM')).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent('Could not load your pledges.')
    expect(screen.getByRole('alert')).toHaveClass('text-danger')
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
    expect(logReadErrorMock).toHaveBeenCalledWith('detail-leaves', expect.any(Error), APP_ID)
  })

  it('retries a failed leaves read', async () => {
    getCampaignMock.mockResolvedValue(viewModel('failed', { myPledgeMicroAlgos: 1_000_000n }))
    fetchMyLeavesMock
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce([{ position: 0, amount: 1_000_000n, txidHex: 'aa' }])
    const user = userEvent.setup()
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    expect(await screen.findByText('Could not load your pledges.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Retry' }))

    expect(await screen.findByText('Refund my pledge')).toBeInTheDocument()
    expect(screen.queryByText('Could not load your pledges.')).not.toBeInTheDocument()
  })

  it('keeps the refund buttons when a later leaves read fails', async () => {
    getCampaignMock.mockResolvedValue(viewModel('failed', { myPledgeMicroAlgos: 1_000_000n }))
    fetchMyLeavesMock
      .mockResolvedValueOnce([{ position: 0, amount: 1_000_000n, txidHex: 'aa' }])
      .mockRejectedValueOnce(new Error('offline'))
    const user = userEvent.setup()
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    expect(await screen.findByText('Refund my pledge')).toBeInTheDocument()
    await user.click(screen.getByText('Refund my pledge'))

    expect(await screen.findByText('Could not load your pledges.')).toBeInTheDocument()
    expect(screen.getByText('Refund my pledge')).toBeInTheDocument()
    expect(logReadErrorMock).toHaveBeenCalledWith('detail-leaves', expect.any(Error), APP_ID)
  })

  it('shows the refund window banner for settled failed campaigns', async () => {
    getCampaignMock.mockResolvedValue(viewModel('failed'))
    fetchVaultBoxOrUndefinedMock.mockResolvedValue({ status: VAULT_BOX_STATUS_FAILED, settledAt: 100n, paidIn: 0n, paidOut: 0n })
    fetchVaultConfigMock.mockResolvedValue(vaultConfig(45n * BigInt(SECONDS_PER_DAY), 'TARGET'))
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    expect(await screen.findByText(/Refunds are open until/u)).toBeInTheDocument()
    expect(screen.getByText(/refund window: 45 days; protocol minimum: 30 days/u)).toBeInTheDocument()
    expect(screen.getByText(/TARGET/u)).toBeInTheDocument()
  })

  it('shows the pledge form when open and connected', async () => {
    getCampaignMock.mockResolvedValue(viewModel('open'))
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    expect(await screen.findByText('PLEDGE_FORM')).toBeInTheDocument()
  })

  it('reloads the campaign after a pledge', async () => {
    getCampaignMock.mockResolvedValue(viewModel('open'))
    const user = userEvent.setup()
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    await user.click(await screen.findByText('PLEDGE_FORM'))
    await waitFor(() => {
      expect(getCampaignMock).toHaveBeenCalledTimes(2)
    })
  })

  it('offers to connect a wallet to pledge when disconnected', async () => {
    useWalletMock.mockReturnValue({ activeAddress: null })
    getCampaignMock.mockResolvedValue(viewModel('open'))
    const onConnectWallet = vi.fn<() => void>()
    const user = userEvent.setup()
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={onConnectWallet} />)

    expect(await screen.findByText('Campaign #42')).toBeInTheDocument()
    expect(document.title).toBe('Campaign #42 · kasakame')
    expect(screen.getByText('Connect your wallet to pledge to this campaign.')).toBeInTheDocument()
    expect(screen.queryByText('PLEDGE_FORM')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Connect wallet' }))
    expect(onConnectWallet).toHaveBeenCalledOnce()
  })

  it('hides spend actions when the wallet has no signer (dead session)', async () => {
    useWalletMock.mockReturnValue({ activeAddress: 'ADDRESS', activeWallet: { disconnect: disconnectMock }, transactionSigner: undefined })
    getCampaignMock.mockResolvedValue(viewModel('failed', { myPledgeMicroAlgos: 1_000_000n }))
    fetchMyLeavesMock.mockResolvedValue([{ position: 0, amount: 1_000_000n, txidHex: 'aa' }])
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    await screen.findByText('Campaign #42')
    expect(screen.queryByText('Refund my pledge')).not.toBeInTheDocument()
  })

  it('hides the refund window banner when the box lookup fails', async () => {
    getCampaignMock.mockResolvedValue(viewModel('failed'))
    fetchVaultBoxOrUndefinedMock.mockRejectedValue(new Error('offline'))
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    await screen.findByText('Campaign #42')
    expect(screen.queryByText(/Refunds are open until/u)).not.toBeInTheDocument()
    const alert = screen.getByRole('alert')
    expect(alert).toHaveTextContent('Could not load the refund window. Some refund details may be unavailable.')
    expect(alert).toHaveClass('text-danger')
    expect(logReadErrorMock).toHaveBeenCalledWith('detail-vault-box', expect.any(Error), APP_ID)
  })

  it('hides the refund window banner when the config lookup fails', async () => {
    getCampaignMock.mockResolvedValue(viewModel('failed'))
    fetchVaultBoxOrUndefinedMock.mockResolvedValue({ status: VAULT_BOX_STATUS_FAILED, settledAt: 100n, paidIn: 0n, paidOut: 0n })
    fetchVaultConfigMock.mockRejectedValue(new Error('offline'))
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    await screen.findByText('Campaign #42')
    expect(screen.queryByText(/Refunds are open until/u)).not.toBeInTheDocument()
    expect(screen.getByText('Could not load the refund window. Some refund details may be unavailable.')).toBeInTheDocument()
    expect(logReadErrorMock).toHaveBeenCalledWith('detail-vault-config', expect.any(Error), APP_ID)
  })

  it('shows the unsettled refund window for an open vault box on a failed campaign', async () => {
    getCampaignMock.mockResolvedValue(viewModel('failed'))
    fetchVaultBoxOrUndefinedMock.mockResolvedValue({ status: 1, settledAt: 100n, paidIn: 0n, paidOut: 0n })
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    await screen.findByText('Campaign #42')
    expect(await screen.findByText(/Refund window: 730 days from settlement \(protocol minimum: 30 days\)/u)).toBeInTheDocument()
    expect(screen.getByText(/TARGET/u)).toBeInTheDocument()
    expect(screen.queryByText(/Refunds are open until/u)).not.toBeInTheDocument()
  })

  it('shows the unsettled refund window when a failed box has no settle time', async () => {
    getCampaignMock.mockResolvedValue(viewModel('failed'))
    fetchVaultBoxOrUndefinedMock.mockResolvedValue({ status: VAULT_BOX_STATUS_FAILED, settledAt: 0n, paidIn: 0n, paidOut: 0n })
    fetchVaultConfigMock.mockResolvedValue(vaultConfig(45n * BigInt(SECONDS_PER_DAY), 'TARGET'))
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    await screen.findByText('Campaign #42')
    expect(await screen.findByText(/Refund window: 45 days from settlement/u)).toBeInTheDocument()
    expect(screen.queryByText(/Refunds are open until/u)).not.toBeInTheDocument()
  })

  it('shows the creator profile display name when available', async () => {
    getCampaignMock.mockResolvedValue(viewModel('open', { creator: 'ADDRESS' }))
    fetchPublicDisplayNameMock.mockResolvedValue('Kyogre Fan')
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    const link = await screen.findByRole('link', { name: 'Kyogre Fan (opens in a new tab)' })
    expect(link).toHaveAttribute('href', 'https://lora.algokit.io/localnet/account/ADDRESS/')
    expect(fetchPublicDisplayNameMock).toHaveBeenCalledWith('ADDRESS')
  })

  it('keeps the refund window banner when a later window read fails', async () => {
    setCachedCampaigns({ campaigns: [viewModel('failed')], nowSeconds: 1_000_000_000n })
    getCampaignMock.mockResolvedValue(viewModel('failed'))
    fetchVaultBoxOrUndefinedMock.mockResolvedValue({ status: VAULT_BOX_STATUS_FAILED, settledAt: 100n, paidIn: 0n, paidOut: 0n })
    fetchVaultConfigMock.mockResolvedValue(vaultConfig(200n, 'TARGET'))
    const { rerender } = render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    expect(await screen.findByText(/Refunds are open until/u)).toBeInTheDocument()
    fetchVaultBoxOrUndefinedMock.mockRejectedValue(new Error('offline'))
    useWalletMock.mockReturnValue({ activeAddress: 'OTHER', activeWallet: { disconnect: disconnectMock }, transactionSigner: {} })
    rerender(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    await waitFor(() => {
      expect(getCampaignMock).toHaveBeenCalledTimes(2)
      expect(logReadErrorMock).toHaveBeenCalledWith('detail-window-refresh', expect.any(Error), APP_ID)
    })
    expect(screen.getByText(/Refunds are open until/u)).toBeInTheDocument()
    expect(screen.getByText('Could not load the refund window. Some refund details may be unavailable.')).toBeInTheDocument()
  })

  it('ignores a stale background window read', async () => {
    setCachedCampaigns({ campaigns: [viewModel('failed')], nowSeconds: 1_000_000_000n })
    getCampaignMock.mockResolvedValue(viewModel('failed'))
    let resolveFirstBox: ((value: Awaited<ReturnType<typeof fetchVaultBoxOrUndefined>>) => void) | undefined
    fetchVaultBoxOrUndefinedMock
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveFirstBox = resolve
        }),
      )
      .mockResolvedValue({ status: VAULT_BOX_STATUS_FAILED, settledAt: 100n, paidIn: 0n, paidOut: 0n })
    fetchVaultConfigMock.mockResolvedValue(vaultConfig(200n, 'TARGET'))
    const { rerender } = render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    useWalletMock.mockReturnValue({ activeAddress: 'OTHER', activeWallet: { disconnect: disconnectMock }, transactionSigner: {} })
    rerender(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)
    expect(await screen.findByText(/Refunds are open until/u)).toBeInTheDocument()

    await act(async () => {
      required(resolveFirstBox, 'first vault box was not requested')({ status: 1, settledAt: 0n, paidIn: 0n, paidOut: 0n })
      await Promise.resolve()
    })
    expect(screen.getByText(/Refunds are open until/u)).toBeInTheDocument()
  })

  it('loads the refund window when a cached open campaign refreshes as failed', async () => {
    setCachedCampaigns({ campaigns: [viewModel('open')], nowSeconds: 1_000_000_000n })
    getCampaignMock.mockResolvedValue(viewModel('failed'))
    fetchVaultBoxOrUndefinedMock.mockResolvedValue({ status: VAULT_BOX_STATUS_FAILED, settledAt: 100n, paidIn: 0n, paidOut: 0n })
    fetchVaultConfigMock.mockResolvedValue(vaultConfig(730n * BigInt(SECONDS_PER_DAY), 'TARGET'))
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    expect(await screen.findByText(/Refunds are open until/u)).toBeInTheDocument()
  })

  it('hides the pledge form when the viewer is the creator', async () => {
    getCampaignMock.mockResolvedValue(viewModel('open', { creator: 'ADDRESS' }))
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    await screen.findByText('Campaign #42')
    expect(screen.queryByText('PLEDGE_FORM')).not.toBeInTheDocument()
  })

  it('shows a claim button when funded and the viewer is the creator', async () => {
    getCampaignMock.mockResolvedValue(viewModel('successful', { creator: 'ADDRESS' }))
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    expect(await screen.findByText('Claim funds')).toBeInTheDocument()
  })

  it('hides the claim button and shows delete once the creator has claimed', async () => {
    getCampaignMock.mockResolvedValue(viewModel('successful', { creator: 'ADDRESS', claimed: true }))
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    await screen.findByText('Campaign #42')
    expect(screen.queryByText('Claim funds')).not.toBeInTheDocument()
    expect(screen.getByText('Delete campaign')).toBeInTheDocument()
  })

  it('hides the claim button when the viewer is not the creator', async () => {
    getCampaignMock.mockResolvedValue(viewModel('successful', { creator: 'SOMEONEELSE' }))
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    await screen.findByText('Campaign #42')
    expect(screen.queryByText('Claim funds')).not.toBeInTheDocument()
  })

  it('hides the refund button when the viewer has not pledged', async () => {
    getCampaignMock.mockResolvedValue(viewModel('failed', { myPledgeMicroAlgos: undefined }))
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    await screen.findByText('Campaign #42')
    expect(screen.queryByText('Refund my pledge')).not.toBeInTheDocument()
  })

  it('shows a cancel pledge button when open and the viewer has pledged', async () => {
    getCampaignMock.mockResolvedValue(viewModel('open', { myPledgeMicroAlgos: 1_000_000n }))
    fetchMyLeavesMock.mockResolvedValue([{ position: 0, amount: 1_000_000n, txidHex: 'aa' }])
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    expect(await screen.findByText('Cancel pledge')).toBeInTheDocument()
  })

  it('hides the cancel pledge button when the viewer has not pledged', async () => {
    getCampaignMock.mockResolvedValue(viewModel('open', { myPledgeMicroAlgos: undefined }))
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    await screen.findByText('Campaign #42')
    expect(screen.queryByText('Cancel my pledge')).not.toBeInTheDocument()
  })

  it('hides the cancel pledge button when the campaign is not open', async () => {
    getCampaignMock.mockResolvedValue(viewModel('failed', { myPledgeMicroAlgos: 1_000_000n }))
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    await screen.findByText('Campaign #42')
    expect(screen.queryByText('Cancel my pledge')).not.toBeInTheDocument()
  })

  it('shows an error when the campaign is missing', async () => {
    getCampaignMock.mockRejectedValue(campaignNotFound())
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    expect(await screen.findByText(/Campaign not found/u)).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Campaign details' })).toBeInTheDocument()
  })

  it('calls claim when the claim button is clicked', async () => {
    getCampaignMock.mockResolvedValue(viewModel('successful', { creator: 'ADDRESS' }))
    claimMock.mockResolvedValue({ txIds: ['CLAIMTX'], confirmedRound: 99n })
    const user = userEvent.setup()
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    await user.click(await screen.findByText('Claim funds'))
    expect(claimMock).toHaveBeenCalledWith(APP_ID, { address: 'ADDRESS', signer: {} })
    expect(syncCatalogCampaignMock).toHaveBeenCalledWith(APP_ID)
    expect(await screen.findByText(/Confirmed in round 99/u)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'View transaction (opens in a new tab)' })).toHaveAttribute(
      'href',
      'https://lora.algokit.io/localnet/tx/CLAIMTX',
    )
  })

  it('calls refund with the leaf when the refund button is clicked', async () => {
    getCampaignMock.mockResolvedValue(viewModel('failed', { myPledgeMicroAlgos: 1_000_000n }))
    fetchMyLeavesMock.mockResolvedValue([{ position: 2, amount: 400_000n, txidHex: 'bb' }])
    refundMock.mockResolvedValue({ txIds: ['REFUNDTX'], confirmedRound: 99n })
    const user = userEvent.setup()
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    await user.click(await screen.findByText('Refund my pledge'))
    expect(refundMock).toHaveBeenCalledWith(APP_ID, { address: 'ADDRESS', signer: {} }, { position: 2, amount: 400_000n, txidHex: 'bb' })
    expect(syncCatalogCampaignMock).toHaveBeenCalledWith(APP_ID)
  })

  it('calls cancelPledge with the leaf when the cancel pledge button is clicked', async () => {
    getCampaignMock.mockResolvedValue(viewModel('open', { myPledgeMicroAlgos: 1_000_000n }))
    fetchMyLeavesMock.mockResolvedValue([{ position: 0, amount: 1_000_000n, txidHex: 'aa' }])
    cancelPledgeMock.mockResolvedValue({ txIds: ['CANCELTX'], confirmedRound: 99n })
    const user = userEvent.setup()
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    await user.click(await screen.findByText('Cancel pledge'))
    expect(cancelPledgeMock).toHaveBeenCalledWith(
      APP_ID,
      { address: 'ADDRESS', signer: {} },
      { position: 0, amount: 1_000_000n, txidHex: 'aa' },
    )
    expect(syncCatalogCampaignMock).toHaveBeenCalledWith(APP_ID)
  })

  it('shows an error when claim fails', async () => {
    getCampaignMock.mockResolvedValue(viewModel('successful', { creator: 'ADDRESS' }))
    claimMock.mockRejectedValue(new Error('boom'))
    const user = userEvent.setup()
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    await user.click(await screen.findByText('Claim funds'))
    expect(await screen.findByText(/Transaction failed/u)).toBeInTheDocument()
    expect(syncCatalogCampaignMock).not.toHaveBeenCalled()
  })

  it('reports a rejection plainly and logs the failure', async () => {
    getCampaignMock.mockResolvedValue(viewModel('successful', { creator: 'ADDRESS' }))
    claimMock.mockRejectedValue(new Error('Transaction rejected by user'))
    const user = userEvent.setup()
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    await user.click(await screen.findByText('Claim funds'))
    expect(await screen.findByText(/Transaction rejected in your wallet/u)).toBeInTheDocument()
    expect(logErrorMock).toHaveBeenCalledWith('transaction', expect.any(Error))
  })

  it('suggests reconnecting when the wallet session is dead', async () => {
    getCampaignMock.mockResolvedValue(viewModel('successful', { creator: 'ADDRESS' }))
    claimMock.mockRejectedValue(new Error('PeraWalletConnect was not initialized correctly.'))
    const user = userEvent.setup()
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    await user.click(await screen.findByText('Claim funds'))
    expect(await screen.findByText(/Connect your wallet again/u)).toBeInTheDocument()
    expect(disconnectMock).toHaveBeenCalledOnce()
  })

  it('fails fast without sending when the bridge is already dead', async () => {
    getCampaignMock.mockResolvedValue(viewModel('successful', { creator: 'ADDRESS' }))
    getWalletManagerMock.mockReturnValue({
      getWallet: () => ({ resumeSession: () => Promise.reject(new Error('No accounts found!')) }),
    })
    claimMock.mockResolvedValue({ txIds: ['CLAIMTX'], confirmedRound: 99n })
    const user = userEvent.setup()
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    await user.click(await screen.findByText('Claim funds'))
    expect(await screen.findByText(/Connect your wallet again/u)).toBeInTheDocument()
    expect(claimMock).not.toHaveBeenCalled()
  })

  it('resets the delete confirmation when the campaign changes', async () => {
    getCampaignMock.mockResolvedValue(viewModel('failed', { creator: 'ADDRESS' }))
    const user = userEvent.setup()
    const { rerender } = render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)
    await user.click(await screen.findByText('Delete campaign'))
    expect(screen.getByText('Confirm delete')).toBeInTheDocument()

    const second = { ...viewModel('failed', { creator: 'ADDRESS' }), id: 43n, title: 'Second campaign' }
    setCachedCampaigns({ campaigns: [second], nowSeconds: 1_000_000_000n })
    getCampaignMock.mockResolvedValue(second)
    rerender(<CampaignDetail appId={43n} onBack={() => {}} onConnectWallet={() => {}} />)

    expect(await screen.findByText('Second campaign')).toBeInTheDocument()
    expect(screen.queryByText('Confirm delete')).not.toBeInTheDocument()
    expect(screen.getByText('Delete campaign')).toBeInTheDocument()
  })

  it('routes a deleted campaign to the deleted view', async () => {
    getCampaignMock.mockResolvedValue({
      id: APP_ID,
      creator: 'CREATOR',
      title: 'Sunk costs',
      metadataUri: '',
      goalMicroAlgos: 10_000_000n,
      raisedMicroAlgos: 1_000_000n,
      deadlineSeconds: 999_999_999n,
      status: 'failed',
      claimed: false,
      deleted: true,
    } satisfies CampaignViewModel)
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    expect(await screen.findByRole('heading', { level: 1, name: 'Sunk costs has been deleted' })).toBeInTheDocument()
  })

  it('shows the refund window notice on a deleted campaign', async () => {
    getCampaignMock.mockResolvedValue({
      id: APP_ID,
      creator: 'CREATOR',
      title: 'Sunk costs',
      metadataUri: '',
      goalMicroAlgos: 10_000_000n,
      raisedMicroAlgos: 1_000_000n,
      deadlineSeconds: 999_999_999n,
      status: 'failed',
      claimed: false,
      deleted: true,
    } satisfies CampaignViewModel)
    fetchVaultBoxOrUndefinedMock.mockRejectedValue(new Error('offline'))
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    expect(await screen.findByText('Sunk costs has been deleted')).toBeInTheDocument()
    expect(screen.getByText('Could not load the refund window. Some refund details may be unavailable.')).toBeInTheDocument()
  })

  it('shows and retries the leaves error on a deleted campaign', async () => {
    getCampaignMock.mockResolvedValue({
      id: APP_ID,
      creator: 'CREATOR',
      title: 'Sunk costs',
      metadataUri: '',
      goalMicroAlgos: 10_000_000n,
      raisedMicroAlgos: 1_000_000n,
      deadlineSeconds: 999_999_999n,
      status: 'failed',
      claimed: false,
      deleted: true,
    } satisfies CampaignViewModel)
    fetchMyLeavesMock.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([])
    const user = userEvent.setup()
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    expect(await screen.findByText('Could not load your pledges.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => {
      expect(screen.queryByText('Could not load your pledges.')).not.toBeInTheDocument()
    })
  })

  it('navigates back after a successful delete', async () => {
    getCampaignMock.mockResolvedValue(viewModel('failed', { creator: 'ADDRESS' }))
    deleteCampaignMock.mockResolvedValue({ txIds: ['DELETETX'] })
    setCachedCampaigns({ campaigns: [viewModel('failed', { creator: 'ADDRESS' })], nowSeconds: 1_000_000_000n })
    const onBack = vi.fn<() => void>()
    const user = userEvent.setup()
    render(<CampaignDetail appId={APP_ID} onBack={onBack} onConnectWallet={() => {}} />)

    await user.click(await screen.findByText('Delete campaign'))
    await user.click(screen.getByText('Confirm delete'))
    expect(deleteCampaignMock).toHaveBeenCalled()
    expect(syncCatalogCampaignMock).toHaveBeenCalledWith(APP_ID)
    expect(await screen.findByText(/Confirmed ·/u)).toBeInTheDocument()
    await waitFor(() => {
      expect(onBack).toHaveBeenCalled()
    })
    expect(getCachedCampaigns()).toBeUndefined()
  })

  it('waits for the catalog sync before navigating back after a delete', async () => {
    getCampaignMock.mockResolvedValue(viewModel('failed', { creator: 'ADDRESS' }))
    let resolveSync: (() => void) | undefined
    syncCatalogCampaignMock.mockReturnValue(
      new Promise<void>((resolve) => {
        resolveSync = resolve
      }),
    )
    const onBack = vi.fn<() => void>()
    const user = userEvent.setup()
    render(<CampaignDetail appId={APP_ID} onBack={onBack} onConnectWallet={() => {}} />)

    await user.click(await screen.findByText('Delete campaign'))
    await user.click(screen.getByText('Confirm delete'))
    expect(syncCatalogCampaignMock).toHaveBeenCalledWith(APP_ID)
    expect(await screen.findByText(/Confirmed in round 99/u)).toBeInTheDocument()
    expect(onBack).not.toHaveBeenCalled()

    await act(async () => {
      required(resolveSync, 'catalog sync was not requested')()
      await Promise.resolve()
    })
    await waitFor(() => {
      expect(onBack).toHaveBeenCalled()
    })
  })

  it('navigates back after a delete when the catalog sync fails', async () => {
    getCampaignMock.mockResolvedValue(viewModel('failed', { creator: 'ADDRESS' }))
    syncCatalogCampaignMock.mockRejectedValueOnce(new Error('sync failed'))
    const onBack = vi.fn<() => void>()
    const user = userEvent.setup()
    render(<CampaignDetail appId={APP_ID} onBack={onBack} onConnectWallet={() => {}} />)

    await user.click(await screen.findByText('Delete campaign'))
    await user.click(screen.getByText('Confirm delete'))
    await waitFor(() => {
      expect(onBack).toHaveBeenCalled()
    })
    expect(screen.getByText('Campaign deleted!')).toBeInTheDocument()
  })

  it('does not navigate back when the campaign changes while the delete sync is pending', async () => {
    getCampaignMock.mockResolvedValue(viewModel('failed', { creator: 'ADDRESS' }))
    let resolveSync: (() => void) | undefined
    syncCatalogCampaignMock.mockReturnValue(
      new Promise<void>((resolve) => {
        resolveSync = resolve
      }),
    )
    const onBack = vi.fn<() => void>()
    const user = userEvent.setup()
    const { rerender } = render(<CampaignDetail appId={APP_ID} onBack={onBack} onConnectWallet={() => {}} />)

    await user.click(await screen.findByText('Delete campaign'))
    await user.click(screen.getByText('Confirm delete'))
    getCampaignMock.mockResolvedValue({ ...viewModel('open'), id: 43n, title: 'Second campaign' })
    rerender(<CampaignDetail appId={43n} onBack={onBack} onConnectWallet={() => {}} />)
    expect(await screen.findByText('Second campaign')).toBeInTheDocument()

    await act(async () => {
      required(resolveSync, 'catalog sync was not requested')()
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(onBack).not.toHaveBeenCalled()
  })

  it('does not navigate back when unmounted while the delete is signing', async () => {
    getCampaignMock.mockResolvedValue(viewModel('failed', { creator: 'ADDRESS' }))
    let resolveDelete: ((value: WriteConfirmation) => void) | undefined
    deleteCampaignMock.mockReturnValue(
      new Promise<WriteConfirmation>((resolve) => {
        resolveDelete = resolve
      }),
    )
    const onBack = vi.fn<() => void>()
    const user = userEvent.setup()
    const { unmount } = render(<CampaignDetail appId={APP_ID} onBack={onBack} onConnectWallet={() => {}} />)

    await user.click(await screen.findByText('Delete campaign'))
    await user.click(screen.getByText('Confirm delete'))
    unmount()
    await act(async () => {
      required(resolveDelete, 'delete was not submitted')({ txIds: ['DELETETX'] })
      await Promise.resolve()
    })
    expect(onBack).not.toHaveBeenCalled()
  })

  it('shows an error when the indexer fetch throws', async () => {
    getCampaignMock.mockRejectedValue(new Error('boom'))
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(/Failed to load campaign/u)
    expect(alert).toHaveClass('text-danger')
    expect(logReadErrorMock).toHaveBeenCalledWith('detail-load', expect.any(Error), APP_ID)
  })

  it('hides the delete button for a successful campaign that has not been claimed', async () => {
    getCampaignMock.mockResolvedValue(viewModel('successful', { creator: 'ADDRESS' }))
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    await screen.findByText('Campaign #42')
    expect(screen.queryByText('Delete campaign')).not.toBeInTheDocument()
  })

  it('hides the delete button for non-creators and open campaigns with pledges', async () => {
    getCampaignMock.mockResolvedValue(viewModel('open', { raisedMicroAlgos: 5_000_000n }))
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    await screen.findByText('Campaign #42')
    expect(screen.queryByText('Delete campaign')).not.toBeInTheDocument()
  })

  it('shows a delete button for the creator on an abandoned (pledge-less) open campaign', async () => {
    getCampaignMock.mockResolvedValue(viewModel('open', { creator: 'ADDRESS', raisedMicroAlgos: 0n }))
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    expect(await screen.findByText('Delete campaign')).toBeInTheDocument()
  })

  it('calls deleteCampaign when the delete button is clicked', async () => {
    getCampaignMock.mockResolvedValue(viewModel('failed', { creator: 'ADDRESS' }))
    deleteCampaignMock.mockResolvedValue({ txIds: ['DELETETX'], confirmedRound: 99n })
    const user = userEvent.setup()
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    await user.click(await screen.findByText('Delete campaign'))
    expect(deleteCampaignMock).not.toHaveBeenCalled()
    await user.click(screen.getByText('Confirm delete'))
    expect(deleteCampaignMock).toHaveBeenCalledWith(APP_ID, { address: 'ADDRESS', signer: {} })
  })

  it('shows the locked return and refund window before deleting', async () => {
    getCampaignMock.mockResolvedValue(viewModel('failed', { creator: 'ADDRESS' }))
    fetchVaultBoxOrUndefinedMock.mockResolvedValue({ status: VAULT_BOX_STATUS_FAILED, settledAt: 100n, paidIn: 0n, paidOut: 0n })
    fetchVaultConfigMock.mockResolvedValue(vaultConfig(200n, 'TARGET'))
    const user = userEvent.setup()
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    await user.click(await screen.findByText('Delete campaign'))
    expect(screen.getByText(/~0\.55 ALGO locked/u)).toBeInTheDocument()
    expect(screen.getByText(/refund from the vault until/u)).toBeInTheDocument()
  })

  it('keeps the campaign when the confirmation is dismissed', async () => {
    getCampaignMock.mockResolvedValue(viewModel('failed', { creator: 'ADDRESS' }))
    const user = userEvent.setup()
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    await user.click(await screen.findByText('Delete campaign'))
    await user.click(screen.getByText('Keep campaign'))
    expect(screen.getByText('Delete campaign')).toBeInTheDocument()
    expect(deleteCampaignMock).not.toHaveBeenCalled()
  })

  it('stays on the page when the wallet rejects the delete', async () => {
    getCampaignMock.mockResolvedValue(viewModel('failed', { creator: 'ADDRESS' }))
    deleteCampaignMock.mockRejectedValue(new Error('Transaction rejected by user'))
    const onBack = vi.fn<() => void>()
    const user = userEvent.setup()
    render(<CampaignDetail appId={APP_ID} onBack={onBack} onConnectWallet={() => {}} />)

    await user.click(await screen.findByText('Delete campaign'))
    await user.click(screen.getByText('Confirm delete'))
    expect(await screen.findByText(/Transaction rejected in your wallet/u)).toBeInTheDocument()
    expect(onBack).not.toHaveBeenCalled()
  })

  it('stays on the page when the delete fails after sending', async () => {
    getCampaignMock.mockResolvedValue(viewModel('failed', { creator: 'ADDRESS' }))
    deleteCampaignMock.mockRejectedValue(new Error('boom'))
    const onBack = vi.fn<() => void>()
    const user = userEvent.setup()
    render(<CampaignDetail appId={APP_ID} onBack={onBack} onConnectWallet={() => {}} />)

    await user.click(await screen.findByText('Delete campaign'))
    await user.click(screen.getByText('Confirm delete'))
    expect(await screen.findByText(/Transaction failed/u)).toBeInTheDocument()
    expect(onBack).not.toHaveBeenCalled()
  })

  it('does not mention refunds when deleting a claimed campaign', async () => {
    getCampaignMock.mockResolvedValue(viewModel('successful', { creator: 'ADDRESS', claimed: true }))
    const user = userEvent.setup()
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    await user.click(await screen.findByText('Delete campaign'))
    expect(screen.getByText(/~0\.55 ALGO locked/u)).toBeInTheDocument()
    expect(screen.queryByText(/refund from the vault/u)).not.toBeInTheDocument()
  })

  it('keeps old data when the campaign vanishes before refresh', async () => {
    getCampaignMock.mockResolvedValue(viewModel('successful', { creator: 'ADDRESS' }))
    claimMock.mockResolvedValue({ txIds: [] })
    const user = userEvent.setup()
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    await screen.findByText('Claim funds')
    getCampaignMock.mockRejectedValue(campaignNotFound())
    await user.click(screen.getByText('Claim funds'))
    expect(screen.getByText('Campaign #42')).toBeInTheDocument()
  })

  it('keeps old data with a message when post-action refresh fails', async () => {
    getCampaignMock.mockResolvedValue(viewModel('successful', { creator: 'ADDRESS' }))
    claimMock.mockResolvedValue({ txIds: [] })
    const user = userEvent.setup()
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    await screen.findByText('Claim funds')
    getCampaignMock.mockRejectedValue(new Error('boom'))
    await user.click(screen.getByText('Claim funds'))
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(/Could not refresh data/u)
    expect(alert).toHaveClass('text-danger')
    expect(screen.getByText('Campaign #42')).toBeInTheDocument()
    expect(logReadErrorMock).toHaveBeenCalledWith('detail-spend-refresh', expect.any(Error), APP_ID)
  })

  it('shows a success message after a successful claim', async () => {
    getCampaignMock.mockResolvedValue(viewModel('successful', { creator: 'ADDRESS' }))
    claimMock.mockResolvedValue({ txIds: ['CLAIMTX'], confirmedRound: 99n })
    const user = userEvent.setup()
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    await user.click(await screen.findByText('Claim funds'))
    expect(await screen.findByText('Claim submitted!')).toBeInTheDocument()
  })

  it('shows an error when refund fails', async () => {
    getCampaignMock.mockResolvedValue(viewModel('failed', { myPledgeMicroAlgos: 1_000_000n }))
    fetchMyLeavesMock.mockResolvedValue([{ position: 0, amount: 1_000_000n, txidHex: 'aa' }])
    refundMock.mockRejectedValue(new Error('boom'))
    const user = userEvent.setup()
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    await user.click(await screen.findByText('Refund my pledge'))
    expect(await screen.findByText(/Transaction failed/u)).toBeInTheDocument()
  })

  it('does not render a claim button for an empty creator address', async () => {
    getCampaignMock.mockResolvedValue(viewModel('successful', { creator: '' }))
    render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    await screen.findByText('Campaign #42')
    expect(screen.queryByText('Claim funds')).not.toBeInTheDocument()
  })

  it('updates leaves on wallet switch', async () => {
    getCampaignMock.mockResolvedValue({
      ...viewModel('failed', { creator: 'CREATOR', raisedMicroAlgos: 1_000_000n }),
      deleted: true,
    })
    fetchMyLeavesMock.mockImplementation((_app: unknown, address: string) =>
      Promise.resolve(address === 'ADDRESS' ? [{ position: 0, amount: 1_000_000n, txidHex: 'aa' }] : []),
    )
    const { rerender } = render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)
    expect(await screen.findByText('Refund my pledge')).toBeInTheDocument()

    useWalletMock.mockReturnValue({ activeAddress: 'OTHER', activeWallet: { disconnect: disconnectMock }, transactionSigner: {} })
    rerender(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    await waitFor(() => {
      expect(screen.queryByText('Refund my pledge')).not.toBeInTheDocument()
    })
  })

  it('does not show leaves fetched for a previous wallet', async () => {
    let resolveFirst: ((leaves: { position: number; amount: bigint; txidHex: string }[]) => void) | undefined
    getCampaignMock.mockResolvedValue({
      ...viewModel('failed', { creator: 'CREATOR', raisedMicroAlgos: 1_000_000n }),
      deleted: true,
    })
    fetchMyLeavesMock.mockImplementation((_app: unknown, address: string) => {
      if (address === 'ADDRESS') {
        return new Promise((resolve) => {
          resolveFirst = resolve
        })
      }
      return Promise.resolve([])
    })
    const { rerender } = render(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)

    useWalletMock.mockReturnValue({ activeAddress: 'OTHER', activeWallet: { disconnect: disconnectMock }, transactionSigner: {} })
    rerender(<CampaignDetail appId={APP_ID} onBack={() => {}} onConnectWallet={() => {}} />)
    await screen.findByText('Campaign #42 has been deleted')

    await act(async () => {
      resolveFirst?.([{ position: 0, amount: 1_000_000n, txidHex: 'aa' }])
      await new Promise((resolve) => {
        setTimeout(resolve, 0)
      })
    })
    expect(screen.queryByText('Refund my pledge')).not.toBeInTheDocument()
  })
})

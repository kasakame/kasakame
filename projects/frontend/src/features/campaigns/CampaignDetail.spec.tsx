import { VAULT_BOX_STATUS_FAILED_HEX } from '@kasakame/constants'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchChainTimestamp } from '../../lib/algorand'
import type { CampaignStatus, CampaignViewModel } from '../../lib/campaign'
import { clearCachedCampaigns, getCampaign, setCachedCampaigns } from '../../lib/campaign'
import { logError } from '../../lib/log'
import { cancelPledge, claim, deleteCampaign, fetchMyLeaves, fetchVaultBox, fetchVaultConfig, refund } from '../../lib/transaction'
import { mockFetch } from '../../test/fetch'
import { required } from '../../test/required'
import type { WalletManagerMock } from '../../test/wallet'
import { mockWallet } from '../../test/wallet'
import CampaignDetail from './CampaignDetail'

const getCampaignMock = vi.mocked(getCampaign)

const VAULT_BOX_STATUS_FAILED = Number.parseInt(VAULT_BOX_STATUS_FAILED_HEX, 16)

vi.mock('../../lib/campaign', async () => {
  const actual = await vi.importActual('../../lib/campaign')
  return {
    ...actual,
    getCampaign: vi.fn<typeof getCampaign>(),
  }
})

const claimMock = vi.mocked(claim)
const refundMock = vi.mocked(refund)
const cancelPledgeMock = vi.mocked(cancelPledge)
const deleteCampaignMock = vi.mocked(deleteCampaign)
const fetchMyLeavesMock = vi.mocked(fetchMyLeaves)
const fetchVaultBoxMock = vi.mocked(fetchVaultBox)
const fetchVaultConfigMock = vi.mocked(fetchVaultConfig)

vi.mock('../../lib/transaction', async () => {
  const actual: {
    disconnectQuietly: (wallet: unknown) => Promise<void>
    refundWindowEndsAt: (settledAt: bigint, window: bigint) => bigint
  } = await vi.importActual('../../lib/transaction')
  return {
    claim: vi.fn<typeof claim>(),
    refund: vi.fn<typeof refund>(),
    cancelPledge: vi.fn<typeof cancelPledge>(),
    deleteCampaign: vi.fn<typeof deleteCampaign>(),
    fetchMyLeaves: vi.fn<typeof fetchMyLeaves>(),
    fetchVaultBox: vi.fn<typeof fetchVaultBox>(),
    fetchVaultConfig: vi.fn<typeof fetchVaultConfig>(),
    refundWindowEndsAt: actual.refundWindowEndsAt,
    disconnectQuietly: actual.disconnectQuietly,
  }
})

const logErrorMock = vi.mocked(logError)

vi.mock('../../lib/log', () => ({
  logError: vi.fn<typeof logError>(),
}))

const useWalletMock = mockWallet()
const disconnectMock = vi.fn<() => Promise<void>>()

const fetchChainTimestampMock = vi.mocked(fetchChainTimestamp)

vi.mock('../../lib/algorand', () => ({
  fetchChainTimestamp: vi.fn<typeof fetchChainTimestamp>(),
}))

vi.mock('@txnlab/use-wallet-react', () => ({
  useWallet: () => useWalletMock(),
}))

const { getWalletManagerMock } = vi.hoisted(() => ({ getWalletManagerMock: vi.fn<() => WalletManagerMock>() }))

vi.mock('../../lib/wallets', () => ({
  getWalletManager: () => getWalletManagerMock(),
}))

vi.mock('./PledgeForm', () => ({
  default: ({ onPledged }: { onPledged: () => void }) => <button onClick={onPledged}>PLEDGE_FORM</button>,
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
  } = {},
): CampaignViewModel {
  return {
    id: 42n,
    creator: overrides.creator ?? 'CREATOR',
    title: overrides.title ?? '',
    metadataUri: overrides.metadataUri ?? '',
    goalMicroAlgos: overrides.goalMicroAlgos ?? 10_000_000n,
    raisedMicroAlgos: overrides.raisedMicroAlgos ?? 10_000_000n,
    deadlineSeconds: nowSeconds + 86_400n,
    status,
    claimed: overrides.claimed ?? false,
    myPledgeMicroAlgos: overrides.myPledgeMicroAlgos,
  }
}

describe('CampaignDetail', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    clearCachedCampaigns()
    disconnectMock.mockResolvedValue(undefined)
    getWalletManagerMock.mockReturnValue({ getWallet: () => undefined })
    useWalletMock.mockReturnValue({ activeAddress: 'ADDRESS', activeWallet: { disconnect: disconnectMock }, transactionSigner: {} })
    fetchChainTimestampMock.mockResolvedValue(1_000_000_000n)
    fetchMyLeavesMock.mockResolvedValue([])
    fetchVaultBoxMock.mockResolvedValue(undefined)
    fetchVaultConfigMock.mockRejectedValue(new Error('no vault config'))
    claimMock.mockResolvedValue({ txIds: ['CLAIMTX'], confirmedRound: 99n })
    refundMock.mockResolvedValue({ txIds: ['REFUNDTX'], confirmedRound: 99n })
    cancelPledgeMock.mockResolvedValue({ txIds: ['CANCELTX'], confirmedRound: 99n })
    deleteCampaignMock.mockResolvedValue({ txIds: ['DELETETX'], confirmedRound: 99n })
  })

  it('shows a loading state initially', () => {
    getCampaignMock.mockReturnValue(new Promise(() => {}))
    render(<CampaignDetail appId={42n} onBack={() => {}} />)
    expect(screen.getByText('Loading campaign…')).toBeInTheDocument()
  })

  it('paints a cached campaign instantly without loading', () => {
    setCachedCampaigns({ campaigns: [viewModel('open')], nowSeconds: 1_000_000_000n })
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    expect(screen.getByText('Campaign #42')).toBeInTheDocument()
    expect(screen.queryByText(/Loading campaign/u)).not.toBeInTheDocument()
  })

  it('loads normally when the cache misses the campaign', async () => {
    setCachedCampaigns({ campaigns: [viewModel('open')], nowSeconds: 1_000_000_000n })
    let resolveLoad: ((value: CampaignViewModel) => void) | undefined
    getCampaignMock.mockReturnValue(
      new Promise<CampaignViewModel>((resolve) => {
        resolveLoad = resolve
      }),
    )
    render(<CampaignDetail appId={43n} onBack={() => {}} />)

    expect(screen.getByText(/Loading campaign/u)).toBeInTheDocument()
    required(resolveLoad, 'campaign was not requested')(viewModel('open'))
    expect(await screen.findByText('Campaign #42')).toBeInTheDocument()
  })

  it('renders the campaign once loaded', async () => {
    getCampaignMock.mockResolvedValue(viewModel('open'))
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    expect(await screen.findByText('Campaign #42')).toBeInTheDocument()
  })

  it('renders without pledges when the leaves lookup fails', async () => {
    getCampaignMock.mockResolvedValue(viewModel('open'))
    fetchMyLeavesMock.mockRejectedValue(new Error('offline'))
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    expect(await screen.findByText('Campaign #42')).toBeInTheDocument()
    expect(screen.getByText('PLEDGE_FORM')).toBeInTheDocument()
  })

  it('shows the refund window banner for settled failed campaigns', async () => {
    getCampaignMock.mockResolvedValue(viewModel('failed'))
    fetchVaultBoxMock.mockResolvedValue({ status: VAULT_BOX_STATUS_FAILED, settledAt: 100n, paidIn: 0n, paidOut: 0n })
    fetchVaultConfigMock.mockResolvedValue(vaultConfig(200n, 'TARGET'))
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    expect(await screen.findByText(/Refunds are open until/u)).toBeInTheDocument()
    expect(screen.getByText(/TARGET/u)).toBeInTheDocument()
  })

  it('renders the title when present and the metadata uri when set', async () => {
    getCampaignMock.mockResolvedValue(viewModel('open', { title: 'My first novel', metadataUri: 'ipfs://QmExample' }))
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    expect(await screen.findByText('My first novel')).toBeInTheDocument()
    expect(screen.getByText(/ipfs:\/\/QmExample/u)).toBeInTheDocument()
  })

  it('renders the metadata description and category', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch().mockResolvedValue({
        ok: true,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: () =>
          Promise.resolve({
            description: 'A story',
            category: 'books',
            image: 'https://example.com/cover-which-is-far-too-short-for-gateway-use-anyway.jpg',
          }),
      }),
    )
    try {
      getCampaignMock.mockResolvedValue(
        viewModel('open', { title: 'Novel', metadataUri: 'ipfs://QmYwAPJzv9CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG' }),
      )
      render(<CampaignDetail appId={42n} onBack={() => {}} />)

      expect(await screen.findByText('A story')).toBeInTheDocument()
      expect(screen.getByText(/Category: books/u)).toBeInTheDocument()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('shows the pledge form when open and connected', async () => {
    getCampaignMock.mockResolvedValue(viewModel('open'))
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    expect(await screen.findByText('PLEDGE_FORM')).toBeInTheDocument()
  })

  it('reloads the campaign after a pledge', async () => {
    getCampaignMock.mockResolvedValue(viewModel('open'))
    const user = userEvent.setup()
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    await user.click(await screen.findByText('PLEDGE_FORM'))
    await waitFor(() => {
      expect(getCampaignMock).toHaveBeenCalledTimes(2)
    })
  })

  it('renders without leaves when disconnected', async () => {
    useWalletMock.mockReturnValue({ activeAddress: null })
    getCampaignMock.mockResolvedValue(viewModel('open'))
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    expect(await screen.findByText('Campaign #42')).toBeInTheDocument()
  })

  it('hides spend actions when the wallet has no signer (dead session)', async () => {
    useWalletMock.mockReturnValue({ activeAddress: 'ADDRESS', activeWallet: { disconnect: disconnectMock }, transactionSigner: undefined })
    getCampaignMock.mockResolvedValue(viewModel('failed', { myPledgeMicroAlgos: 1_000_000n }))
    fetchMyLeavesMock.mockResolvedValue([{ position: 0, amount: 1_000_000n, txidHex: 'aa' }])
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    await screen.findByText('Campaign #42')
    expect(screen.queryByText('Refund my pledge')).not.toBeInTheDocument()
  })

  it('hides the refund window banner when the box lookup fails', async () => {
    getCampaignMock.mockResolvedValue(viewModel('failed'))
    fetchVaultBoxMock.mockRejectedValue(new Error('offline'))
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    await screen.findByText('Campaign #42')
    expect(screen.queryByText(/Refunds are open until/u)).not.toBeInTheDocument()
  })

  it('hides the refund window banner when the config lookup fails', async () => {
    getCampaignMock.mockResolvedValue(viewModel('failed'))
    fetchVaultBoxMock.mockResolvedValue({ status: VAULT_BOX_STATUS_FAILED, settledAt: 100n, paidIn: 0n, paidOut: 0n })
    fetchVaultConfigMock.mockRejectedValue(new Error('offline'))
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    await screen.findByText('Campaign #42')
    expect(screen.queryByText(/Refunds are open until/u)).not.toBeInTheDocument()
  })

  it('hides the pledge form when the viewer is the creator', async () => {
    getCampaignMock.mockResolvedValue(viewModel('open', { creator: 'ADDRESS' }))
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    await screen.findByText('Campaign #42')
    expect(screen.queryByText('PLEDGE_FORM')).not.toBeInTheDocument()
  })

  it('shows a claim button when funded and the viewer is the creator', async () => {
    getCampaignMock.mockResolvedValue(viewModel('successful', { creator: 'ADDRESS' }))
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    expect(await screen.findByText('Claim funds')).toBeInTheDocument()
  })

  it('hides the claim button and shows delete once the creator has claimed', async () => {
    getCampaignMock.mockResolvedValue(viewModel('successful', { creator: 'ADDRESS', claimed: true }))
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    await screen.findByText('Campaign #42')
    expect(screen.queryByText('Claim funds')).not.toBeInTheDocument()
    expect(screen.getByText('Delete campaign')).toBeInTheDocument()
  })

  it('hides the claim button when the viewer is not the creator', async () => {
    getCampaignMock.mockResolvedValue(viewModel('successful', { creator: 'SOMEONEELSE' }))
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    await screen.findByText('Campaign #42')
    expect(screen.queryByText('Claim funds')).not.toBeInTheDocument()
  })

  it('shows refund buttons, one per live leaf, when failed and the viewer has pledged', async () => {
    getCampaignMock.mockResolvedValue(viewModel('failed', { myPledgeMicroAlgos: 1_000_000n }))
    fetchMyLeavesMock.mockResolvedValue([
      { position: 0, amount: 600_000n, txidHex: 'aa' },
      { position: 2, amount: 400_000n, txidHex: 'bb' },
    ])
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    expect(await screen.findAllByText('Refund my pledge')).toHaveLength(2)
  })

  it('hides the refund button when the viewer has not pledged', async () => {
    getCampaignMock.mockResolvedValue(viewModel('failed', { myPledgeMicroAlgos: undefined }))
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    await screen.findByText('Campaign #42')
    expect(screen.queryByText('Refund my pledge')).not.toBeInTheDocument()
  })

  it('shows a cancel pledge button when open and the viewer has pledged', async () => {
    getCampaignMock.mockResolvedValue(viewModel('open', { myPledgeMicroAlgos: 1_000_000n }))
    fetchMyLeavesMock.mockResolvedValue([{ position: 0, amount: 1_000_000n, txidHex: 'aa' }])
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    expect(await screen.findByText('Cancel pledge')).toBeInTheDocument()
  })

  it('hides the cancel pledge button when the viewer has not pledged', async () => {
    getCampaignMock.mockResolvedValue(viewModel('open', { myPledgeMicroAlgos: undefined }))
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    await screen.findByText('Campaign #42')
    expect(screen.queryByText('Cancel my pledge')).not.toBeInTheDocument()
  })

  it('hides the cancel pledge button when the campaign is not open', async () => {
    getCampaignMock.mockResolvedValue(viewModel('failed', { myPledgeMicroAlgos: 1_000_000n }))
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    await screen.findByText('Campaign #42')
    expect(screen.queryByText('Cancel my pledge')).not.toBeInTheDocument()
  })

  it('shows an error when the campaign is missing', async () => {
    getCampaignMock.mockResolvedValue(undefined)
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    expect(await screen.findByText(/Campaign not found/u)).toBeInTheDocument()
  })

  it('calls claim when the claim button is clicked', async () => {
    getCampaignMock.mockResolvedValue(viewModel('successful', { creator: 'ADDRESS' }))
    claimMock.mockResolvedValue({ txIds: ['CLAIMTX'], confirmedRound: 99n })
    const user = userEvent.setup()
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    await user.click(await screen.findByText('Claim funds'))
    expect(claimMock).toHaveBeenCalledWith(42n, { address: 'ADDRESS', signer: {} })
    expect(await screen.findByText(/Confirmed in round 99/u)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'View transaction' })).toHaveAttribute('href', 'https://lora.algokit.io/localnet/tx/CLAIMTX')
  })

  it('calls refund with the leaf when the refund button is clicked', async () => {
    getCampaignMock.mockResolvedValue(viewModel('failed', { myPledgeMicroAlgos: 1_000_000n }))
    fetchMyLeavesMock.mockResolvedValue([{ position: 2, amount: 400_000n, txidHex: 'bb' }])
    refundMock.mockResolvedValue({ txIds: ['REFUNDTX'], confirmedRound: 99n })
    const user = userEvent.setup()
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    await user.click(await screen.findByText('Refund my pledge'))
    expect(refundMock).toHaveBeenCalledWith(42n, { address: 'ADDRESS', signer: {} }, { position: 2, amount: 400_000n, txidHex: 'bb' })
  })

  it('calls cancelPledge with the leaf when the cancel pledge button is clicked', async () => {
    getCampaignMock.mockResolvedValue(viewModel('open', { myPledgeMicroAlgos: 1_000_000n }))
    fetchMyLeavesMock.mockResolvedValue([{ position: 0, amount: 1_000_000n, txidHex: 'aa' }])
    cancelPledgeMock.mockResolvedValue({ txIds: ['CANCELTX'], confirmedRound: 99n })
    const user = userEvent.setup()
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    await user.click(await screen.findByText('Cancel pledge'))
    expect(cancelPledgeMock).toHaveBeenCalledWith(
      42n,
      { address: 'ADDRESS', signer: {} },
      { position: 0, amount: 1_000_000n, txidHex: 'aa' },
    )
  })

  it('shows an error when claim fails', async () => {
    getCampaignMock.mockResolvedValue(viewModel('successful', { creator: 'ADDRESS' }))
    claimMock.mockRejectedValue(new Error('boom'))
    const user = userEvent.setup()
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    await user.click(await screen.findByText('Claim funds'))
    expect(await screen.findByText(/Transaction failed/u)).toBeInTheDocument()
  })

  it('reports a rejection plainly and logs the failure', async () => {
    getCampaignMock.mockResolvedValue(viewModel('successful', { creator: 'ADDRESS' }))
    claimMock.mockRejectedValue(new Error('Transaction rejected by user'))
    const user = userEvent.setup()
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    await user.click(await screen.findByText('Claim funds'))
    expect(await screen.findByText(/Transaction rejected in your wallet/u)).toBeInTheDocument()
    expect(logErrorMock).toHaveBeenCalledWith('transaction', expect.any(Error))
  })

  it('suggests reconnecting when the wallet session is dead', async () => {
    getCampaignMock.mockResolvedValue(viewModel('successful', { creator: 'ADDRESS' }))
    claimMock.mockRejectedValue(new Error('PeraWalletConnect was not initialized correctly.'))
    const user = userEvent.setup()
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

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
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    await user.click(await screen.findByText('Claim funds'))
    expect(await screen.findByText(/Connect your wallet again/u)).toBeInTheDocument()
    expect(claimMock).not.toHaveBeenCalled()
  })

  it('shows the refund window banner on settled campaigns', async () => {
    getCampaignMock.mockResolvedValue(viewModel('failed', { myPledgeMicroAlgos: 1_000_000n }))
    fetchMyLeavesMock.mockResolvedValue([{ position: 0, amount: 1_000_000n, txidHex: 'aa' }])
    fetchVaultBoxMock.mockResolvedValue({ paidIn: 1_000_000n, paidOut: 0n, status: VAULT_BOX_STATUS_FAILED, settledAt: 5_000n })
    fetchVaultConfigMock.mockResolvedValue(vaultConfig(3_600n, 'SWEEP'))
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    expect(await screen.findByText(/Refunds are open until/u)).toBeInTheDocument()
  })

  it('shows the deleted state with recovered metadata and vault refunds for live leaves', async () => {
    getCampaignMock.mockResolvedValue({
      id: 42n,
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
    fetchMyLeavesMock.mockResolvedValue([{ position: 3, amount: 1_000_000n, txidHex: 'aa' }])
    fetchVaultBoxMock.mockResolvedValue({ paidIn: 1_000_000n, paidOut: 0n, status: VAULT_BOX_STATUS_FAILED, settledAt: 5_000n })
    fetchVaultConfigMock.mockResolvedValue(vaultConfig(3_600n, 'SWEEP'))
    refundMock.mockResolvedValue({ txIds: ['REFUNDTX'], confirmedRound: 99n })
    const user = userEvent.setup()
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    expect(await screen.findByText('Sunk costs has been deleted')).toBeInTheDocument()
    expect(screen.getByText(/Created by CREATOR/u)).toBeInTheDocument()
    expect(screen.getByText(/1 ALGO in pledges is still unrefunded/u)).toBeInTheDocument()
    expect(screen.getByText(/Refunds are open until/u)).toBeInTheDocument()
    await user.click(await screen.findByText('Refund my pledge'))
    expect(refundMock).toHaveBeenCalledWith(42n, { address: 'ADDRESS', signer: {} }, { position: 3, amount: 1_000_000n, txidHex: 'aa' })
  })

  it('falls back to a bare deleted state when history has no metadata', async () => {
    getCampaignMock.mockResolvedValue({
      id: 42n,
      creator: '',
      title: '',
      metadataUri: '',
      goalMicroAlgos: 0n,
      raisedMicroAlgos: 0n,
      deadlineSeconds: 0n,
      status: 'failed',
      claimed: false,
      deleted: true,
    } satisfies CampaignViewModel)
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    expect(await screen.findByText('Campaign #42 has been deleted')).toBeInTheDocument()
    expect(screen.queryByText(/Created by/u)).not.toBeInTheDocument()
    expect(screen.queryByText(/still unrefunded/u)).not.toBeInTheDocument()
    expect(screen.queryByText(/Refunds are open until/u)).not.toBeInTheDocument()
  })

  it('navigates back after a successful delete', async () => {
    getCampaignMock.mockResolvedValue(viewModel('failed', { creator: 'ADDRESS' }))
    deleteCampaignMock.mockResolvedValue({ txIds: ['DELETETX'] })
    const onBack = vi.fn<() => void>()
    const user = userEvent.setup()
    render(<CampaignDetail appId={42n} onBack={onBack} />)

    await user.click(await screen.findByText('Delete campaign'))
    expect(deleteCampaignMock).toHaveBeenCalled()
    expect(await screen.findByText(/Confirmed ·/u)).toBeInTheDocument()
    expect(onBack).toHaveBeenCalled()
  })

  it('shows an error when the indexer fetch throws', async () => {
    getCampaignMock.mockRejectedValue(new Error('boom'))
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    expect(await screen.findByText(/Failed to load campaign/u)).toBeInTheDocument()
  })

  it('shows a delete button for the creator on a settled campaign', async () => {
    getCampaignMock.mockResolvedValue(viewModel('failed', { creator: 'ADDRESS' }))
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    expect(await screen.findByText('Delete campaign')).toBeInTheDocument()
  })

  it('hides the delete button for a successful campaign that has not been claimed', async () => {
    getCampaignMock.mockResolvedValue(viewModel('successful', { creator: 'ADDRESS' }))
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    await screen.findByText('Campaign #42')
    expect(screen.queryByText('Delete campaign')).not.toBeInTheDocument()
  })

  it('hides the delete button for non-creators and open campaigns with pledges', async () => {
    getCampaignMock.mockResolvedValue(viewModel('open', { raisedMicroAlgos: 5_000_000n }))
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    await screen.findByText('Campaign #42')
    expect(screen.queryByText('Delete campaign')).not.toBeInTheDocument()
  })

  it('shows a delete button for the creator on an abandoned (pledge-less) open campaign', async () => {
    getCampaignMock.mockResolvedValue(viewModel('open', { creator: 'ADDRESS', raisedMicroAlgos: 0n }))
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    expect(await screen.findByText('Delete campaign')).toBeInTheDocument()
  })

  it('calls deleteCampaign when the delete button is clicked', async () => {
    getCampaignMock.mockResolvedValue(viewModel('failed', { creator: 'ADDRESS' }))
    deleteCampaignMock.mockResolvedValue({ txIds: ['DELETETX'], confirmedRound: 99n })
    const user = userEvent.setup()
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    await user.click(await screen.findByText('Delete campaign'))
    expect(deleteCampaignMock).toHaveBeenCalledWith(42n, { address: 'ADDRESS', signer: {} })
  })

  it('renders with a zero-percent progress when the goal is zero', async () => {
    getCampaignMock.mockResolvedValue(viewModel('open', { goalMicroAlgos: 0n, raisedMicroAlgos: 5_000_000n }))
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    await screen.findByText('Campaign #42')
    expect(screen.getByText(/ALGO raised of/u)).toBeInTheDocument()
  })

  it('caps the progress bar at 100% when raised exceeds the goal', async () => {
    getCampaignMock.mockResolvedValue(viewModel('successful', { creator: 'ADDRESS', goalMicroAlgos: 1_000_000n }))
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    await screen.findByText('Campaign #42')
    const fill = screen.getByTestId('progress-fill')
    expect(fill.style.width).toBe('100%')
  })

  it('renders the viewer pledge when one exists', async () => {
    getCampaignMock.mockResolvedValue(viewModel('open', { myPledgeMicroAlgos: 250_000n }))
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    await screen.findByText('Campaign #42')
    expect(screen.getByText(/Your pledge/u)).toBeInTheDocument()
  })

  it('keeps old data when the campaign vanishes before refresh', async () => {
    getCampaignMock.mockResolvedValue(viewModel('successful', { creator: 'ADDRESS' }))
    claimMock.mockResolvedValue({ txIds: [] })
    const user = userEvent.setup()
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    await screen.findByText('Claim funds')
    getCampaignMock.mockResolvedValue(undefined)
    await user.click(screen.getByText('Claim funds'))
    expect(screen.getByText('Campaign #42')).toBeInTheDocument()
  })

  it('keeps old data with a message when post-action refresh fails', async () => {
    getCampaignMock.mockResolvedValue(viewModel('successful', { creator: 'ADDRESS' }))
    claimMock.mockResolvedValue({ txIds: [] })
    const user = userEvent.setup()
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    await screen.findByText('Claim funds')
    getCampaignMock.mockRejectedValue(new Error('boom'))
    await user.click(screen.getByText('Claim funds'))
    expect(await screen.findByText(/Could not refresh data/u)).toBeInTheDocument()
    expect(screen.getByText('Campaign #42')).toBeInTheDocument()
  })

  it('shows a success message after a successful claim', async () => {
    getCampaignMock.mockResolvedValue(viewModel('successful', { creator: 'ADDRESS' }))
    claimMock.mockResolvedValue({ txIds: ['CLAIMTX'], confirmedRound: 99n })
    const user = userEvent.setup()
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    await user.click(await screen.findByText('Claim funds'))
    expect(await screen.findByText('Claim submitted!')).toBeInTheDocument()
  })

  it('shows an error when refund fails', async () => {
    getCampaignMock.mockResolvedValue(viewModel('failed', { myPledgeMicroAlgos: 1_000_000n }))
    fetchMyLeavesMock.mockResolvedValue([{ position: 0, amount: 1_000_000n, txidHex: 'aa' }])
    refundMock.mockRejectedValue(new Error('boom'))
    const user = userEvent.setup()
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

    await user.click(await screen.findByText('Refund my pledge'))
    expect(await screen.findByText(/Transaction failed/u)).toBeInTheDocument()
  })

  it('does not render a claim button for an empty creator address', async () => {
    getCampaignMock.mockResolvedValue(viewModel('successful', { creator: '' }))
    render(<CampaignDetail appId={42n} onBack={() => {}} />)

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
    const { rerender } = render(<CampaignDetail appId={42n} onBack={() => {}} />)
    expect(await screen.findByText('Refund my pledge')).toBeInTheDocument()

    useWalletMock.mockReturnValue({ activeAddress: 'OTHER', activeWallet: { disconnect: disconnectMock }, transactionSigner: {} })
    rerender(<CampaignDetail appId={42n} onBack={() => {}} />)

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
    const { rerender } = render(<CampaignDetail appId={42n} onBack={() => {}} />)

    useWalletMock.mockReturnValue({ activeAddress: 'OTHER', activeWallet: { disconnect: disconnectMock }, transactionSigner: {} })
    rerender(<CampaignDetail appId={42n} onBack={() => {}} />)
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

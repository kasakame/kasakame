import { SECONDS_PER_DAY } from '@kasakame/constants'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ScopeType } from '@txnlab/use-wallet'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchChainTimestamp } from '../../../lib/algorand'
import { clearSession } from '../../../lib/backend'
import { toDateTimeLocal } from '../../../lib/format'
import { logError } from '../../../lib/log'
import { createCampaign, registerCampaign } from '../../../lib/transaction'
import { mockFetch } from '../../../test/fetch'
import { record, required } from '../../../test/required'
import type { WalletSignData } from '../../../test/wallet'
import { mockNetwork, mockWallet } from '../../../test/wallet'
import CreateCampaignForm from './CreateCampaignForm'
import { parseDeadline } from './useCreateCampaign'

const CHAIN_NOW = 1_000_000_020n
const DAY_SECONDS = BigInt(SECONDS_PER_DAY)
const VALID_DEADLINE = CHAIN_NOW + 30n * DAY_SECONDS

const createCampaignMock = vi.mocked(createCampaign)
const registerCampaignMock = vi.mocked(registerCampaign)
const fetchChainTimestampMock = vi.mocked(fetchChainTimestamp)
const logErrorMock = vi.mocked(logError)
const signDataMock = vi.fn<WalletSignData>()

vi.mock('../../../lib/log', () => ({
  logError: vi.fn<typeof logError>(),
}))

vi.mock('../../../lib/transaction', () => ({
  createCampaign: vi.fn<typeof createCampaign>(),
  registerCampaign: vi.fn<typeof registerCampaign>(),
}))

vi.mock('../../../lib/algorand', () => ({
  fetchChainTimestamp: vi.fn<typeof fetchChainTimestamp>(),
}))

const useWalletMock = mockWallet()
const useNetworkMock = mockNetwork()
const disconnectMock = vi.fn<() => Promise<void>>()

vi.mock('@txnlab/use-wallet-react', () => ({
  useWallet: () => useWalletMock(),
  useNetwork: () => useNetworkMock(),
}))

describe('CreateCampaignForm', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    disconnectMock.mockResolvedValue(undefined)
    signDataMock.mockResolvedValue({
      data: '',
      signer: new Uint8Array(),
      domain: '',
      signature: new Uint8Array([7, 8]),
      authenticatorData: new Uint8Array([9]),
    })
    useWalletMock.mockReturnValue({
      activeAddress: 'ADDRESS',
      activeWallet: { disconnect: disconnectMock, canSignData: true },
      signData: signDataMock,
      transactionSigner: {},
    })
    useNetworkMock.mockReturnValue({ activeNetworkConfig: { caipChainId: 'algorand:testnet' } })
    fetchChainTimestampMock.mockResolvedValue(CHAIN_NOW)
  })

  afterEach(() => {
    clearSession()
    sessionStorage.clear()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  async function setDeadline(seconds: bigint) {
    const input = screen.getByLabelText(/End date and time/u)
    await waitFor(() => {
      expect(input).not.toHaveValue('')
    })
    fireEvent.change(input, { target: { value: toDateTimeLocal(seconds) } })
  }

  it('creates a campaign and calls onCreated with the new app id', { timeout: 20_000 }, async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch()
      .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ nonce: 'cover-nonce' }) })
      .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ token: 'session' }) })
      .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ cid: 'QmCover' }) })
      .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ cid: 'QmMeta' }) })
    vi.stubGlobal('fetch', fetchMock)
    createCampaignMock.mockResolvedValue({ appId: 99n, appAddress: 'ESCROW', registered: true, txIds: ['TX'] })
    const onCreated = vi.fn<(appId: bigint) => void>()
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={onCreated} onCancel={() => {}} />)

    await user.type(screen.getByLabelText(/Title/u), 'My first novel')
    await user.upload(screen.getByLabelText(/Choose cover/u), new File(['bytes'], 'cover.png', { type: 'image/png' }))
    await user.type(screen.getByLabelText(/Description/u), 'A tale of algorithms')
    await user.selectOptions(screen.getByLabelText(/Category/u), 'Games')
    await user.type(screen.getByPlaceholderText('e.g. 100'), '10')
    await setDeadline(VALID_DEADLINE)
    await user.click(screen.getByRole('button', { name: 'Create' }))

    const { calls } = fetchMock.mock
    const metaInit = calls[3]?.[1]
    expect(metaInit?.body).toContain('"name":"My first novel"')
    expect(metaInit?.body).toContain('"description":"A tale of algorithms"')
    expect(metaInit?.body).toContain('"image":"ipfs://QmCover"')
    expect(metaInit?.body).toContain('"category":"Games"')
    expect(createCampaignMock).toHaveBeenCalledWith(
      { address: 'ADDRESS', signer: {} },
      'My first novel',
      'ipfs://QmMeta',
      expect.anything(),
      VALID_DEADLINE,
    )
    expect(onCreated).toHaveBeenCalledWith(99n)
    // Cover and metadata share the one session: a single wallet signature.
    expect(signDataMock).toHaveBeenCalledTimes(1)
  })

  it('pins description and category when no cover image is chosen', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch()
      .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ nonce: 'meta-nonce' }) })
      .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ token: 'session' }) })
      .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ cid: 'QmMeta' }) })
    vi.stubGlobal('fetch', fetchMock)
    createCampaignMock.mockResolvedValue({ appId: 77n, appAddress: 'ESCROW', registered: true, txIds: ['TX'] })
    const onCreated = vi.fn<(appId: bigint) => void>()
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={onCreated} onCancel={() => {}} />)

    await user.type(screen.getByLabelText(/Title/u), 'No cover')
    await user.type(screen.getByLabelText(/Description/u), 'A description')
    await user.selectOptions(screen.getByLabelText(/Category/u), 'Art')
    await user.type(screen.getByPlaceholderText('e.g. 100'), '10')
    await setDeadline(VALID_DEADLINE)
    await user.click(screen.getByRole('button', { name: 'Create' }))

    const { calls } = fetchMock.mock
    expect(calls).toHaveLength(3)
    const metaInit = calls[2]?.[1]
    expect(metaInit?.body).toContain('"name":"No cover"')
    expect(metaInit?.body).toContain('"description":"A description"')
    expect(metaInit?.body).toContain('"category":"Art"')
    expect(metaInit?.body).toContain('"image":""')
    expect(createCampaignMock).toHaveBeenCalledWith(
      { address: 'ADDRESS', signer: {} },
      'No cover',
      'ipfs://QmMeta',
      expect.anything(),
      VALID_DEADLINE,
    )
    expect(onCreated).toHaveBeenCalledWith(77n)
  })

  it('creates without metadata when no cover, description, or category is set', async () => {
    const fetchMock = mockFetch()
    vi.stubGlobal('fetch', fetchMock)
    createCampaignMock.mockResolvedValue({ appId: 78n, appAddress: 'ESCROW', registered: true, txIds: ['TX'] })
    const onCreated = vi.fn<(appId: bigint) => void>()
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={onCreated} onCancel={() => {}} />)

    await user.type(screen.getByLabelText(/Title/u), 'Bare minimum')
    await user.type(screen.getByPlaceholderText('e.g. 100'), '10')
    await setDeadline(VALID_DEADLINE)
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(fetchMock).not.toHaveBeenCalled()
    expect(createCampaignMock).toHaveBeenCalledWith(
      { address: 'ADDRESS', signer: {} },
      'Bare minimum',
      '',
      expect.anything(),
      VALID_DEADLINE,
    )
    expect(onCreated).toHaveBeenCalledWith(78n)
  })

  it('shows the app id and retries registration when registration fails', async () => {
    createCampaignMock.mockResolvedValue({
      appId: 99n,
      appAddress: 'ESCROW',
      registered: false,
      txIds: ['TX'],
      registerError: 'not an official kasakame campaign',
    })
    registerCampaignMock.mockResolvedValue({ txIds: ['TX'] })
    const onCreated = vi.fn<(appId: bigint) => void>()
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={onCreated} onCancel={() => {}} />)

    await user.type(screen.getByLabelText(/Title/u), 'My first novel')
    await user.type(screen.getByPlaceholderText('e.g. 100'), '10')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/Campaign created, but registration failed/u)).toBeInTheDocument()
    expect(screen.getByText(/Campaign app #99 is not registered yet/u)).toBeInTheDocument()
    expect(onCreated).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Resume registration' }))

    expect(registerCampaignMock).toHaveBeenCalledWith(99n, { address: 'ADDRESS', signer: {} })
    expect(onCreated).toHaveBeenCalledWith(99n)
  })

  it('keeps the retry action when registration retry fails', async () => {
    createCampaignMock.mockResolvedValue({ appId: 99n, appAddress: 'ESCROW', registered: false, txIds: ['TX'] })
    registerCampaignMock.mockRejectedValue(new Error('boom'))
    const onCreated = vi.fn<(appId: bigint) => void>()
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={onCreated} onCancel={() => {}} />)

    await user.type(screen.getByLabelText(/Title/u), 'My first novel')
    await user.type(screen.getByPlaceholderText('e.g. 100'), '10')
    await user.click(screen.getByRole('button', { name: 'Create' }))
    await user.click(await screen.findByRole('button', { name: 'Resume registration' }))

    expect(await screen.findByText(/Registration for app #99 still failed/u)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Resume registration' })).toBeInTheDocument()
    expect(onCreated).not.toHaveBeenCalled()
  })

  it('resumes a failed registration after a reload', async () => {
    createCampaignMock.mockResolvedValue({ appId: 99n, appAddress: 'ESCROW', registered: false, txIds: ['TX'] })
    registerCampaignMock.mockResolvedValue({ txIds: ['TX'] })
    const onCreated = vi.fn<(appId: bigint) => void>()
    const user = userEvent.setup()
    const view = render(<CreateCampaignForm onCreated={onCreated} onCancel={() => {}} />)

    await user.type(screen.getByLabelText(/Title/u), 'My first novel')
    await user.type(screen.getByPlaceholderText('e.g. 100'), '10')
    await user.click(screen.getByRole('button', { name: 'Create' }))
    expect(await screen.findByText(/Campaign created, but registration failed/u)).toBeInTheDocument()
    view.unmount()

    render(<CreateCampaignForm onCreated={onCreated} onCancel={() => {}} />)
    expect(await screen.findByText(/Campaign app #99 is not registered yet/u)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Resume registration' }))

    expect(registerCampaignMock).toHaveBeenCalledWith(99n, { address: 'ADDRESS', signer: {} })
    expect(onCreated).toHaveBeenCalledWith(99n)
    expect(screen.queryByRole('button', { name: 'Resume registration' })).not.toBeInTheDocument()
  })

  it('scopes the pending registration to the connected wallet', async () => {
    createCampaignMock.mockResolvedValue({ appId: 99n, appAddress: 'ESCROW', registered: false, txIds: ['TX'] })
    const user = userEvent.setup()
    const { rerender } = render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await user.type(screen.getByLabelText(/Title/u), 'My first novel')
    await user.type(screen.getByPlaceholderText('e.g. 100'), '10')
    await user.click(screen.getByRole('button', { name: 'Create' }))
    expect(await screen.findByText(/Campaign app #99 is not registered yet/u)).toBeInTheDocument()

    useWalletMock.mockReturnValue({
      activeAddress: 'OTHER',
      activeWallet: { disconnect: disconnectMock, canSignData: true },
      signData: signDataMock,
      transactionSigner: {},
    })
    rerender(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)
    expect(screen.queryByText(/Campaign app #99 is not registered yet/u)).not.toBeInTheDocument()

    useWalletMock.mockReturnValue({
      activeAddress: 'ADDRESS',
      activeWallet: { disconnect: disconnectMock, canSignData: true },
      signData: signDataMock,
      transactionSigner: {},
    })
    rerender(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)
    expect(await screen.findByText(/Campaign app #99 is not registered yet/u)).toBeInTheDocument()
  })

  it('dismisses a pending registration and clears it from storage', async () => {
    createCampaignMock.mockResolvedValue({ appId: 99n, appAddress: 'ESCROW', registered: false, txIds: ['TX'] })
    const user = userEvent.setup()
    const view = render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await user.type(screen.getByLabelText(/Title/u), 'My first novel')
    await user.type(screen.getByPlaceholderText('e.g. 100'), '10')
    await user.click(screen.getByRole('button', { name: 'Create' }))
    expect(await screen.findByText(/Campaign app #99 is not registered yet/u)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByText(/Campaign app #99 is not registered yet/u)).not.toBeInTheDocument()
    view.unmount()

    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)
    await waitFor(() => {
      expect(screen.queryByText(/Campaign app #99 is not registered yet/u)).not.toBeInTheDocument()
    })
  })

  it('creates a campaign without a cover', async () => {
    createCampaignMock.mockResolvedValue({ appId: 99n, appAddress: 'ESCROW', registered: true, txIds: ['TX'] })
    const onCreated = vi.fn<(appId: bigint) => void>()
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={onCreated} onCancel={() => {}} />)

    await user.type(screen.getByLabelText(/Title/u), 'My first novel')
    await user.type(screen.getByPlaceholderText('e.g. 100'), '10')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(createCampaignMock).toHaveBeenCalledWith(
      { address: 'ADDRESS', signer: {} },
      'My first novel',
      '',
      expect.anything(),
      VALID_DEADLINE,
    )
    expect(onCreated).toHaveBeenCalledWith(99n)
    expect(signDataMock).not.toHaveBeenCalled()
  })

  it('shows an error for a zero goal', async () => {
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await user.type(screen.getByLabelText(/Title/u), 'My first novel')
    await user.type(screen.getByPlaceholderText('e.g. 100'), '0')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/Goal must be greater than zero/u)).toBeInTheDocument()
  })

  it('shows an error for a goal above the total ALGO supply', async () => {
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await user.type(screen.getByLabelText(/Title/u), 'My first novel')
    await user.type(screen.getByPlaceholderText('e.g. 100'), '10000000001')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/Goal must be 10 billion ALGO or less/u)).toBeInTheDocument()
  })

  it('shows an error for a title longer than 123 bytes', async () => {
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await user.type(screen.getByLabelText(/Title/u), 'x'.repeat(124))
    await user.type(screen.getByPlaceholderText('e.g. 100'), '10')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/Title must be 123 bytes or fewer/u)).toBeInTheDocument()
  })

  it('shows an error when the uploaded URI is longer than 117 bytes', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ nonce: 'cover-nonce' }) })
        .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ token: 'session' }) })
        .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ cid: 'QmCover' }) })
        .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ cid: `Q${'x'.repeat(200)}` }) }),
    )
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await user.type(screen.getByLabelText(/Title/u), 'My first novel')
    await user.upload(screen.getByLabelText(/Choose cover/u), new File(['bytes'], 'cover.png', { type: 'image/png' }))
    await user.type(screen.getByPlaceholderText('e.g. 100'), '10')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/Metadata URI must be 117 bytes or fewer/u)).toBeInTheDocument()
  })

  it('rejects a deadline below the one-day minimum', async () => {
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await user.type(screen.getByLabelText(/Title/u), 'My first novel')
    await user.type(screen.getByPlaceholderText('e.g. 100'), '10')
    await setDeadline(CHAIN_NOW + DAY_SECONDS)
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/End date must be at least 1 day from now/u)).toBeInTheDocument()
    expect(createCampaignMock).not.toHaveBeenCalled()
  })

  it('accepts a deadline at the picker minimum', async () => {
    createCampaignMock.mockResolvedValue({ appId: 99n, appAddress: 'ESCROW', registered: true, txIds: ['TX'] })
    const onCreated = vi.fn<(appId: bigint) => void>()
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={onCreated} onCancel={() => {}} />)

    await user.type(screen.getByLabelText(/Title/u), 'My first novel')
    await user.type(screen.getByPlaceholderText('e.g. 100'), '10')
    const atMinimum = CHAIN_NOW + DAY_SECONDS + 300n
    await setDeadline(atMinimum)
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(createCampaignMock).toHaveBeenCalledWith({ address: 'ADDRESS', signer: {} }, 'My first novel', '', 10_000_000n, atMinimum)
    expect(onCreated).toHaveBeenCalledWith(99n)
  })

  it('rejects a deadline above the 180-day maximum', async () => {
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await user.type(screen.getByLabelText(/Title/u), 'My first novel')
    await user.type(screen.getByPlaceholderText('e.g. 100'), '10')
    await setDeadline(CHAIN_NOW + 180n * DAY_SECONDS + 60n)
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/End date must be 180 days or less from now/u)).toBeInTheDocument()
    expect(createCampaignMock).not.toHaveBeenCalled()
  })

  it('sets the deadline picker bounds from the chain time', async () => {
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)
    const input = screen.getByLabelText(/End date and time/u)

    await waitFor(() => {
      expect(input).toHaveAttribute('min', toDateTimeLocal(CHAIN_NOW + DAY_SECONDS + 300n))
    })
    await waitFor(() => {
      expect(input).toHaveAttribute('max', toDateTimeLocal(CHAIN_NOW + 180n * DAY_SECONDS))
    })
  })

  it('sets a default deadline after loading the chain time', async () => {
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)
    const input = screen.getByLabelText(/End date and time/u)

    await waitFor(() => {
      expect(input).toHaveValue(toDateTimeLocal(VALID_DEADLINE))
    })
  })

  it('shows a message when the chain time cannot be loaded', async () => {
    fetchChainTimestampMock.mockRejectedValueOnce(new Error('offline'))
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    expect(await screen.findByText(/Could not read the chain time/u)).toBeInTheDocument()
  })

  it('uses the default deadline when the chain time failed on load', async () => {
    fetchChainTimestampMock.mockRejectedValueOnce(new Error('offline'))
    createCampaignMock.mockResolvedValue({ appId: 99n, appAddress: 'ESCROW', registered: true, txIds: ['TX'] })
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    expect(await screen.findByText(/Could not read the chain time/u)).toBeInTheDocument()
    await user.type(screen.getByLabelText(/Title/u), 'My first novel')
    await user.type(screen.getByPlaceholderText('e.g. 100'), '10')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(createCampaignMock).toHaveBeenCalledWith({ address: 'ADDRESS', signer: {} }, 'My first novel', '', 10_000_000n, VALID_DEADLINE)
  })

  it('shows an error when creation fails', async () => {
    createCampaignMock.mockRejectedValue(new Error('boom'))
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await user.type(screen.getByLabelText(/Title/u), 'My first novel')
    await user.type(screen.getByPlaceholderText('e.g. 100'), '10')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/Failed to create campaign/u)).toBeInTheDocument()
  })

  it('suggests reconnecting when the wallet session is dead', async () => {
    createCampaignMock.mockRejectedValue(new Error('PeraWalletConnect was not initialized correctly.'))
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await user.type(screen.getByLabelText(/Title/u), 'My first novel')
    await user.type(screen.getByPlaceholderText('e.g. 100'), '10')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/Connect your wallet again/u)).toBeInTheDocument()
    expect(disconnectMock).toHaveBeenCalledOnce()
  })

  it('tells the user to reconnect manually when there is no wallet to clear', async () => {
    useWalletMock.mockReturnValue({ activeAddress: 'ADDRESS', activeWallet: null, transactionSigner: {} })
    createCampaignMock.mockRejectedValue(new Error('PeraWalletConnect was not initialized correctly.'))
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await user.type(screen.getByLabelText(/Title/u), 'My first novel')
    await user.type(screen.getByPlaceholderText('e.g. 100'), '10')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/Disconnect and reconnect your wallet/u)).toBeInTheDocument()
  })

  it('reports a rejection plainly and logs the failure', async () => {
    createCampaignMock.mockRejectedValue(new Error('Transaction rejected by user'))
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await user.type(screen.getByLabelText(/Title/u), 'My first novel')
    await user.type(screen.getByPlaceholderText('e.g. 100'), '10')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/Transaction rejected in your wallet/u)).toBeInTheDocument()
    expect(logErrorMock).toHaveBeenCalledWith('create', expect.any(Error))
  })

  it('calls onCancel', async () => {
    const onCancel = vi.fn<() => void>()
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={onCancel} />)

    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onCancel).toHaveBeenCalled()
  })

  it('signs canonical SIWA during create', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ nonce: 'abc123' }) })
        .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ token: 'session' }) })
        .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ cid: 'QmCover' }) })
        .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ cid: 'QmMeta' }) }),
    )
    createCampaignMock.mockResolvedValue({ appId: 99n, appAddress: 'ESCROW', registered: true, txIds: ['TX'] })
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await user.type(screen.getByLabelText(/Title/u), 'My first novel')
    await user.upload(screen.getByLabelText(/Choose cover/u), new File(['bytes'], 'cover.png', { type: 'image/png' }))
    await user.type(screen.getByPlaceholderText('e.g. 100'), '10')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    const { calls } = signDataMock.mock
    const payload = calls[0]?.[0]
    const siwa: unknown = JSON.parse(atob(required(payload, 'signData was not called')))
    expect(siwa).toMatchObject({
      account_address: 'ADDRESS',
      chain_id: 'algorand:testnet',
    })
    expect(record(siwa, 'sign-in payload has no nonce').nonce).toBeTruthy()
    expect(signDataMock).toHaveBeenCalledWith(payload, { encoding: 'base64', scope: ScopeType.AUTH })
  })

  it('shows a message when the metadata upload fails', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ nonce: 'cover-nonce' }) })
        .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ token: 'session' }) })
        .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ cid: 'QmCover' }) })
        .mockResolvedValueOnce({ status: 400, json: () => Promise.resolve({}) }),
    )
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await user.type(screen.getByLabelText(/Title/u), 'My first novel')
    await user.upload(screen.getByLabelText(/Choose cover/u), new File(['bytes'], 'cover.png', { type: 'image/png' }))
    await user.type(screen.getByPlaceholderText('e.g. 100'), '10')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/Metadata pinning failed/u)).toBeInTheDocument()
  })

  it('shows a message when the cover upload fails', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal('fetch', mockFetch().mockResolvedValue({ status: 400, json: () => Promise.resolve({}) }))
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await user.type(screen.getByLabelText(/Title/u), 'My first novel')
    await user.upload(screen.getByLabelText(/Choose cover/u), new File(['bytes'], 'cover.png', { type: 'image/png' }))
    await user.type(screen.getByPlaceholderText('e.g. 100'), '10')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/Could not start the upload/u)).toBeInTheDocument()
  })

  it('shows a message when signing fails', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal('fetch', mockFetch().mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ nonce: 'abc123' }) }))
    signDataMock.mockRejectedValueOnce(new Error('rejected in wallet'))
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await user.type(screen.getByLabelText(/Title/u), 'My first novel')
    await user.upload(screen.getByLabelText(/Choose cover/u), new File(['bytes'], 'cover.png', { type: 'image/png' }))
    await user.type(screen.getByPlaceholderText('e.g. 100'), '10')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/rejected in wallet/u)).toBeInTheDocument()
  })

  it('shows a message when the backend is not configured', async () => {
    // Explicitly blank: the developer's own .env may set VITE_BACKEND_URL and Vite loads it into tests.
    vi.stubEnv('VITE_BACKEND_URL', '')
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await user.type(screen.getByLabelText(/Title/u), 'My first novel')
    await user.upload(screen.getByLabelText(/Choose cover/u), new File(['bytes'], 'cover.png', { type: 'image/png' }))
    await user.type(screen.getByPlaceholderText('e.g. 100'), '10')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/VITE_BACKEND_URL/u)).toBeInTheDocument()
  })

  it('shows and clears the chosen filename', async () => {
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)
    const picker = screen.getByLabelText(/Choose cover/u)

    expect(screen.getByText('No file chosen')).toBeInTheDocument()
    await user.upload(picker, new File(['bytes'], 'cover.png', { type: 'image/png' }))
    expect(screen.getByText('cover.png')).toBeInTheDocument()
    Object.defineProperty(picker, 'files', { value: [], configurable: true })
    fireEvent.change(picker)
    expect(screen.getByText('No file chosen')).toBeInTheDocument()
  })

  it('keeps the form usable when the deadline input is invalid', async () => {
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)
    const input = screen.getByLabelText(/End date and time/u)
    await waitFor(() => {
      expect(input).not.toHaveValue('')
    })
    fireEvent.change(input, { target: { value: 'not-a-date' } })
    expect(screen.getByRole('button', { name: 'Create' })).toBeInTheDocument()
  })

  it('parses a deadline and rejects invalid values', () => {
    expect(parseDeadline('')).toBeUndefined()
    expect(parseDeadline('not-a-date')).toBeUndefined()
    const milliseconds = new Date('2026-12-01T10:00').getTime()
    expect(parseDeadline('2026-12-01T10:00')).toBe(BigInt(Math.floor(milliseconds / 1000)))
  })
})

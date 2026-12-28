import { SECONDS_PER_DAY } from '@kasakame/constants'
import { SdkError } from '@kasakame/sdk'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ScopeType } from '@txnlab/use-wallet'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchChainTimestamp, fetchSpendableBalance } from '../../../lib/algorand'
import type * as Backend from '../../../lib/backend'
import { clearSession, MAX_IMAGE_BYTES, syncCatalogCampaign } from '../../../lib/backend'
import { formatDeadline, toDateTimeLocal } from '../../../lib/format'
import type { logDebug, logWarn } from '../../../lib/log'
import { logError } from '../../../lib/log'
import { createCampaign, deleteCampaign, registerCampaign } from '../../../lib/transaction'
import { mockFetch } from '../../../test/fetch'
import { record, required } from '../../../test/required'
import type { WalletSignData } from '../../../test/wallet'
import { mockNetwork, mockWallet } from '../../../test/wallet'
import CreateCampaignForm from './CreateCampaignForm'
import { parseDeadline } from './validation'

const CHAIN_NOW = 1_000_000_020n
const DAY_SECONDS = BigInt(SECONDS_PER_DAY)
const VALID_DEADLINE = CHAIN_NOW + 30n * DAY_SECONDS
const STARTS_AT_SECONDS = CHAIN_NOW + 5n * DAY_SECONDS

const createCampaignMock = vi.mocked(createCampaign)
const deleteCampaignMock = vi.mocked(deleteCampaign)
const registerCampaignMock = vi.mocked(registerCampaign)
const fetchSpendableBalanceMock = vi.mocked(fetchSpendableBalance)
const fetchChainTimestampMock = vi.mocked(fetchChainTimestamp)
const logErrorMock = vi.mocked(logError)
const syncCatalogCampaignMock = vi.mocked(syncCatalogCampaign)
const signDataMock = vi.fn<WalletSignData>()

const COVER = new File(['bytes'], 'cover.png', { type: 'image/png' })
const DESCRIPTION = 'A tale of algorithms'

type CreateResult = Awaited<ReturnType<typeof createCampaign>>

/**
 * A create result with the standard test app; override registration to exercise retry.
 *
 * @param registration Registration outcome.
 * @returns The create result.
 */
function createResult(registration: CreateResult['registration'] = { ok: true, txIds: [] }): CreateResult {
  return { appId: 99n, appAddress: 'ESCROW', txIds: ['TX'], registration }
}

function textContaining(text: string): (content: string) => boolean {
  return (content) => content.includes(text)
}

type User = ReturnType<typeof userEvent.setup>

vi.mock('../../../lib/log', () => ({
  logDebug: vi.fn<typeof logDebug>(),
  logError: vi.fn<typeof logError>(),
  logWarn: vi.fn<typeof logWarn>(),
}))

vi.mock('../../../lib/backend', async (importOriginal) => {
  const actual = await importOriginal<typeof Backend>()
  return {
    ...actual,
    syncCatalogCampaign: vi.fn<typeof syncCatalogCampaign>(),
  }
})

vi.mock('../../../lib/transaction', async () => {
  const actual = await vi.importActual('../../../lib/transaction')
  return {
    ...actual,
    createCampaign: vi.fn<typeof createCampaign>(),
    deleteCampaign: vi.fn<typeof deleteCampaign>(),
    registerCampaign: vi.fn<typeof registerCampaign>(),
  }
})

vi.mock('../../../lib/algorand', () => ({
  fetchSpendableBalance: vi.fn<typeof fetchSpendableBalance>(),
  fetchChainTimestamp: vi.fn<typeof fetchChainTimestamp>(),
}))

const useWalletMock = mockWallet()
const useNetworkMock = mockNetwork()
const disconnectMock = vi.fn<() => Promise<void>>()

vi.mock('@txnlab/use-wallet-react', () => ({
  useWallet: () => useWalletMock(),
  useNetwork: () => useNetworkMock(),
}))

vi.mock('../../../lib/wallets', async (importOriginal) => {
  const actual: { disconnectQuietly: (wallet: unknown) => Promise<void> } = await importOriginal()
  return {
    disconnectQuietly: actual.disconnectQuietly,
    loadWalletManager: () => Promise.resolve({ getWallet: () => undefined }),
  }
})

describe('CreateCampaignForm', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    disconnectMock.mockResolvedValue(undefined)
    syncCatalogCampaignMock.mockResolvedValue(undefined)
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
    fetchSpendableBalanceMock.mockResolvedValue(1_000_000_000n)
  })

  afterEach(() => {
    clearSession()
    localStorage.clear()
    sessionStorage.clear()
    vi.unstubAllEnvs()
    vi.unstubAllGlobals()
  })

  function stubPinning(): void {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ nonce: 'cover-nonce' }) })
        .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ address: 'ADDRESS' }) })
        .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ cid: 'QmCover' }) })
        .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ cid: 'QmMeta' }) }),
    )
  }

  async function fillRequired(user: User, title = 'My first novel', goal = '10'): Promise<void> {
    await user.type(screen.getByLabelText(/Title/u), title)
    await user.upload(screen.getByLabelText(/Choose cover/u), COVER)
    await user.type(screen.getByLabelText(/Description/u), DESCRIPTION)
    await user.type(screen.getByPlaceholderText('e.g. 100 ALGO…'), goal)
  }

  async function setDeadline(seconds: bigint) {
    const input = screen.getByLabelText(/End date and time/u)
    await waitFor(() => {
      expect(input).not.toHaveValue('')
    })
    fireEvent.change(input, { target: { value: toDateTimeLocal(seconds) } })
  }

  function setStartsAt(seconds: bigint): void {
    fireEvent.change(screen.getByLabelText(/Start date and time/u), { target: { value: toDateTimeLocal(seconds) } })
  }

  it('creates a campaign and calls onCreated with the new app id', { timeout: 20_000 }, async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    const fetchMock = mockFetch()
      .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ nonce: 'cover-nonce' }) })
      .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ address: 'ADDRESS' }) })
      .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ cid: 'QmCover' }) })
      .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ cid: 'QmMeta' }) })
    vi.stubGlobal('fetch', fetchMock)
    createCampaignMock.mockResolvedValue(createResult())
    const onCreated = vi.fn<(appId: bigint) => void>()
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={onCreated} onCancel={() => {}} />)

    await fillRequired(user)
    await user.selectOptions(screen.getByLabelText(/Category/u), 'Games')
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
    expect(syncCatalogCampaignMock).toHaveBeenCalledWith(99n)
    // Cover and metadata share the one session: a single wallet signature.
    expect(signDataMock).toHaveBeenCalledTimes(1)
  })

  it('uses a labelled form and keyboard-accessible cover picker', () => {
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    expect(screen.getByRole('form', { name: 'Create a campaign' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Create a campaign' })).toHaveClass('text-page-title')
    expect(screen.getByLabelText(/Choose cover/u)).toHaveClass('peer', 'sr-only')
    expect(screen.getByText('Choose cover (required)')).toHaveClass('peer-focus-visible:ring-2')
  })

  it('marks required and optional fields and links helper hints', async () => {
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)
    await waitFor(() => {
      expect(screen.getByLabelText(/End date and time/u)).not.toHaveValue('')
    })

    for (const label of [
      /Title \(required\)/u,
      /Choose cover \(required\)/u,
      /Description \(required\)/u,
      /Goal \(ALGO, required\)/u,
      /End date and time \(required\)/u,
      /Category \(optional\)/u,
      /Max Goal \(ALGO, optional\)/u,
      /Start date and time \(optional\)/u,
    ]) {
      expect(screen.getByLabelText(label)).toBeInTheDocument()
    }
    expect(screen.getByLabelText(/Choose cover/u)).toHaveAttribute('aria-describedby', 'create-cover-hint')
    expect(screen.getByLabelText(/^Goal /u)).toHaveAttribute('aria-describedby', 'create-goal-hint')
    expect(screen.getByLabelText(/Max Goal/u)).toHaveAttribute('aria-describedby', 'create-hard-cap-hint')
    expect(screen.getByLabelText(/Start date and time/u)).toHaveAttribute('aria-describedby', 'create-starts-at-hint')
    expect(screen.getByLabelText(/End date and time/u)).toHaveAttribute('aria-describedby', 'create-deadline-hint')
  })

  it('sets stable names and input hints on every form control', async () => {
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)
    await waitFor(() => {
      expect(screen.getByLabelText(/End date and time/u)).not.toHaveValue('')
    })

    const title = screen.getByLabelText(/Title/u)
    expect(title).toHaveAttribute('name', 'title')
    expect(title).toHaveAttribute('autocomplete', 'off')
    expect(title).toHaveAttribute('placeholder', 'e.g. My first novel…')
    expect(title).toHaveClass('border-control', 'bg-card')
    expect(title).not.toHaveClass('focus:outline-none')
    const cover = screen.getByLabelText(/Choose cover/u)
    expect(cover).toHaveAttribute('name', 'cover')
    expect(cover).toHaveAttribute('autocomplete', 'off')
    const description = screen.getByLabelText(/Description/u)
    expect(description).toHaveAttribute('name', 'description')
    expect(description).toHaveAttribute('autocomplete', 'off')
    expect(description).toHaveAttribute('placeholder', 'e.g. A community art project…')
    const category = screen.getByLabelText(/Category/u)
    expect(category).toHaveAttribute('name', 'category')
    expect(category).toHaveAttribute('autocomplete', 'off')
    const goal = screen.getByLabelText(/Goal \(ALGO, required\)/u)
    expect(goal).toHaveAttribute('name', 'goal')
    expect(goal).toHaveAttribute('autocomplete', 'off')
    expect(goal).toHaveAttribute('placeholder', 'e.g. 100 ALGO…')
    const maxGoal = screen.getByLabelText(/Max Goal/u)
    expect(maxGoal).toHaveAttribute('name', 'hardCap')
    expect(maxGoal).toHaveAttribute('autocomplete', 'off')
    expect(maxGoal).toHaveAttribute('placeholder', 'e.g. 500 ALGO…')
    const startsAt = screen.getByLabelText(/Start date and time/u)
    expect(startsAt).toHaveAttribute('name', 'startsAt')
    expect(startsAt).toHaveAttribute('autocomplete', 'off')
    const deadline = screen.getByLabelText(/End date and time/u)
    expect(deadline).toHaveAttribute('name', 'deadline')
    expect(deadline).toHaveAttribute('autocomplete', 'off')
  })

  it('sets the contract minimum goal bound and shows it beside the goal input', async () => {
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await waitFor(() => {
      expect(screen.getByLabelText(/End date and time/u)).not.toHaveValue('')
    })
    expect(screen.getByPlaceholderText('e.g. 100 ALGO…')).toHaveAttribute('min', '0.1')
    expect(screen.getByText('Minimum 0.1 ALGO.')).toBeInTheDocument()
  })

  it('shows inline guidance instead of disabling Create when required fields are missing', async () => {
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)
    await waitFor(() => {
      expect(screen.getByLabelText(/End date and time/u)).not.toHaveValue('')
    })

    const createButton = screen.getByRole('button', { name: 'Create' })
    expect(createButton).toBeEnabled()
    await user.click(createButton)
    expect(createCampaignMock).not.toHaveBeenCalled()

    const title = screen.getByLabelText(/Title/u)
    expect(title).toHaveAttribute('aria-invalid', 'true')
    expect(title).toHaveAttribute('aria-describedby', 'create-title-error')
    expect(screen.getByText('Title is required.')).toHaveAttribute('role', 'alert')
    expect(screen.getByText('Title is required.')).toHaveClass('text-danger')

    const cover = screen.getByLabelText(/Choose cover/u)
    expect(cover).toHaveAttribute('aria-invalid', 'true')
    expect(cover).toHaveAttribute('aria-describedby', 'create-cover-hint create-cover-error')
    expect(screen.getByText('Cover image is required.')).toBeInTheDocument()

    const description = screen.getByLabelText(/Description/u)
    expect(description).toHaveAttribute('aria-invalid', 'true')
    expect(description).toHaveAttribute('aria-describedby', 'create-description-error')
    expect(screen.getByText('Description is required.')).toBeInTheDocument()

    const goal = screen.getByLabelText(/Goal \(ALGO, required\)/u)
    expect(goal).toHaveAttribute('aria-invalid', 'true')
    expect(goal).toHaveAttribute('aria-describedby', 'create-goal-hint create-goal-error')
    expect(screen.getByText('Goal is required.')).toBeInTheDocument()

    await user.type(title, 'My first novel')
    expect(title).not.toHaveAttribute('aria-invalid')
    expect(screen.queryByText('Title is required.')).not.toBeInTheDocument()
    await user.upload(cover, COVER)
    expect(cover).not.toHaveAttribute('aria-invalid')
    await user.type(description, DESCRIPTION)
    expect(description).not.toHaveAttribute('aria-invalid')
    await user.type(goal, '10')
    expect(goal).not.toHaveAttribute('aria-invalid')
  })

  it.each([
    ['a disconnected wallet', { activeAddress: null, activeWallet: null, signData: signDataMock, transactionSigner: null }],
    ['a missing signer', { activeAddress: 'ADDRESS', activeWallet: null, signData: signDataMock, transactionSigner: null }],
  ])('asks to connect when creating with %s', async (_name, wallet) => {
    useWalletMock.mockReturnValue(wallet)
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)
    await waitFor(() => {
      expect(screen.getByLabelText(/End date and time/u)).not.toHaveValue('')
    })
    await fillRequired(user)

    await user.click(screen.getByRole('button', { name: 'Create' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Connect your wallet to create a campaign.')
    expect(alert).toHaveClass('text-danger')
    expect(createCampaignMock).not.toHaveBeenCalled()
  })

  it('shows the setup notice and retries setup when registration fails', async () => {
    stubPinning()
    const registerError = new SdkError('contract', 'not an official kasakame campaign', {
      code: 'not-an-official-kasakame-campaign',
    })
    createCampaignMock.mockResolvedValue(createResult({ ok: false, error: registerError }))
    registerCampaignMock.mockResolvedValue({ txIds: ['TX'] })
    const onCreated = vi.fn<(appId: bigint) => void>()
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={onCreated} onCancel={() => {}} />)

    await fillRequired(user)
    await setDeadline(VALID_DEADLINE)
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/Campaign created, but setup did not finish\. Resume setup to finish\./u)).toBeInTheDocument()
    expect(screen.getByText(/Your campaign was created, but its setup did not finish/u)).toBeInTheDocument()
    expect(screen.queryByText(/registry/u)).not.toBeInTheDocument()
    expect(onCreated).not.toHaveBeenCalled()
    expect(syncCatalogCampaignMock).not.toHaveBeenCalled()
    expect(logErrorMock).toHaveBeenCalledWith('create-register', registerError)

    await user.click(screen.getByRole('button', { name: 'Resume setup' }))

    expect(registerCampaignMock).toHaveBeenCalledWith(99n, { address: 'ADDRESS', signer: {} })
    expect(syncCatalogCampaignMock).toHaveBeenCalledWith(99n)
    expect(onCreated).toHaveBeenCalledWith(99n)
  })

  it('shows the setup failure copy regardless of the error code', async () => {
    stubPinning()
    createCampaignMock.mockResolvedValue(createResult({ ok: false, error: new SdkError('unknown', 'offline') }))
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await fillRequired(user)
    await setDeadline(VALID_DEADLINE)
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/Campaign created, but setup did not finish\. Resume setup to finish\./u)).toBeInTheDocument()
  })

  it('keeps the retry action when registration retry fails', async () => {
    stubPinning()
    createCampaignMock.mockResolvedValue(createResult({ ok: false, error: new SdkError('unknown', 'offline') }))
    registerCampaignMock.mockRejectedValue(new Error('boom'))
    const onCreated = vi.fn<(appId: bigint) => void>()
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={onCreated} onCancel={() => {}} />)

    await fillRequired(user)
    await setDeadline(VALID_DEADLINE)
    await user.click(screen.getByRole('button', { name: 'Create' }))
    await user.click(await screen.findByRole('button', { name: 'Resume setup' }))

    expect(await screen.findByText(/Setup still failed\. Please try again\./u)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Resume setup' })).toBeInTheDocument()
    expect(onCreated).not.toHaveBeenCalled()
  })

  it('keeps setup failure copy free of internal registry terms', async () => {
    stubPinning()
    createCampaignMock.mockResolvedValue(createResult({ ok: false, error: new SdkError('unknown', 'offline') }))
    registerCampaignMock.mockRejectedValue(
      new SdkError('contract', 'not an official kasakame campaign', { code: 'not-an-official-kasakame-campaign' }),
    )
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await fillRequired(user)
    await setDeadline(VALID_DEADLINE)
    await user.click(screen.getByRole('button', { name: 'Create' }))
    await user.click(await screen.findByRole('button', { name: 'Resume setup' }))

    expect(await screen.findByText(/Setup still failed/u)).toBeInTheDocument()
    expect(screen.queryByText(/registry|official|app #99/iu)).not.toBeInTheDocument()
  })

  it('resumes a failed registration after a reload', async () => {
    stubPinning()
    createCampaignMock.mockResolvedValue(createResult({ ok: false, error: new SdkError('unknown', 'offline') }))
    registerCampaignMock.mockResolvedValue({ txIds: ['TX'] })
    const onCreated = vi.fn<(appId: bigint) => void>()
    const user = userEvent.setup()
    const view = render(<CreateCampaignForm onCreated={onCreated} onCancel={() => {}} />)

    await fillRequired(user)
    await setDeadline(VALID_DEADLINE)
    await user.click(screen.getByRole('button', { name: 'Create' }))
    expect(await screen.findByText(/Campaign created, but setup did not finish/u)).toBeInTheDocument()
    view.unmount()

    render(<CreateCampaignForm onCreated={onCreated} onCancel={() => {}} />)
    expect(await screen.findByText(/Your campaign was created, but its setup did not finish/u)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Resume setup' }))

    expect(registerCampaignMock).toHaveBeenCalledWith(99n, { address: 'ADDRESS', signer: {} })
    expect(onCreated).toHaveBeenCalledWith(99n)
    expect(screen.queryByRole('button', { name: 'Resume setup' })).not.toBeInTheDocument()
  })

  it('scopes the pending registration to the connected wallet', async () => {
    stubPinning()
    createCampaignMock.mockResolvedValue(createResult({ ok: false, error: new SdkError('unknown', 'offline') }))
    const user = userEvent.setup()
    const { rerender } = render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await fillRequired(user)
    await setDeadline(VALID_DEADLINE)
    await user.click(screen.getByRole('button', { name: 'Create' }))
    expect(await screen.findByText(/Your campaign was created, but its setup did not finish/u)).toBeInTheDocument()

    useWalletMock.mockReturnValue({
      activeAddress: 'OTHER',
      activeWallet: { disconnect: disconnectMock, canSignData: true },
      signData: signDataMock,
      transactionSigner: {},
    })
    rerender(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)
    expect(screen.queryByText(/Your campaign was created/u)).not.toBeInTheDocument()

    useWalletMock.mockReturnValue({
      activeAddress: 'ADDRESS',
      activeWallet: { disconnect: disconnectMock, canSignData: true },
      signData: signDataMock,
      transactionSigner: {},
    })
    rerender(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)
    expect(await screen.findByText(/Your campaign was created, but its setup did not finish/u)).toBeInTheDocument()
  })

  it('dismisses a pending registration and clears it from storage', async () => {
    stubPinning()
    createCampaignMock.mockResolvedValue(createResult({ ok: false, error: new SdkError('unknown', 'offline') }))
    const user = userEvent.setup()
    const view = render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await fillRequired(user)
    await setDeadline(VALID_DEADLINE)
    await user.click(screen.getByRole('button', { name: 'Create' }))
    expect(await screen.findByText(/Your campaign was created, but its setup did not finish/u)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByText(/Your campaign was created/u)).not.toBeInTheDocument()
    view.unmount()

    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)
    await waitFor(() => {
      expect(screen.queryByText(/Your campaign was created/u)).not.toBeInTheDocument()
    })
  })

  it('shows no pending registration without a connected wallet', () => {
    useWalletMock.mockReturnValue({ activeAddress: null, activeWallet: null, signData: signDataMock, transactionSigner: null })
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    expect(screen.queryByText(/Your campaign was created/u)).not.toBeInTheDocument()
  })

  it('deletes a campaign whose setup did not finish to recover the locked ALGO', async () => {
    stubPinning()
    createCampaignMock.mockResolvedValue(createResult({ ok: false, error: new SdkError('unknown', 'offline') }))
    deleteCampaignMock.mockResolvedValue({ txIds: ['DELETETX'], confirmedRound: 99n })
    const user = userEvent.setup()
    const view = render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await fillRequired(user)
    await setDeadline(VALID_DEADLINE)
    await user.click(screen.getByRole('button', { name: 'Create' }))
    expect(await screen.findByText(/Your campaign was created, but its setup did not finish/u)).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Delete campaign' }))
    await user.click(screen.getByRole('button', { name: 'Confirm delete' }))

    expect(deleteCampaignMock).toHaveBeenCalledWith(99n, { address: 'ADDRESS', signer: {} })
    expect(syncCatalogCampaignMock).toHaveBeenCalledWith(99n)
    expect(await screen.findByRole('status')).toHaveTextContent(/Campaign deleted\. The locked ALGO returns/u)
    expect(screen.queryByText(/Your campaign was created/u)).not.toBeInTheDocument()

    view.unmount()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)
    await waitFor(() => {
      expect(screen.queryByText(/Your campaign was created/u)).not.toBeInTheDocument()
    })
  })

  it('keeps the pending registration when the delete fails', async () => {
    stubPinning()
    createCampaignMock.mockResolvedValue(createResult({ ok: false, error: new SdkError('unknown', 'offline') }))
    deleteCampaignMock.mockRejectedValue(new Error('boom'))
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await fillRequired(user)
    await setDeadline(VALID_DEADLINE)
    await user.click(screen.getByRole('button', { name: 'Create' }))
    expect(await screen.findByText(/Your campaign was created, but its setup did not finish/u)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Delete campaign' }))
    await user.click(screen.getByRole('button', { name: 'Confirm delete' }))

    expect(await screen.findByText(/Could not delete the campaign/u)).toBeInTheDocument()
    expect(screen.getByText(/Your campaign was created, but its setup did not finish/u)).toBeInTheDocument()
  })

  it('keeps the Resume setup label while a delete is in flight', async () => {
    stubPinning()
    createCampaignMock.mockResolvedValue(createResult({ ok: false, error: new SdkError('unknown', 'offline') }))
    let resolveDelete: ((value: Awaited<ReturnType<typeof deleteCampaign>>) => void) | undefined
    deleteCampaignMock.mockReturnValue(
      new Promise<Awaited<ReturnType<typeof deleteCampaign>>>((resolve) => {
        resolveDelete = resolve
      }),
    )
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await fillRequired(user)
    await setDeadline(VALID_DEADLINE)
    await user.click(screen.getByRole('button', { name: 'Create' }))
    expect(await screen.findByText(/Your campaign was created, but its setup did not finish/u)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Delete campaign' }))
    await user.click(screen.getByRole('button', { name: 'Confirm delete' }))

    expect(screen.getByRole('button', { name: 'Resume setup' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Resuming…' })).not.toBeInTheDocument()

    await act(async () => {
      required(resolveDelete, 'delete was not submitted')({ txIds: ['DELETETX'] })
      await Promise.resolve()
    })
  })

  it('keeps the campaign when the delete confirmation is dismissed', async () => {
    stubPinning()
    createCampaignMock.mockResolvedValue(createResult({ ok: false, error: new SdkError('unknown', 'offline') }))
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await fillRequired(user)
    await setDeadline(VALID_DEADLINE)
    await user.click(screen.getByRole('button', { name: 'Create' }))
    expect(await screen.findByText(/Your campaign was created, but its setup did not finish/u)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Delete campaign' }))
    await user.click(screen.getByRole('button', { name: 'Keep campaign' }))

    expect(deleteCampaignMock).not.toHaveBeenCalled()
    expect(screen.getByText(/Your campaign was created, but its setup did not finish/u)).toBeInTheDocument()
  })

  it('shows an error for a goal below the contract minimum', async () => {
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await fillRequired(user, 'My first novel', '0.05')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(/Goal must be at least 0.1 ALGO/u)
    expect(alert).toHaveClass('text-danger')
    const goal = screen.getByLabelText(/Goal \(ALGO, required\)/u)
    expect(goal).toHaveAttribute('aria-invalid', 'true')
    expect(goal).toHaveAttribute('aria-describedby', 'create-goal-hint create-goal-error')
    expect(createCampaignMock).not.toHaveBeenCalled()
  })

  it('rejects a goal with more than six decimals', async () => {
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await fillRequired(user, 'My first novel', '1.1234567')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/Enter a valid goal in ALGO with up to 6 decimals/u)).toBeInTheDocument()
    expect(createCampaignMock).not.toHaveBeenCalled()
  })

  it('rejects a description over the backend cap', async () => {
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await fillRequired(user)
    fireEvent.change(screen.getByLabelText(/Description/u), { target: { value: 'x'.repeat(2_001) } })
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/Description must be 2000 characters or fewer/u)).toBeInTheDocument()
    expect(createCampaignMock).not.toHaveBeenCalled()
  })

  it('ignores surrounding whitespace when checking the title cap', async () => {
    stubPinning()
    createCampaignMock.mockResolvedValue(createResult())
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await fillRequired(user, 'ignored')
    fireEvent.change(screen.getByLabelText(/Title/u), { target: { value: `${' '.repeat(200)}${'x'.repeat(123)}` } })
    await setDeadline(VALID_DEADLINE)
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(createCampaignMock).toHaveBeenCalledWith(
      { address: 'ADDRESS', signer: {} },
      'x'.repeat(123),
      'ipfs://QmMeta',
      10_000_000n,
      VALID_DEADLINE,
    )
    expect(screen.queryByText(/Title must be/u)).not.toBeInTheDocument()
  })

  it.each(['VITE_REGISTRY_APP_ID', 'VITE_VAULT_APP_ID'])('blocks creation before uploads when %s is zero', async (key) => {
    vi.stubEnv(key, '0')
    const fetchMock = mockFetch()
    vi.stubGlobal('fetch', fetchMock)
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await fillRequired(user)
    await setDeadline(VALID_DEADLINE)
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/Campaign creation is unavailable on this deployment/u)).toBeInTheDocument()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(createCampaignMock).not.toHaveBeenCalled()
  })

  it('blocks creation when the wallet balance cannot be read', async () => {
    fetchSpendableBalanceMock.mockRejectedValue(new Error('offline'))
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await fillRequired(user)
    await setDeadline(VALID_DEADLINE)
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/Could not read your wallet balance/u)).toBeInTheDocument()
    expect(createCampaignMock).not.toHaveBeenCalled()
  })

  it('blocks creation before uploads when the wallet cannot cover the locked capital', async () => {
    const fetchMock = mockFetch()
    vi.stubGlobal('fetch', fetchMock)
    fetchSpendableBalanceMock.mockResolvedValue(100_000n)
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await fillRequired(user)
    await setDeadline(VALID_DEADLINE)
    await user.click(screen.getByRole('button', { name: 'Create' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(/at least 0.56 ALGO/u)
    expect(alert).toHaveClass('text-danger')
    expect(screen.getByLabelText(/Goal \(ALGO, required\)/u)).not.toHaveAttribute('aria-invalid')
    expect(fetchMock).not.toHaveBeenCalled()
    expect(createCampaignMock).not.toHaveBeenCalled()
  })

  it('shows an error for a goal above the total ALGO supply', async () => {
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await fillRequired(user, 'My first novel', '10000000001')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/Goal must be 10 billion ALGO or less/u)).toBeInTheDocument()
  })

  it('shows an error for a title longer than 123 bytes', async () => {
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await fillRequired(user, 'x'.repeat(124))
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/Title must be 123 bytes or fewer/u)).toBeInTheDocument()
  })

  it('shows an error when the uploaded URI is longer than 117 bytes', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ nonce: 'cover-nonce' }) })
        .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ address: 'ADDRESS' }) })
        .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ cid: 'QmCover' }) })
        .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ cid: `Q${'x'.repeat(200)}` }) }),
    )
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await fillRequired(user)
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/details are too long to store/u)).toBeInTheDocument()
  })

  it('rejects a deadline below the one-day minimum', async () => {
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await fillRequired(user)
    await setDeadline(CHAIN_NOW + DAY_SECONDS)
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/End date must be at least 1 day after the campaign starts/u)).toBeInTheDocument()
    expect(createCampaignMock).not.toHaveBeenCalled()
  })

  it('accepts a deadline at the picker minimum', async () => {
    stubPinning()
    createCampaignMock.mockResolvedValue(createResult())
    const onCreated = vi.fn<(appId: bigint) => void>()
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={onCreated} onCancel={() => {}} />)

    await fillRequired(user)
    const atMinimum = CHAIN_NOW + DAY_SECONDS + 300n
    await setDeadline(atMinimum)
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(createCampaignMock).toHaveBeenCalledWith(
      { address: 'ADDRESS', signer: {} },
      'My first novel',
      'ipfs://QmMeta',
      10_000_000n,
      atMinimum,
    )
    expect(onCreated).toHaveBeenCalledWith(99n)
  })

  it('rejects a deadline above the 180-day maximum', async () => {
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await fillRequired(user)
    await setDeadline(CHAIN_NOW + 180n * DAY_SECONDS + 60n)
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/End date must be 180 days or less after the campaign starts/u)).toBeInTheDocument()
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

  it('updates the start and deadline bounds and helper copy when a start time is chosen', async () => {
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)
    const startInput = screen.getByLabelText(/Start date and time/u)
    const deadlineInput = screen.getByLabelText(/End date and time/u)
    await waitFor(() => {
      expect(startInput).toHaveAttribute('min', toDateTimeLocal(CHAIN_NOW + 300n))
    })
    expect(startInput).toHaveAttribute('max', toDateTimeLocal(CHAIN_NOW + 90n * DAY_SECONDS))
    expect(deadlineInput).toHaveAttribute('min', toDateTimeLocal(CHAIN_NOW + DAY_SECONDS + 300n))
    expect(screen.getByText(/Must be at least 5 minutes from now and at most 90 days out\./u)).toBeInTheDocument()

    setStartsAt(STARTS_AT_SECONDS)

    expect(deadlineInput).toHaveAttribute('min', toDateTimeLocal(STARTS_AT_SECONDS + DAY_SECONDS))
    expect(deadlineInput).toHaveAttribute('max', toDateTimeLocal(STARTS_AT_SECONDS + 180n * DAY_SECONDS))
    expect(screen.getByText(textContaining(`Starts ${formatDeadline(STARTS_AT_SECONDS)}.`))).toBeInTheDocument()
    expect(
      screen.getByText(
        textContaining(
          `Between ${formatDeadline(STARTS_AT_SECONDS + DAY_SECONDS)} and ${formatDeadline(STARTS_AT_SECONDS + 180n * DAY_SECONDS)}.`,
        ),
      ),
    ).toBeInTheDocument()

    fireEvent.change(startInput, { target: { value: '' } })

    expect(deadlineInput).toHaveAttribute('min', toDateTimeLocal(CHAIN_NOW + DAY_SECONDS + 300n))
    expect(deadlineInput).toHaveAttribute('max', toDateTimeLocal(CHAIN_NOW + 180n * DAY_SECONDS))
    expect(screen.getByText(/Leave blank to start immediately\./u)).toBeInTheDocument()
    expect(screen.getByText(/Between 1 and 180 days from now\./u)).toBeInTheDocument()
  })

  it('rounds picker bounds to whole minutes around a non-aligned chain time', async () => {
    fetchChainTimestampMock.mockResolvedValueOnce(CHAIN_NOW + 30n)
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)
    const startInput = screen.getByLabelText(/Start date and time/u)
    const deadlineInput = screen.getByLabelText(/End date and time/u)

    await waitFor(() => {
      expect(startInput).toHaveAttribute('min', toDateTimeLocal(CHAIN_NOW + 360n))
    })
    expect(startInput).toHaveAttribute('max', toDateTimeLocal(CHAIN_NOW + 90n * DAY_SECONDS))
    expect(deadlineInput).toHaveAttribute('min', toDateTimeLocal(CHAIN_NOW + DAY_SECONDS + 360n))
    expect(deadlineInput).toHaveAttribute('max', toDateTimeLocal(CHAIN_NOW + 180n * DAY_SECONDS))
  })

  it('keeps a typed start time while the chain time is loading', async () => {
    let resolveNow: ((value: bigint) => void) | undefined
    fetchChainTimestampMock.mockReturnValueOnce(
      new Promise<bigint>((resolve) => {
        resolveNow = resolve
      }),
    )
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)
    const deadlineInput = screen.getByLabelText(/End date and time/u)

    expect(screen.getByText(/Leave blank to start immediately\./u)).toBeInTheDocument()
    expect(screen.getByText(/Between 1 and 180 days after the campaign starts\./u)).toBeInTheDocument()
    setStartsAt(STARTS_AT_SECONDS)
    expect(screen.getByText(textContaining(`Starts ${formatDeadline(STARTS_AT_SECONDS)}.`))).toBeInTheDocument()
    expect(deadlineInput).not.toHaveAttribute('min')

    await act(async () => {
      required(resolveNow, 'chain time was not requested')(CHAIN_NOW)
      await Promise.resolve()
    })
    expect(deadlineInput).toHaveAttribute('min', toDateTimeLocal(STARTS_AT_SECONDS + DAY_SECONDS))
  })

  it('passes optional start time and funding cap to the create call', async () => {
    stubPinning()
    createCampaignMock.mockResolvedValue(createResult())
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await fillRequired(user)
    await setDeadline(VALID_DEADLINE)
    await user.type(screen.getByLabelText(/Max Goal/u), '15')
    setStartsAt(STARTS_AT_SECONDS)
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(createCampaignMock).toHaveBeenCalledWith(
      { address: 'ADDRESS', signer: {} },
      'My first novel',
      'ipfs://QmMeta',
      10_000_000n,
      VALID_DEADLINE,
      { startsAtSeconds: STARTS_AT_SECONDS, hardCapMicroAlgos: 15_000_000n },
    )
  })

  it('passes only the scheduled start when no funding cap is set', async () => {
    stubPinning()
    createCampaignMock.mockResolvedValue(createResult())
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await fillRequired(user)
    await setDeadline(VALID_DEADLINE)
    setStartsAt(STARTS_AT_SECONDS)
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(createCampaignMock).toHaveBeenCalledWith(
      { address: 'ADDRESS', signer: {} },
      'My first novel',
      'ipfs://QmMeta',
      10_000_000n,
      VALID_DEADLINE,
      { startsAtSeconds: STARTS_AT_SECONDS },
    )
  })

  it('passes only the funding cap when no start time is set', async () => {
    stubPinning()
    createCampaignMock.mockResolvedValue(createResult())
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await fillRequired(user)
    await setDeadline(VALID_DEADLINE)
    await user.type(screen.getByLabelText(/Max Goal/u), '15')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(createCampaignMock).toHaveBeenCalledWith(
      { address: 'ADDRESS', signer: {} },
      'My first novel',
      'ipfs://QmMeta',
      10_000_000n,
      VALID_DEADLINE,
      { hardCapMicroAlgos: 15_000_000n },
    )
  })

  it('rejects a start time in the past', async () => {
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await fillRequired(user)
    await setDeadline(VALID_DEADLINE)
    setStartsAt(CHAIN_NOW - 60n)
    expect(screen.getByText(/Choose a valid start date and time to see the allowed end date range\./u)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/Start date must be at least 5 minutes from now/u)).toBeInTheDocument()
    expect(createCampaignMock).not.toHaveBeenCalled()
  })

  it('rejects a start time more than 90 days out', async () => {
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await fillRequired(user)
    await setDeadline(VALID_DEADLINE)
    setStartsAt(CHAIN_NOW + 91n * DAY_SECONDS)
    expect(screen.getByText(/Choose a valid start date and time to see the allowed end date range\./u)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/Start date must be 90 days or less from now/u)).toBeInTheDocument()
    expect(createCampaignMock).not.toHaveBeenCalled()
  })

  it('rejects a funding cap below the goal', async () => {
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await fillRequired(user)
    await user.type(screen.getByLabelText(/Max Goal/u), '9')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/Max Goal must be at least the goal/u)).toBeInTheDocument()
    expect(createCampaignMock).not.toHaveBeenCalled()
  })

  it('sets a default deadline after loading the chain time', async () => {
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)
    const input = screen.getByLabelText(/End date and time/u)

    await waitFor(() => {
      expect(input).toHaveValue(toDateTimeLocal(VALID_DEADLINE))
    })
  })

  it('shows a message when the chain time cannot be loaded', async () => {
    const failure = new Error('offline')
    fetchChainTimestampMock.mockRejectedValueOnce(failure)
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    expect(await screen.findByText(/Could not read the chain time/u)).toBeInTheDocument()
    expect(logErrorMock).toHaveBeenCalledWith('create-chain-time', failure)
  })

  it('keeps a deadline the user picked before the chain time arrives', async () => {
    let resolveNow: ((value: bigint) => void) | undefined
    fetchChainTimestampMock.mockReturnValueOnce(
      new Promise<bigint>((resolve) => {
        resolveNow = resolve
      }),
    )
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)
    const input = screen.getByLabelText(/End date and time/u)
    const picked = CHAIN_NOW + 10n * DAY_SECONDS
    fireEvent.change(input, { target: { value: toDateTimeLocal(picked) } })

    await act(async () => {
      required(resolveNow, 'chain time was not requested')(CHAIN_NOW)
      await Promise.resolve()
    })
    expect(input).toHaveValue(toDateTimeLocal(picked))
  })

  it('ignores the chain time when unmounted before it resolves', async () => {
    let resolveNow: ((value: bigint) => void) | undefined
    fetchChainTimestampMock.mockReturnValueOnce(
      new Promise<bigint>((resolve) => {
        resolveNow = resolve
      }),
    )
    const { unmount } = render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)
    unmount()

    await act(async () => {
      required(resolveNow, 'chain time was not requested')(CHAIN_NOW)
      await Promise.resolve()
    })
    expect(fetchChainTimestampMock).toHaveBeenCalledOnce()
  })

  it('ignores a chain-time failure after unmount', async () => {
    let rejectNow: ((reason: unknown) => void) | undefined
    fetchChainTimestampMock.mockReturnValueOnce(
      new Promise<bigint>((_, reject) => {
        rejectNow = reject
      }),
    )
    const { unmount } = render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)
    unmount()

    await act(async () => {
      required(rejectNow, 'chain time was not requested')(new Error('offline'))
      await Promise.resolve()
    })
    expect(fetchChainTimestampMock).toHaveBeenCalledOnce()
    expect(logErrorMock).not.toHaveBeenCalled()
  })

  it('reports a missing deadline after a chain-time failure and submits after one is picked', async () => {
    stubPinning()
    fetchChainTimestampMock.mockRejectedValueOnce(new Error('offline'))
    createCampaignMock.mockResolvedValue(createResult())
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    expect(await screen.findByText(/Could not read the chain time/u)).toBeInTheDocument()
    await fillRequired(user)
    const deadline = screen.getByLabelText(/End date and time/u)
    expect(deadline).toHaveValue('')
    expect(screen.getByRole('button', { name: 'Create' })).toBeEnabled()
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(deadline).toHaveAttribute('aria-invalid', 'true')
    expect(deadline).toHaveAttribute('aria-describedby', 'create-deadline-hint create-deadline-error')
    expect(screen.getByText('Choose an end date and time.')).toBeInTheDocument()
    expect(createCampaignMock).not.toHaveBeenCalled()

    fireEvent.change(deadline, { target: { value: toDateTimeLocal(VALID_DEADLINE) } })
    expect(deadline).not.toHaveAttribute('aria-invalid')
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(createCampaignMock).toHaveBeenCalledWith(
      { address: 'ADDRESS', signer: {} },
      'My first novel',
      'ipfs://QmMeta',
      10_000_000n,
      VALID_DEADLINE,
    )
  })

  it('shows an error when creation fails', async () => {
    stubPinning()
    createCampaignMock.mockRejectedValue(new Error('boom'))
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await fillRequired(user)
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/Failed to create campaign/u)).toBeInTheDocument()
    expect(syncCatalogCampaignMock).not.toHaveBeenCalled()
  })

  it('suggests reconnecting when the wallet session is dead', async () => {
    stubPinning()
    createCampaignMock.mockRejectedValue(new Error('PeraWalletConnect was not initialized correctly.'))
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await fillRequired(user)
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/Connect your wallet again/u)).toBeInTheDocument()
    expect(disconnectMock).toHaveBeenCalledOnce()
  })

  it('tells the user to reconnect manually when there is no wallet to clear', async () => {
    stubPinning()
    useWalletMock.mockReturnValue({ activeAddress: 'ADDRESS', activeWallet: null, signData: signDataMock, transactionSigner: {} })
    createCampaignMock.mockRejectedValue(new Error('PeraWalletConnect was not initialized correctly.'))
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await fillRequired(user)
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/Disconnect and reconnect your wallet/u)).toBeInTheDocument()
  })

  it('reports a rejection plainly and logs the failure', async () => {
    stubPinning()
    createCampaignMock.mockRejectedValue(new Error('Transaction rejected by user'))
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await fillRequired(user)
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
        .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ address: 'ADDRESS' }) })
        .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ cid: 'QmCover' }) })
        .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ cid: 'QmMeta' }) }),
    )
    createCampaignMock.mockResolvedValue(createResult())
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await fillRequired(user)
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

  it('falls back to an empty network scope when the wallet has no CAIP id', async () => {
    stubPinning()
    useNetworkMock.mockReturnValue({ activeNetworkConfig: { caipChainId: undefined } })
    createCampaignMock.mockResolvedValue(createResult())
    const onCreated = vi.fn<(appId: bigint) => void>()
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={onCreated} onCancel={() => {}} />)

    await fillRequired(user)
    await setDeadline(VALID_DEADLINE)
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(onCreated).toHaveBeenCalledWith(99n)
  })

  it('shows a message when the metadata upload fails', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ nonce: 'cover-nonce' }) })
        .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ address: 'ADDRESS' }) })
        .mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ cid: 'QmCover' }) })
        .mockResolvedValueOnce({ status: 400, json: () => Promise.resolve({}) }),
    )
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await fillRequired(user)
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/Metadata pinning failed/u)).toBeInTheDocument()
    expect(logErrorMock).toHaveBeenCalledWith('create-upload-metadata', expect.any(Error))
    expect(logErrorMock.mock.calls.find(([action]) => action === 'create-upload-metadata')).toHaveLength(2)
  })

  it('shows a message when the cover upload fails', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal('fetch', mockFetch().mockResolvedValue({ status: 400, json: () => Promise.resolve({}) }))
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await fillRequired(user)
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/Could not start the upload/u)).toBeInTheDocument()
    expect(logErrorMock).toHaveBeenCalledWith('create-upload-cover', expect.any(Error))
    expect(logErrorMock.mock.calls.find(([action]) => action === 'create-upload-cover')).toHaveLength(2)
  })

  it('reports a wallet dismissal during upload as cancelled', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal('fetch', mockFetch().mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ nonce: 'abc123' }) }))
    signDataMock.mockRejectedValueOnce(new Error('modal_closed'))
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await fillRequired(user)
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/Transaction cancelled/u)).toBeInTheDocument()
  })

  it('shows the wallet rejection copy when signing fails', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal('fetch', mockFetch().mockResolvedValueOnce({ status: 200, json: () => Promise.resolve({ nonce: 'abc123' }) }))
    signDataMock.mockRejectedValueOnce(new Error('Transaction rejected by user'))
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await fillRequired(user)
    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(await screen.findByText(/Signature rejected in your wallet/u)).toBeInTheDocument()
  })

  it('shows a message when the backend is not configured', async () => {
    // Explicitly blank: the developer's own .env may set VITE_BACKEND_URL and Vite loads it into tests.
    vi.stubEnv('VITE_BACKEND_URL', '')
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)

    await fillRequired(user)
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

  it('rejects a cover larger than 5 MiB before upload', async () => {
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)
    const picker = screen.getByLabelText(/Choose cover/u)

    await user.upload(picker, new File([new Uint8Array(MAX_IMAGE_BYTES + 1)], 'large.png', { type: 'image/png' }))

    expect(await screen.findByText(/Cover images must be 5 MiB or smaller/u)).toBeInTheDocument()
    expect(screen.getByText('No file chosen')).toBeInTheDocument()
    expect(picker).toHaveAttribute('aria-invalid', 'true')
    expect(picker).toHaveAttribute('aria-describedby', 'create-cover-hint create-cover-error')
    expect(screen.getByText(/Cover images must be 5 MiB or smaller/u)).toHaveClass('text-danger')

    await user.click(screen.getByRole('button', { name: 'Create' }))
    expect(screen.getByText(/Cover images must be 5 MiB or smaller/u)).toBeInTheDocument()
    expect(screen.queryByText('Cover image is required.')).not.toBeInTheDocument()
  })

  it('accepts a cover at exactly 5 MiB', async () => {
    const user = userEvent.setup()
    render(<CreateCampaignForm onCreated={() => {}} onCancel={() => {}} />)
    const picker = screen.getByLabelText(/Choose cover/u)

    expect(picker).toHaveAttribute('accept', 'image/png,image/jpeg,image/webp,image/gif')
    await user.upload(picker, new File([new Uint8Array(MAX_IMAGE_BYTES)], 'limit.png', { type: 'image/png' }))

    expect(screen.getByText('limit.png')).toBeInTheDocument()
    expect(screen.queryByText(/Cover images must be 5 MiB or smaller/u)).not.toBeInTheDocument()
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

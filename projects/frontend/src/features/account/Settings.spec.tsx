import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearSession, clearSettingsCache } from '../../lib/backend'
import type * as Log from '../../lib/log'
import { logError } from '../../lib/log'
import type { FetchResult } from '../../test/fetch'
import { mockFetch } from '../../test/fetch'
import { required } from '../../test/required'
import type { WalletSignData } from '../../test/wallet'
import { mockNetwork, mockWallet } from '../../test/wallet'
import Settings from './Settings'

const useWalletMock = mockWallet()
const useNetworkMock = mockNetwork()
const signDataMock = vi.fn<WalletSignData>()
const logErrorMock = vi.mocked(logError)

vi.mock('@txnlab/use-wallet-react', () => ({
  useWallet: () => useWalletMock(),
  useNetwork: () => useNetworkMock(),
}))

vi.mock('../../lib/log', async (importOriginal) => {
  const actual = await importOriginal<typeof Log>()
  return {
    ...actual,
    logError: vi.fn<typeof logError>(),
  }
})

describe('Settings', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useWalletMock.mockReturnValue({
      activeAddress: 'ADDRESS',
      activeWallet: { disconnect: () => Promise.resolve() },
      signData: signDataMock,
    })
    useNetworkMock.mockReturnValue({ activeNetworkConfig: { caipChainId: 'algorand:testnet' } })
    signDataMock.mockResolvedValue({
      data: '',
      signer: new Uint8Array(),
      domain: '',
      signature: new Uint8Array([1, 2, 3]),
      authenticatorData: new Uint8Array([4, 5, 6]),
    })
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
  })

  afterEach(() => {
    clearSettingsCache()
    clearSession()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('asks to connect when disconnected', async () => {
    useWalletMock.mockReturnValue({ activeAddress: null })
    const onBack = vi.fn<() => void>()
    const user = userEvent.setup()
    render(<Settings onBack={onBack} />)

    expect(screen.getByText(/Connect your wallet to manage settings/u)).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Back' }))
    expect(onBack).toHaveBeenCalledOnce()
  })

  it('loads the saved settings into the form', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ nonce: 'abc123' }) })
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ address: 'ADDRESS' }) })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ notify_funded: false, notify_failed: true, theme: 'dark' }),
        }),
    )
    render(<Settings onBack={() => {}} />)

    await waitFor(() => {
      expect(screen.getByLabelText(/Funded campaigns/u)).not.toBeChecked()
    })
    expect(screen.getByLabelText(/Failed campaigns/u)).toBeChecked()
    expect(screen.getByRole('radio', { name: 'Dark' })).toBeChecked()
  })

  it('sets stable names and disables autofill on settings controls', async () => {
    vi.stubEnv('VITE_BACKEND_URL', '')
    render(<Settings onBack={() => {}} />)
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save Settings' })).toBeEnabled()
    })

    const funded = screen.getByLabelText(/Funded campaigns/u)
    expect(funded).toHaveAttribute('name', 'notifyFunded')
    expect(funded).toHaveAttribute('autocomplete', 'off')
    const failed = screen.getByLabelText(/Failed campaigns/u)
    expect(failed).toHaveAttribute('name', 'notifyFailed')
    expect(failed).toHaveAttribute('autocomplete', 'off')
    const dark = screen.getByRole('radio', { name: 'Dark' })
    expect(dark).toHaveAttribute('name', 'theme')
    expect(dark).toHaveAttribute('autocomplete', 'off')
  })

  it('resets the form when switching to a wallet with no settings', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ nonce: 'a' }) })
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ address: 'ADDRESS' }) })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ notify_funded: false, notify_failed: false, theme: 'dark' }),
        }),
    )
    const { rerender } = render(<Settings onBack={() => {}} />)
    await waitFor(() => {
      expect(screen.getByLabelText(/Funded campaigns/u)).not.toBeChecked()
    })

    vi.stubEnv('VITE_BACKEND_URL', '')
    useWalletMock.mockReturnValue({
      activeAddress: 'ADDRESS_B',
      activeWallet: { disconnect: () => Promise.resolve() },
      signData: signDataMock,
    })
    rerender(<Settings onBack={() => {}} />)

    await waitFor(() => {
      expect(screen.getByLabelText(/Funded campaigns/u)).toBeChecked()
    })
    expect(screen.getByLabelText(/Failed campaigns/u)).toBeChecked()
    expect(screen.getByRole('radio', { name: 'System' })).toBeChecked()
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save Settings' })).toBeEnabled()
    })
    await userEvent.setup().click(screen.getByRole('button', { name: 'Save Settings' }))
    expect(await screen.findByText('No changes.')).toBeInTheDocument()
  })

  it('falls back to the system theme for an unknown value', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ nonce: 'abc123' }) })
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ address: 'ADDRESS' }) })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ notify_funded: true, notify_failed: true, theme: 'neon' }),
        }),
    )
    render(<Settings onBack={() => {}} />)

    await waitFor(() => {
      expect(screen.getByRole('radio', { name: 'System' })).toBeChecked()
    })
  })

  it('saves toggled settings and shows success', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce({ ok: false, status: 404, json: () => Promise.resolve({}) })
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ nonce: 'abc123' }) })
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ address: 'ADDRESS' }) })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ notify_funded: false, notify_failed: true, theme: 'dark' }),
        }),
    )
    const user = userEvent.setup()
    render(<Settings onBack={() => {}} />)

    await user.click(screen.getByLabelText(/Funded campaigns/u))
    await user.click(screen.getByLabelText(/Failed campaigns/u))
    await user.click(screen.getByRole('radio', { name: 'Dark' }))
    await user.click(screen.getByRole('button', { name: 'Save Settings' }))

    expect(screen.getByRole('form', { name: 'Settings' })).toBeInTheDocument()
    expect(await screen.findByRole('status')).toHaveTextContent('Settings saved.')
    expect(screen.getByText('Dark')).toHaveClass('peer-focus-visible:ring-2', 'motion-reduce:transition-none')
  })

  it('saves only the settings the user changed', async () => {
    const fetchMock = mockFetch()
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ nonce: 'abc123' }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ address: 'ADDRESS' }) })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ notify_funded: true, notify_failed: true, theme: 'system' }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ notify_funded: false, notify_failed: true, theme: 'system' }),
      })
    vi.stubGlobal('fetch', fetchMock)
    const user = userEvent.setup()
    render(<Settings onBack={() => {}} />)

    await waitFor(() => {
      expect(screen.getByLabelText(/Funded campaigns/u)).toBeChecked()
    })
    await user.click(screen.getByLabelText(/Funded campaigns/u))
    await user.click(screen.getByRole('button', { name: 'Save Settings' }))

    expect(await screen.findByText('Settings saved.')).toBeInTheDocument()
    const { calls } = fetchMock.mock
    const saveInit = calls[3]?.[1]
    expect(saveInit?.body).toStrictEqual(JSON.stringify({ notify_funded: false }))
  })

  it('reports no changes when nothing was edited', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ nonce: 'abc123' }) })
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ address: 'ADDRESS' }) })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ notify_funded: true, notify_failed: true, theme: 'system' }),
        }),
    )
    const user = userEvent.setup()
    render(<Settings onBack={() => {}} />)

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save Settings' })).toBeEnabled()
    })
    await user.click(screen.getByRole('button', { name: 'Save Settings' }))

    expect(await screen.findByText('No changes.')).toBeInTheDocument()
  })

  it('shows an error when saving without a wallet object', async () => {
    useWalletMock.mockReturnValue({ activeAddress: 'ADDRESS', activeWallet: null })
    vi.stubGlobal('fetch', mockFetch().mockResolvedValue({ ok: false, status: 404, json: () => Promise.resolve({}) }))
    const user = userEvent.setup()
    render(<Settings onBack={() => {}} />)

    await user.click(screen.getByRole('button', { name: 'Save Settings' }))

    expect(await screen.findByText('Wallet not connected.')).toBeInTheDocument()
  })

  it('shows an error when saving fails', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce({ ok: false, status: 404, json: () => Promise.resolve({}) })
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ nonce: 'abc123' }) })
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ address: 'ADDRESS' }) })
        .mockResolvedValueOnce({ ok: false, status: 400, json: () => Promise.resolve({}) }),
    )
    const user = userEvent.setup()
    render(<Settings onBack={() => {}} />)

    await user.click(screen.getByLabelText(/Funded campaigns/u))
    await user.click(screen.getByRole('button', { name: 'Save Settings' }))

    expect(await screen.findByText('Saving failed. Try again.')).toBeInTheDocument()
    expect(logErrorMock).toHaveBeenCalledWith('settings-save', expect.any(Error))
  })

  it('goes back from the form', async () => {
    vi.stubGlobal('fetch', mockFetch().mockResolvedValue({ ok: false, status: 404, json: () => Promise.resolve({}) }))
    const onBack = vi.fn<() => void>()
    const user = userEvent.setup()
    render(<Settings onBack={onBack} />)

    await user.click(screen.getByRole('button', { name: '← Back' }))
    expect(onBack).toHaveBeenCalledOnce()
  })

  it('shows a load error and retries without wiping the form', async () => {
    const fetchMock = mockFetch()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ nonce: 'abc123' }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ address: 'ADDRESS' }) })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ notify_funded: false, notify_failed: true, theme: 'dark' }),
      })
    vi.stubGlobal('fetch', fetchMock)
    const user = userEvent.setup()
    render(<Settings onBack={() => {}} />)

    expect(await screen.findByText(/Could not load settings/u)).toBeInTheDocument()
    expect(logErrorMock).toHaveBeenCalledWith('settings-load', expect.any(Error))
    await user.click(screen.getByRole('button', { name: 'Retry' }))

    await waitFor(() => {
      expect(screen.getByLabelText(/Funded campaigns/u)).not.toBeChecked()
    })
    expect(screen.getByRole('radio', { name: 'Dark' })).toBeChecked()
    expect(screen.queryByText(/Could not load settings/u)).not.toBeInTheDocument()
  })

  it('keeps defaults without a backend', async () => {
    vi.stubEnv('VITE_BACKEND_URL', '')
    render(<Settings onBack={() => {}} />)

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Save Settings' })).toBeEnabled()
    })
    expect(screen.getByLabelText(/Funded campaigns/u)).toBeChecked()
    expect(screen.queryByText(/Could not load settings/u)).not.toBeInTheDocument()
  })

  it('shows a fallback message when saving throws without an error', async () => {
    vi.stubEnv('VITE_BACKEND_URL', 'http://backend')
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce({ ok: false, status: 404, json: () => Promise.resolve({}) })
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ nonce: 'abc123' }) })
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ address: 'ADDRESS' }) }),
    )
    signDataMock.mockRejectedValueOnce('nope')
    const user = userEvent.setup()
    render(<Settings onBack={() => {}} />)

    await user.click(screen.getByLabelText(/Funded campaigns/u))
    await user.click(screen.getByRole('button', { name: 'Save Settings' }))

    expect(await screen.findByText('Failed to save settings.')).toBeInTheDocument()
  })

  it('shows a load error when the settings payload is invalid', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch()
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ nonce: 'abc123' }) })
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ address: 'ADDRESS' }) })
        .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ notify_funded: false }) }),
    )
    render(<Settings onBack={() => {}} />)

    expect(await screen.findByText(/Could not load settings/u)).toBeInTheDocument()
  })

  it('does not reload when the wallet hook returns new signer functions', async () => {
    const fetchMock = mockFetch()
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ nonce: 'abc123' }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ address: 'ADDRESS' }) })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ notify_funded: true, notify_failed: true, theme: 'system' }),
      })
    vi.stubGlobal('fetch', fetchMock)
    useWalletMock.mockImplementation(() => ({
      activeAddress: 'ADDRESS',
      activeWallet: { disconnect: () => Promise.resolve() },
      signData: vi.fn<WalletSignData>(() =>
        Promise.resolve({
          data: '',
          signer: new Uint8Array(),
          domain: '',
          signature: new Uint8Array([1, 2, 3]),
          authenticatorData: new Uint8Array([4, 5, 6]),
        }),
      ),
      signTransactions: vi.fn<() => Promise<never>>(),
    }))
    const user = userEvent.setup()
    render(<Settings onBack={() => {}} />)
    await waitFor(() => {
      expect(screen.getByLabelText(/Funded campaigns/u)).toBeChecked()
    })

    await user.click(screen.getByLabelText(/Funded campaigns/u))

    expect(screen.getByLabelText(/Funded campaigns/u)).not.toBeChecked()
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('does not update the form when unmounted before a successful load finishes', async () => {
    let resolveSettings: ((value: { ok: boolean; status: number; json: () => Promise<unknown> }) => void) | undefined
    const fetchMock = mockFetch()
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ nonce: 'abc123' }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ address: 'ADDRESS' }) })
      .mockReturnValueOnce(
        new Promise<FetchResult>((resolve) => {
          resolveSettings = resolve
        }),
      )
    vi.stubGlobal('fetch', fetchMock)
    const { unmount } = render(<Settings onBack={() => {}} />)
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(3)
    })
    unmount()

    required(
      resolveSettings,
      'settings fetch was not called',
    )({ ok: true, status: 200, json: () => Promise.resolve({ notify_funded: false, notify_failed: false, theme: 'dark' }) })
    await new Promise((resolve) => {
      setTimeout(resolve, 10)
    })
  })

  it('does not show a load error after unmounting', async () => {
    let rejectSettings: ((reason: unknown) => void) | undefined
    const fetchMock = mockFetch()
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ nonce: 'abc123' }) })
      .mockResolvedValueOnce({ ok: true, status: 200, json: () => Promise.resolve({ address: 'ADDRESS' }) })
      .mockReturnValueOnce(
        new Promise<FetchResult>((_resolve, reject) => {
          rejectSettings = reject
        }),
      )
    vi.stubGlobal('fetch', fetchMock)
    const { unmount } = render(<Settings onBack={() => {}} />)
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(3)
    })
    unmount()

    required(rejectSettings, 'settings fetch was not called')(new Error('offline'))
    await new Promise((resolve) => {
      setTimeout(resolve, 10)
    })
  })
})

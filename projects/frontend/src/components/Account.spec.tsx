import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type * as Log from '../lib/log'
import { logError } from '../lib/log'
import { required } from '../test/required'
import { mockWallet } from '../test/wallet'
import type { getAlgoNetworkFromViteEnvironment } from '../utils/network/getAlgoClientConfigs'
import Account from './Account'

const useWalletMock = mockWallet()
const getAlgoNetworkMock = vi.fn<typeof getAlgoNetworkFromViteEnvironment>()
const getInformationMock = vi.fn<(address: string) => Promise<{ balance: { microAlgo: bigint } }>>()
const logErrorMock = vi.mocked(logError)

vi.mock('@txnlab/use-wallet-react', () => ({
  useWallet: () => useWalletMock(),
}))

vi.mock('../utils/network/getAlgoClientConfigs', () => ({
  getAlgoNetworkFromViteEnvironment: () => getAlgoNetworkMock(),
}))

vi.mock('../lib/algorand', () => ({
  algorand: { account: { getInformation: (...args: [string]) => getInformationMock(...args) } },
}))

vi.mock('../lib/log', async (importOriginal) => {
  const actual = await importOriginal<typeof Log>()
  return {
    ...actual,
    logError: vi.fn<typeof logError>(),
  }
})

describe('Account', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useWalletMock.mockReturnValue({ activeAddress: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789' })
    getAlgoNetworkMock.mockReturnValue('localnet')
    getInformationMock.mockResolvedValue({ balance: { microAlgo: 5_000_000n } })
  })

  it('renders the ellipsed address and network', () => {
    render(<Account />)
    const addressLink = screen.getByRole('link', { name: /Address:.*\(opens in a new tab\)/u })
    expect(addressLink).toHaveAttribute('target', '_blank')
    expect(screen.getByText('Network: localnet')).toBeInTheDocument()
  })

  it('renders the configured network', () => {
    getAlgoNetworkMock.mockReturnValue('testnet')
    render(<Account />)
    expect(screen.getByText('Network: testnet')).toBeInTheDocument()
  })

  it('renders the wallet balance', async () => {
    render(<Account />)
    expect(await screen.findByText('Balance: 5 ALGO')).toBeInTheDocument()
  })

  it('hides the balance and logs when the lookup fails', async () => {
    const failure = new Error('offline')
    getInformationMock.mockRejectedValue(failure)
    render(<Account />)
    await new Promise((r) => {
      setTimeout(r, 0)
    })
    expect(screen.queryByText(/Balance:/u)).not.toBeInTheDocument()
    expect(logErrorMock).toHaveBeenCalledWith('account-balance', failure)
  })

  it('renders without a balance when no wallet is connected', () => {
    useWalletMock.mockReturnValue({ activeAddress: null })
    render(<Account />)
    expect(screen.queryByText(/Balance:/u)).not.toBeInTheDocument()
    expect(getInformationMock).not.toHaveBeenCalled()
  })

  it('does not update the balance when unmounted before the lookup finishes', async () => {
    let resolveLookup: ((value: { balance: { microAlgo: bigint } }) => void) | undefined
    getInformationMock.mockReturnValue(
      new Promise((resolve) => {
        resolveLookup = resolve
      }),
    )
    const { unmount } = render(<Account />)
    unmount()

    required(resolveLookup, 'lookup was not called')({ balance: { microAlgo: 5_000_000n } })
    await new Promise((r) => {
      setTimeout(r, 0)
    })
    expect(screen.queryByText(/Balance:/u)).not.toBeInTheDocument()
  })
})

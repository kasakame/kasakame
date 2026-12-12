import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { required } from '../test/required'
import { mockWallet } from '../test/wallet'
import type { getAlgoNetworkFromViteEnvironment } from '../utils/network/getAlgoClientConfigs'
import Account from './Account'

const useWalletMock = mockWallet()
const getAlgoNetworkMock = vi.fn<typeof getAlgoNetworkFromViteEnvironment>()
const getInformationMock = vi.fn<(address: string) => Promise<{ balance: { microAlgo: bigint } }>>()

vi.mock('@txnlab/use-wallet-react', () => ({
  useWallet: () => useWalletMock(),
}))

vi.mock('../utils/network/getAlgoClientConfigs', () => ({
  getAlgoNetworkFromViteEnvironment: () => getAlgoNetworkMock(),
}))

vi.mock('../lib/algorand', () => ({
  algorand: { account: { getInformation: (...args: [string]) => getInformationMock(...args) } },
}))

describe('Account', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useWalletMock.mockReturnValue({ activeAddress: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789' })
    getAlgoNetworkMock.mockReturnValue('localnet')
    getInformationMock.mockResolvedValue({ balance: { microAlgo: 5_000_000n } })
  })

  it('renders the ellipsed address and network', () => {
    render(<Account />)
    expect(screen.getByText(/Address:/u)).toBeInTheDocument()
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

  it('hides the balance when the lookup fails', async () => {
    getInformationMock.mockRejectedValue(new Error('offline'))
    render(<Account />)
    await new Promise((r) => {
      setTimeout(r, 0)
    })
    expect(screen.queryByText(/Balance:/u)).not.toBeInTheDocument()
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

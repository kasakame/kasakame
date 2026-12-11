import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CliOptions } from '../options.js'
import { openCliSession } from './open-session.js'

const mnemonicSessionMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => unknown>())
const openWalletConnectionMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => unknown>())

vi.mock('./mnemonic/index.js', () => ({ mnemonicSession: mnemonicSessionMock }))
vi.mock('./wallet/index.js', () => ({ openWalletConnection: openWalletConnectionMock }))

const WALLET = { address: 'ADDRESS', signer: vi.fn<(...args: unknown[]) => unknown>() }

function options(overrides: Partial<CliOptions> = {}): CliOptions {
  return {
    command: 'refund',
    appId: 1n,
    network: 'testnet',
    signer: 'mnemonic',
    dryRun: false,
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('openCliSession', () => {
  it('opens the mnemonic signer without a relay connection', async () => {
    const close = vi.fn<() => void>()
    mnemonicSessionMock.mockResolvedValue({ wallet: WALLET, close })

    const session = await openCliSession(options({ mnemonicFile: '/tmp/mnemonic', address: 'ADDRESS' }))

    expect(mnemonicSessionMock).toHaveBeenCalledWith('/tmp/mnemonic', undefined, 'ADDRESS')
    expect(session.wallet).toBe(WALLET)
    await session.close()
    expect(close).toHaveBeenCalled()
    expect(openWalletConnectionMock).not.toHaveBeenCalled()
  })

  it('opens the WalletConnect session and exposes its close function', async () => {
    const close = vi.fn<(...args: unknown[]) => unknown>(async () => {})
    openWalletConnectionMock.mockResolvedValue({ info: {}, wallet: WALLET, close })

    const session = await openCliSession(options({ signer: 'wallet' }))

    expect(openWalletConnectionMock).toHaveBeenCalled()
    expect(session.wallet).toBe(WALLET)
    await session.close()
    expect(close).toHaveBeenCalled()
  })
})

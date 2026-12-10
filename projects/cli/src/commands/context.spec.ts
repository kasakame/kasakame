import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setCliLogLevel } from '../log.js'
import type { CliOptions } from '../options.js'
import { createCommandContext } from './context.js'

const openCliSessionMock = vi.hoisted(() => vi.fn<(...args: unknown[]) => unknown>())

vi.mock('../auth/open-session.js', () => ({ openCliSession: openCliSessionMock }))

const WALLET = { address: 'ADDRESS', signer: vi.fn<(...args: unknown[]) => unknown>() }

function options(): CliOptions {
  return { command: 'refund', appId: 1n, network: 'testnet', signer: 'mnemonic', dryRun: false }
}

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  setCliLogLevel(undefined)
  vi.restoreAllMocks()
})

describe('createCommandContext', () => {
  it('opens the signer once and closes it after use', async () => {
    const close = vi.fn<(...args: unknown[]) => unknown>(() => Promise.resolve())
    openCliSessionMock.mockResolvedValue({ wallet: WALLET, close })
    const context = createCommandContext(options())
    expect(openCliSessionMock).not.toHaveBeenCalled()

    const first = await context.session()
    const second = await context.session()
    expect(first).toBe(second)
    expect(openCliSessionMock).toHaveBeenCalledOnce()

    await context.close()
    expect(close).toHaveBeenCalledOnce()
  })

  it('does not open the signer when the command never asks for it', async () => {
    const context = createCommandContext(options())

    await context.close()

    expect(openCliSessionMock).not.toHaveBeenCalled()
  })

  it('swallows an open failure during cleanup', async () => {
    openCliSessionMock.mockRejectedValue(new Error('missing mnemonic'))
    const context = createCommandContext(options())

    await expect(context.session()).rejects.toThrow('missing mnemonic')
    await expect(context.close()).resolves.toBeUndefined()
  })

  it('swallows a close failure during cleanup and logs it at debug', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    setCliLogLevel('debug')
    openCliSessionMock.mockResolvedValue({
      wallet: WALLET,
      close: vi.fn<(...args: unknown[]) => unknown>(() => Promise.reject(new Error('relay down'))),
    })
    const context = createCommandContext(options())

    await context.session()
    await expect(context.close()).resolves.toBeUndefined()
    expect(errorSpy).toHaveBeenCalledWith('[cli:debug] session.close.failed {"error":{"name":"Error","message":"relay down"}}')
  })
})

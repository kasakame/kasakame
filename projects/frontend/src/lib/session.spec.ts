import { describe, expect, it, vi } from 'vitest'
import { ensureLiveSessionFor } from './session'

const wallet = { walletKey: 'defly' }

function managerWith(adapter: { resumeSession: () => Promise<unknown> } | undefined) {
  return { getWallet: vi.fn<(walletKey: string) => { resumeSession: () => Promise<unknown> } | undefined>().mockReturnValue(adapter) }
}

describe('ensureLiveSessionFor', () => {
  it('resolves without touching the manager when no wallet is active', async () => {
    const manager = managerWith({ resumeSession: vi.fn<() => Promise<unknown>>() })

    await expect(ensureLiveSessionFor(manager, null)).resolves.toBeUndefined()
    await expect(ensureLiveSessionFor(manager, undefined)).resolves.toBeUndefined()
    expect(manager.getWallet).not.toHaveBeenCalled()
  })

  it('resolves without signing when the adapter is gone', async () => {
    const manager = managerWith(undefined)

    await expect(ensureLiveSessionFor(manager, wallet)).resolves.toBeUndefined()
    expect(manager.getWallet).toHaveBeenCalledWith('defly')
  })

  it('resolves when the bridge revalidates', async () => {
    const resumeSession = vi.fn<() => Promise<unknown>>().mockResolvedValue(['ADDRESS'])
    const manager = managerWith({ resumeSession })

    await expect(ensureLiveSessionFor(manager, wallet)).resolves.toBeUndefined()
    expect(resumeSession).toHaveBeenCalledOnce()
  })

  it('throws a session-classified error with the original cause when the bridge is dead', async () => {
    const failure = new Error('No accounts found!')
    const resumeSession = vi.fn<() => Promise<unknown>>().mockRejectedValue(failure)
    const manager = managerWith({ resumeSession })

    await expect(ensureLiveSessionFor(manager, wallet)).rejects.toMatchObject({ message: 'Wallet session expired', cause: failure })
  })
})

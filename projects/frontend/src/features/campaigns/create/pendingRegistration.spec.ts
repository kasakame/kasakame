import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as Log from '../../../lib/log'
import { logWarn } from '../../../lib/log'
import type { PendingRegistrationScope } from './pendingRegistration'
import { clearPendingRegistration, loadPendingRegistration, savePendingRegistration } from './pendingRegistration'

const logWarnMock = vi.mocked(logWarn)

vi.mock('../../../lib/log', async (importOriginal) => {
  const actual = await importOriginal<typeof Log>()
  return {
    ...actual,
    logWarn: vi.fn<typeof logWarn>(),
  }
})

const SCOPE: PendingRegistrationScope = { network: 'algorand:testnet', registryAppId: 1001n, address: 'ADDRESS' }

function setRaw(raw: string): void {
  savePendingRegistration(SCOPE, 1n)
  const key = localStorage.key(0)
  if (key === null) throw new Error('storage key missing')
  localStorage.setItem(key, raw)
}

describe('pendingRegistration', () => {
  beforeEach(() => {
    logWarnMock.mockClear()
    localStorage.clear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
  })

  it('round-trips a pending entry and clears it', () => {
    expect(loadPendingRegistration(SCOPE)).toBeNull()
    savePendingRegistration(SCOPE, 42n)
    expect(loadPendingRegistration(SCOPE)).toStrictEqual({ appId: 42n })
    clearPendingRegistration(SCOPE)
    expect(loadPendingRegistration(SCOPE)).toBeNull()
  })

  it('scopes entries by network, registry, and creator', () => {
    savePendingRegistration(SCOPE, 42n)

    expect(loadPendingRegistration({ ...SCOPE, network: 'algorand:mainnet' })).toBeNull()
    expect(loadPendingRegistration({ ...SCOPE, registryAppId: 7n })).toBeNull()
    expect(loadPendingRegistration({ ...SCOPE, address: 'OTHER' })).toBeNull()
    expect(loadPendingRegistration(SCOPE)).toStrictEqual({ appId: 42n })
  })

  it('rejects malformed entries and logs warnings', () => {
    setRaw('not json')
    expect(loadPendingRegistration(SCOPE)).toBeNull()
    setRaw('null')
    expect(loadPendingRegistration(SCOPE)).toBeNull()
    setRaw('42')
    expect(loadPendingRegistration(SCOPE)).toBeNull()
    setRaw(JSON.stringify({ appId: 42 }))
    expect(loadPendingRegistration(SCOPE)).toBeNull()
    setRaw(JSON.stringify({ appId: 'nope' }))
    expect(loadPendingRegistration(SCOPE)).toBeNull()
    setRaw(JSON.stringify({ appId: '0' }))
    expect(loadPendingRegistration(SCOPE)).toBeNull()
    expect(logWarnMock).toHaveBeenCalledWith('pending-registration-parse', expect.any(Error))
  })

  it('ignores storage that throws and logs warnings', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(loadPendingRegistration(SCOPE)).toBeNull()
    expect(logWarnMock).toHaveBeenCalledWith('pending-registration-load', expect.any(Error))

    vi.restoreAllMocks()
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(() => {
      savePendingRegistration(SCOPE, 42n)
    }).not.toThrow()
    expect(logWarnMock).toHaveBeenCalledWith('pending-registration-save', expect.any(Error))

    vi.restoreAllMocks()
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(() => {
      clearPendingRegistration(SCOPE)
    }).not.toThrow()
    expect(logWarnMock).toHaveBeenCalledWith('pending-registration-clear', expect.any(Error))
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PendingRegistrationScope } from './pendingRegistration'
import { clearPendingRegistration, loadPendingRegistration, savePendingRegistration } from './pendingRegistration'

const SCOPE: PendingRegistrationScope = { network: 'algorand:testnet', registryAppId: 1001n, address: 'ADDRESS' }

function setRaw(raw: string): void {
  savePendingRegistration(SCOPE, 1n)
  const key = localStorage.key(0)
  if (key === null) throw new Error('storage key missing')
  localStorage.setItem(key, raw)
}

describe('pendingRegistration', () => {
  beforeEach(() => {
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

  it('rejects malformed entries', () => {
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
  })

  it('ignores storage that throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(loadPendingRegistration(SCOPE)).toBeNull()

    vi.restoreAllMocks()
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(() => {
      savePendingRegistration(SCOPE, 42n)
    }).not.toThrow()

    vi.restoreAllMocks()
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(() => {
      clearPendingRegistration(SCOPE)
    }).not.toThrow()
  })
})

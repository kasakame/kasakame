import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearPendingRegistration, loadPendingRegistration, savePendingRegistration } from './pendingRegistration'

function setRaw(raw: string): void {
  savePendingRegistration({ appId: 1n, creator: 'SEED' })
  const key = sessionStorage.key(0)
  if (key === null) throw new Error('storage key missing')
  sessionStorage.setItem(key, raw)
}

describe('pendingRegistration', () => {
  beforeEach(() => {
    sessionStorage.clear()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    sessionStorage.clear()
  })

  it('round-trips a pending entry and clears it', () => {
    expect(loadPendingRegistration()).toBeNull()
    savePendingRegistration({ appId: 42n, creator: 'ADDRESS' })
    expect(loadPendingRegistration()).toStrictEqual({ appId: 42n, creator: 'ADDRESS' })
    clearPendingRegistration()
    expect(loadPendingRegistration()).toBeNull()
  })

  it('rejects malformed entries', () => {
    setRaw('not json')
    expect(loadPendingRegistration()).toBeNull()
    setRaw('null')
    expect(loadPendingRegistration()).toBeNull()
    setRaw('42')
    expect(loadPendingRegistration()).toBeNull()
    setRaw(JSON.stringify({ appId: 42, creator: 'A' }))
    expect(loadPendingRegistration()).toBeNull()
    setRaw(JSON.stringify({ appId: '42', creator: 1 }))
    expect(loadPendingRegistration()).toBeNull()
    setRaw(JSON.stringify({ appId: 'nope', creator: 'A' }))
    expect(loadPendingRegistration()).toBeNull()
    setRaw(JSON.stringify({ appId: '0', creator: 'A' }))
    expect(loadPendingRegistration()).toBeNull()
    setRaw(JSON.stringify({ appId: '42', creator: '' }))
    expect(loadPendingRegistration()).toBeNull()
  })

  it('ignores storage that throws', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(loadPendingRegistration()).toBeNull()

    vi.restoreAllMocks()
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(() => {
      savePendingRegistration({ appId: 1n, creator: 'A' })
    }).not.toThrow()

    vi.restoreAllMocks()
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(() => {
      clearPendingRegistration()
    }).not.toThrow()
  })
})

import { afterEach, describe, expect, it } from 'vitest'
import { settingsCache } from './accountCache'
import { clearAccountCaches } from './index'

describe('clearAccountCaches', () => {
  afterEach(() => {
    clearAccountCaches()
  })

  it('drops the cached settings', () => {
    settingsCache.set('ADDRESS', null)
    clearAccountCaches()
    expect(settingsCache.has('ADDRESS')).toBe(false)
  })

  it('drops only the requested address', () => {
    settingsCache.set('ADDRESS-A', null)
    settingsCache.set('ADDRESS-B', null)
    clearAccountCaches('ADDRESS-A')
    expect(settingsCache.has('ADDRESS-A')).toBe(false)
    expect(settingsCache.has('ADDRESS-B')).toBe(true)
  })
})

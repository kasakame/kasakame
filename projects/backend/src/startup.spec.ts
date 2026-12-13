import { afterEach, describe, expect, it, vi } from 'vitest'
import { closePool } from './db.ts'
import { assertStartupConfig } from './startup.ts'

describe('assertStartupConfig', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('accepts a complete configuration', () => {
    vi.stubEnv('PINATA_JWT', 'test-jwt')
    expect(() => {
      assertStartupConfig()
    }).not.toThrow()
  })

  it('rejects missing secrets and app config', () => {
    vi.stubEnv('PINATA_JWT', 'test-jwt')
    vi.stubEnv('SESSION_SECRET', '')
    expect(() => {
      assertStartupConfig()
    }).toThrow(/SESSION_SECRET/u)

    vi.stubEnv('SESSION_SECRET', 'test-secret-0123456789abcdef0123456789')
    vi.stubEnv('APP_DOMAIN', '')
    expect(() => {
      assertStartupConfig()
    }).toThrow(/APP_DOMAIN/u)

    vi.stubEnv('APP_DOMAIN', 'localhost')
    vi.stubEnv('APP_URI', '')
    expect(() => {
      assertStartupConfig()
    }).toThrow(/APP_URI/u)
  })

  it('rejects placeholders and non-postgres URLs', async () => {
    vi.stubEnv('PINATA_JWT', 'change-me')
    expect(() => {
      assertStartupConfig()
    }).toThrow(/placeholder/u)

    vi.stubEnv('PINATA_JWT', 'test-jwt')
    await closePool()
    vi.stubEnv('DATABASE_URL', 'mysql://user:pass@localhost/kasakame')
    expect(() => {
      assertStartupConfig()
    }).toThrow(/postgres URL/u)
  })
})

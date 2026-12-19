import { afterEach, describe, expect, it, vi } from 'vitest'
import { closePool } from './db.ts'
import { assertStartupConfig, listenOptions } from './startup.ts'

describe('assertStartupConfig', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('accepts a complete configuration', () => {
    vi.stubEnv('PINATA_JWT', 'test-jwt')
    vi.stubEnv('PORT', '3001')
    vi.stubEnv('DB_POOL_MAX', '10')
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

    vi.stubEnv('APP_URI', 'http://localhost:5173')
    vi.stubEnv('PORT', '70000')
    expect(() => {
      assertStartupConfig()
    }).toThrow(/PORT must be an integer between 1 and 65535/u)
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

describe('listenOptions', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('defaults to loopback and port 3001 when unset or blank', () => {
    vi.stubEnv('HOST', undefined)
    vi.stubEnv('PORT', undefined)
    expect(listenOptions()).toStrictEqual({ host: '127.0.0.1', port: 3001 })

    vi.stubEnv('HOST', '   ')
    expect(listenOptions().host).toBe('127.0.0.1')
  })

  it('reads HOST and accepts ports in 1..65535', () => {
    vi.stubEnv('HOST', '0.0.0.0')
    vi.stubEnv('PORT', '8080')
    expect(listenOptions()).toStrictEqual({ host: '0.0.0.0', port: 8080 })
  })

  it('rejects non-integer and out-of-range PORT values', () => {
    for (const port of ['0', '65536', '-1', '12.5', 'abc', '']) {
      vi.stubEnv('PORT', port)
      expect(() => listenOptions()).toThrow(/PORT must be an integer between 1 and 65535/u)
    }
  })
})

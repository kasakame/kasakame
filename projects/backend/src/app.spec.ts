import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildApp, parseTrustProxy } from './app.ts'
import { pool } from './db.ts'

describe('parseTrustProxy', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('defaults to off', () => {
    expect(parseTrustProxy(undefined)).toBe(false)
    expect(parseTrustProxy('  ')).toBe(false)
    expect(parseTrustProxy(' , ')).toBe(false)
  })

  it('rejects a hop count', () => {
    expect(() => parseTrustProxy('1')).toThrow(/proxy addresses/u)
    expect(() => parseTrustProxy('0')).toThrow(/proxy addresses/u)
  })

  it('parses a proxy list', () => {
    expect(parseTrustProxy('127.0.0.1, 10.0.0.0/8')).toStrictEqual(['127.0.0.1', '10.0.0.0/8'])
    expect(parseTrustProxy('127.0.0.1,,10.0.0.0/8')).toStrictEqual(['127.0.0.1', '10.0.0.0/8'])
  })
})

describe('buildApp trustProxy', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('uses the forwarded client IP from a trusted proxy', async () => {
    vi.stubEnv('TRUST_PROXY', '127.0.0.1')
    const app = buildApp()
    app.get('/ip', (request) => ({ ip: request.ip }))

    const response = await app.inject({
      method: 'GET',
      url: '/ip',
      remoteAddress: '127.0.0.1',
      headers: { 'x-forwarded-for': '203.0.113.7' },
    })

    expect(response.json()).toStrictEqual({ ip: '203.0.113.7' })
  })

  it('ignores a forwarded IP from an untrusted peer', async () => {
    vi.stubEnv('TRUST_PROXY', '10.0.0.1')
    const app = buildApp()
    app.get('/ip', (request) => ({ ip: request.ip }))

    const response = await app.inject({
      method: 'GET',
      url: '/ip',
      remoteAddress: '127.0.0.1',
      headers: { 'x-forwarded-for': '203.0.113.7' },
    })

    expect(response.json()).toStrictEqual({ ip: '127.0.0.1' })
  })
})

describe('error handling and health', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('returns a generic 500 and logs unexpected failures', async () => {
    const app = buildApp()
    const logged = vi.spyOn(app.log, 'error')
    app.get('/boom', () => {
      throw new Error('database password leaked')
    })

    const response = await app.inject({ method: 'GET', url: '/boom' })

    expect(response.statusCode).toBe(500)
    expect(response.json()).toStrictEqual({ error: 'internal server error' })
    expect(logged).toHaveBeenCalled()
  })

  it('returns a generic 500 for errors that already carry a server status', async () => {
    const app = buildApp()
    app.get('/boom500', () => {
      throw Object.assign(new Error('upstream exploded'), { statusCode: 500 })
    })

    const response = await app.inject({ method: 'GET', url: '/boom500' })

    expect(response.statusCode).toBe(500)
    expect(response.json()).toStrictEqual({ error: 'internal server error' })
  })

  it('keeps Fastify client errors', async () => {
    const app = buildApp()

    const response = await app.inject({
      method: 'POST',
      url: '/auth/challenge',
      headers: { 'content-type': 'application/json' },
      payload: '{',
    })

    expect(response.statusCode).toBe(400)
    expect(response.json<{ error: unknown }>().error).toBeTypeOf('string')
  })

  it('checks database readiness on readiness routes', async () => {
    const app = buildApp()
    const failure = vi.spyOn(pool(), 'query').mockRejectedValueOnce(new Error('down'))

    const unavailable = await app.inject({ method: 'GET', url: '/health/ready' })
    failure.mockRestore()

    expect(unavailable.statusCode).toBe(503)
    expect(unavailable.json()).toStrictEqual({ status: 'unavailable' })
    expect((await app.inject({ method: 'GET', url: '/health/ready' })).statusCode).toBe(200)
    expect((await app.inject({ method: 'GET', url: '/health' })).statusCode).toBe(200)
  })

  it('answers liveness without querying the database', async () => {
    const app = buildApp()
    const query = vi.spyOn(pool(), 'query')

    const response = await app.inject({ method: 'GET', url: '/health/live' })

    expect(response.statusCode).toBe(200)
    expect(response.json()).toStrictEqual({ status: 'ok' })
    expect(query).not.toHaveBeenCalled()
  })

  it('rate-limits DB-backed readiness probes per IP', async () => {
    const app = buildApp()

    for (let index = 0; index < 30; index++) {
      const url = index % 2 === 0 ? '/health/ready' : '/health'
      expect((await app.inject({ method: 'GET', url })).statusCode).toBe(200)
    }

    const limited = await app.inject({ method: 'GET', url: '/health' })
    expect(limited.statusCode).toBe(429)
    expect(limited.json<{ error: string }>().error).toBe('Too many requests. Wait a minute and try again.')
    expect(limited.headers['retry-after']).toMatch(/^\d+$/u)
  })

  it('sets security headers on API responses', async () => {
    const app = buildApp()

    const response = await app.inject({ method: 'GET', url: '/health' })

    expect(response.headers['x-content-type-options']).toBe('nosniff')
    expect(response.headers['cache-control']).toBe('no-store')
    expect(response.headers['access-control-expose-headers']).toBe(
      'retry-after, x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset',
    )
  })
})

import { Writable } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildApp, requestIdFrom } from './app.ts'
import { closePool, createPool } from './db.ts'
import { keypair, sessionCookie, testApp, testConfig, testPool } from './test-fixtures.ts'

describe('buildApp trustProxy', () => {
  it('uses the forwarded client IP from a trusted proxy', async () => {
    const app = testApp({ trustProxy: ['127.0.0.1'] })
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
    const app = testApp({ trustProxy: ['10.0.0.1'] })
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
    const app = testApp()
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
    const app = testApp()
    app.get('/boom500', () => {
      throw Object.assign(new Error('upstream exploded'), { statusCode: 500 })
    })

    const response = await app.inject({ method: 'GET', url: '/boom500' })

    expect(response.statusCode).toBe(500)
    expect(response.json()).toStrictEqual({ error: 'internal server error' })
  })

  it('keeps Fastify client errors', async () => {
    const app = testApp()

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
    const app = testApp()
    const failure = vi.spyOn(testPool(), 'query').mockRejectedValueOnce(new Error('down'))

    const unavailable = await app.inject({ method: 'GET', url: '/health/ready' })
    failure.mockRestore()

    expect(unavailable.statusCode).toBe(503)
    expect(unavailable.json()).toStrictEqual({ status: 'unavailable' })
    expect((await app.inject({ method: 'GET', url: '/health/ready' })).statusCode).toBe(200)
    expect((await app.inject({ method: 'GET', url: '/health' })).statusCode).toBe(200)
  })

  it('answers liveness without querying the database', async () => {
    const app = testApp()
    const query = vi.spyOn(testPool(), 'query')

    const response = await app.inject({ method: 'GET', url: '/health/live' })

    expect(response.statusCode).toBe(200)
    expect(response.json()).toStrictEqual({ status: 'ok' })
    expect(query).not.toHaveBeenCalled()
  })

  it('rate-limits DB-backed readiness probes per IP', async () => {
    const app = testApp()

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
    const app = testApp()

    const response = await app.inject({ method: 'GET', url: '/health' })

    expect(response.headers['x-content-type-options']).toBe('nosniff')
    expect(response.headers['referrer-policy']).toBe('no-referrer')
    expect(response.headers['content-security-policy']).toBe("default-src 'none';frame-ancestors 'none'")
    expect(response.headers['cross-origin-resource-policy']).toBe('cross-origin')
    expect(response.headers['cache-control']).toBe('no-store')
  })

  it('allows only the configured frontend origin and varies by Origin', async () => {
    const app = testApp()

    const allowed = await app.inject({
      method: 'GET',
      url: '/health',
      headers: { origin: 'http://localhost:5173' },
    })
    const denied = await app.inject({
      method: 'GET',
      url: '/health',
      headers: { origin: 'https://evil.example' },
    })

    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:5173')
    expect(allowed.headers['access-control-allow-credentials']).toBe('true')
    expect(String(allowed.headers.vary)).toContain('Origin')
    expect(denied.headers['access-control-allow-origin']).toBeUndefined()
    expect(String(denied.headers.vary)).toContain('Origin')
  })

  it('enforces the configured Origin on all non-safe methods and exempts safe methods', async () => {
    const app = buildApp({ config: testConfig(), pool: testPool() })
    app.patch('/patch-check', () => ({ ok: true }))
    const { address } = keypair()

    const missing = await app.inject({ method: 'POST', url: '/auth/challenge', payload: { address } })
    expect(missing.statusCode).toBe(403)
    expect(missing.json()).toStrictEqual({ error: 'origin not allowed' })

    const evil = await app.inject({
      method: 'POST',
      url: '/auth/challenge',
      headers: { origin: 'https://evil.example' },
      payload: { address },
    })
    expect(evil.statusCode).toBe(403)
    expect(evil.json()).toStrictEqual({ error: 'origin not allowed' })

    const put = await app.inject({
      method: 'PUT',
      url: '/profiles',
      headers: { origin: 'https://evil.example' },
      payload: { display_name: 'Ghost' },
    })
    expect(put.statusCode).toBe(403)

    const del = await app.inject({ method: 'DELETE', url: '/profiles/me' })
    expect(del.statusCode).toBe(403)

    const patchMissing = await app.inject({ method: 'PATCH', url: '/patch-check' })
    expect(patchMissing.statusCode).toBe(403)
    const patchEvil = await app.inject({ method: 'PATCH', url: '/patch-check', headers: { origin: 'https://evil.example' } })
    expect(patchEvil.statusCode).toBe(403)
    const patchAllowed = await app.inject({ method: 'PATCH', url: '/patch-check', headers: { origin: 'http://localhost:5173' } })
    expect(patchAllowed.statusCode).toBe(200)

    expect((await app.inject({ method: 'GET', url: '/health/live' })).statusCode).toBe(200)
    expect((await app.inject({ method: 'HEAD', url: '/health/live' })).statusCode).toBe(200)
    expect((await app.inject({ method: 'OPTIONS', url: '/health/live' })).statusCode).not.toBe(403)

    const allowed = await app.inject({
      method: 'POST',
      url: '/auth/challenge',
      headers: { origin: 'http://localhost:5173' },
      payload: { address },
    })
    expect(allowed.statusCode).toBe(200)
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:5173')
    expect(allowed.headers['access-control-allow-credentials']).toBe('true')
  })

  it('rejects image/* bodies with 415 on non-image routes', async () => {
    const app = testApp()
    const auth = await sessionCookie(app)
    const body = Buffer.from([0x89, 0x50, 0x4e, 0x47])

    const challenge = await app.inject({
      method: 'POST',
      url: '/auth/challenge',
      headers: { 'content-type': 'image/png' },
      payload: body,
    })
    const metadata = await app.inject({
      method: 'POST',
      url: '/uploads/metadata',
      headers: { cookie: auth, 'content-type': 'image/png' },
      payload: body,
    })

    expect(challenge.statusCode).toBe(415)
    expect(metadata.statusCode).toBe(415)
  })

  it('normalizes APP_URI to its origin for CORS', async () => {
    const app = testApp({ appUri: 'http://localhost:5173/' })

    const response = await app.inject({
      method: 'GET',
      url: '/health',
      headers: { origin: 'http://localhost:5173' },
    })

    expect(response.headers['access-control-allow-origin']).toBe('http://localhost:5173')
  })

  it('caches preflight responses for the allowed origin', async () => {
    const app = testApp()

    const preflight = await app.inject({
      method: 'OPTIONS',
      url: '/uploads',
      headers: {
        origin: 'http://localhost:5173',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type, x-request-id',
      },
    })

    expect(preflight.statusCode).toBe(204)
    expect(preflight.headers['access-control-allow-origin']).toBe('http://localhost:5173')
    expect(preflight.headers['access-control-allow-credentials']).toBe('true')
    expect(preflight.headers['access-control-allow-methods']).toBe('GET, POST, PUT, DELETE, OPTIONS')
    expect(preflight.headers['access-control-allow-headers']).toBe('content-type, x-request-id')
    expect(preflight.headers['access-control-expose-headers']).toBe(
      'retry-after, x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, x-request-id',
    )
    expect(preflight.headers['access-control-max-age']).toBe('600')
    expect(preflight.headers['cache-control']).toBe('max-age=600')
    expect(String(preflight.headers.vary)).toContain('Origin')
  })

  it('keeps auth and authenticated responses uncached', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const auth = await sessionCookie(app, address, sk)

    const me = await app.inject({ method: 'GET', url: '/me', headers: { cookie: auth } })
    const challenge = await app.inject({ method: 'POST', url: '/auth/challenge', payload: { address } })

    expect(me.headers['cache-control']).toBe('no-store')
    expect(challenge.headers['cache-control']).toBe('no-store')
  })
})

describe('logging, request IDs, and pool lifecycle', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('configures the logger level from config', () => {
    const app = buildApp({ config: testConfig({ logLevel: 'debug' }), pool: testPool() })

    expect(app.log.level).toBe('debug')
  })

  it('redacts request and child logger fields through Fastify', async () => {
    const lines: string[] = []
    const stream = new Writable({
      write(chunk: Buffer, _encoding, callback) {
        lines.push(chunk.toString())
        callback()
      },
    })
    const app = buildApp({ config: testConfig({ logLevel: 'info' }), pool: testPool(), logStream: stream })
    app.get('/log', (request) => {
      request.log.info({ email: 'request@example.com', contact: { verification_token: 'request-token' } }, 'request log')
      request.log.child({ email: 'route-child@example.com', token: 'route-child-token' }).info('route child log')
      return { ok: true }
    })

    const response = await app.inject({ method: 'GET', url: '/log' })

    expect(response.statusCode).toBe(200)
    const output = lines.join('')
    expect(output).not.toContain('@example.com')
    expect(output).not.toContain('request-token')
    expect(output).not.toContain('route-child-token')
    expect(output).toContain('[Redacted]')
  })

  it('accepts a safe incoming request ID and generates UUIDs otherwise', async () => {
    const app = testApp()
    app.get('/request-id', (request) => ({ id: request.id }))

    const supplied = await app.inject({ method: 'GET', url: '/request-id', headers: { 'x-request-id': 'edge-42' } })
    expect(supplied.json()).toStrictEqual({ id: 'edge-42' })
    expect(supplied.headers['x-request-id']).toBe('edge-42')

    expect(requestIdFrom({ 'x-request-id': ['edge-1', 'edge-2'] })).toBe('edge-1')

    for (const headers of [{}, { 'x-request-id': 'bad id' }, { 'x-request-id': '' }]) {
      const generated = await app.inject({ method: 'GET', url: '/request-id', headers })
      const { id } = generated.json<{ id: string }>()
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u)
      expect(generated.headers['x-request-id']).toBe(id)
    }
  })

  it('logs idle pool errors through Pino and drains the pool on close', async () => {
    const pool = createPool({ databaseUrl: testConfig().databaseUrl, dbPoolMax: 1 })
    const app = buildApp({ config: testConfig(), pool })
    const logged = vi.spyOn(app.log, 'error')
    const end = vi.spyOn(pool, 'end')
    const error = new Error('idle client dropped')

    pool.emit('error', error)

    expect(logged).toHaveBeenCalledWith({ err: error }, 'postgres pool error')
    await app.close()
    expect(end).toHaveBeenCalledTimes(1)
    expect(pool.listenerCount('error')).toBe(0)
    await closePool(pool)
  })
})

import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildApp, parseTrustProxy } from './app.ts'

function trustRule(value: string): (address: string, hop: number) => boolean {
  const rule = parseTrustProxy(value)
  if (typeof rule !== 'function') throw new Error('expected a trust function')
  return rule
}

describe('parseTrustProxy', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('defaults to off', () => {
    expect(parseTrustProxy(undefined)).toBe(false)
    expect(parseTrustProxy('  ')).toBe(false)
    expect(parseTrustProxy(' , ')).toBe(false)
    expect(parseTrustProxy('0')).toBe(false)
  })

  it('parses a hop count', () => {
    const one = trustRule('1')
    expect(one('127.0.0.1', 0)).toBe(true)
    expect(one('203.0.113.7', 1)).toBe(false)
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

  it('uses the forwarded client IP from a trusted hop', async () => {
    vi.stubEnv('TRUST_PROXY', '1')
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

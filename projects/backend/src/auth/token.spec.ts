import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildApp } from '../app.ts'
import { assertGenesisHash, assertSessionSecret } from './config.ts'

describe('session token', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('rejects missing and invalid tokens on protected routes', async () => {
    const app = buildApp()

    const missing = await app.inject({ method: 'GET', url: '/me' })
    expect(missing.statusCode).toBe(401)
    const bogus = await app.inject({ method: 'GET', url: '/me', headers: { authorization: 'Bearer bogus' } })
    expect(bogus.statusCode).toBe(401)
  })

  it('rejects tokens without an address', async () => {
    const app = buildApp()
    const { SignJWT } = await import('jose')
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setIssuer('kasakame')
      .sign(new TextEncoder().encode(process.env.SESSION_SECRET ?? 'test-secret'))
    const me = await app.inject({ method: 'GET', url: '/me', headers: { authorization: `Bearer ${token}` } })
    expect(me.statusCode).toBe(401)
  })

  it('rejects tokens signed with another algorithm', async () => {
    const app = buildApp()
    const { SignJWT } = await import('jose')
    const token = await new SignJWT({ address: 'ADDRESS' })
      .setProtectedHeader({ alg: 'HS384' })
      .setIssuer('kasakame')
      .sign(new TextEncoder().encode(process.env.SESSION_SECRET ?? 'test-secret'))
    const me = await app.inject({ method: 'GET', url: '/me', headers: { authorization: `Bearer ${token}` } })
    expect(me.statusCode).toBe(401)
  })

  it('accepts an unset or valid genesis hash', () => {
    vi.stubEnv('GENESIS_HASH', '')
    expect(() => {
      assertGenesisHash()
    }).not.toThrow()
    vi.stubEnv('GENESIS_HASH', Buffer.alloc(32, 7).toString('base64'))
    expect(() => {
      assertGenesisHash()
    }).not.toThrow()
  })

  it('rejects placeholder and short session secrets', () => {
    vi.stubEnv('SESSION_SECRET', 'change-me')
    expect(() => {
      assertSessionSecret()
    }).toThrow(/placeholder/u)
    vi.stubEnv('SESSION_SECRET', 'x'.repeat(31))
    expect(() => {
      assertSessionSecret()
    }).toThrow(/32 bytes/u)
    vi.stubEnv('SESSION_SECRET', 'x'.repeat(32))
    expect(() => {
      assertSessionSecret()
    }).not.toThrow()
  })
})

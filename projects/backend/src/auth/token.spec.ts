import { SignJWT } from 'jose'
import { describe, expect, it } from 'vitest'
import { testApp, testConfig } from '../test-fixtures.ts'

describe('session token', () => {
  it('rejects missing and invalid tokens on protected routes', async () => {
    const app = testApp()

    const missing = await app.inject({ method: 'GET', url: '/me' })
    expect(missing.statusCode).toBe(401)
    const bogus = await app.inject({ method: 'GET', url: '/me', headers: { authorization: 'Bearer bogus' } })
    expect(bogus.statusCode).toBe(401)
  })

  it('rejects tokens without an address', async () => {
    const app = testApp()
    const token = await new SignJWT({})
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setIssuer('kasakame')
      .sign(testConfig().sessionSecret)
    const me = await app.inject({ method: 'GET', url: '/me', headers: { authorization: `Bearer ${token}` } })
    expect(me.statusCode).toBe(401)
  })

  it('rejects tokens signed with another algorithm', async () => {
    const app = testApp()
    const token = await new SignJWT({ address: 'ADDRESS' })
      .setProtectedHeader({ alg: 'HS384' })
      .setIssuer('kasakame')
      .sign(testConfig().sessionSecret)
    const me = await app.inject({ method: 'GET', url: '/me', headers: { authorization: `Bearer ${token}` } })
    expect(me.statusCode).toBe(401)
  })
})

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it } from 'vitest'
import type { BackendApp } from '../http.ts'
import { arc60Sign, keypair, resetUploadState, sessionCookie, siwaData, testApp, testPool } from '../test-fixtures.ts'

function tokenFromCookie(cookie: string): string {
  return cookie.slice(cookie.indexOf('=') + 1)
}

function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

function setCookieValue(value: string | string[] | undefined): string {
  const header = Array.isArray(value) ? value[0] : value
  if (header === undefined) throw new Error('missing set-cookie header')
  return header
}

function cookiePair(setCookie: string): string {
  return setCookie.slice(0, setCookie.indexOf(';'))
}

async function verifyArc60(
  app: BackendApp,
  address: string,
  sk: Uint8Array,
  uri = 'http://localhost:5173',
  headers: Record<string, string> = {},
) {
  const challenge = await app.inject({ method: 'POST', url: '/auth/challenge', headers, payload: { address } })
  const { nonce } = challenge.json<{ nonce: string }>()
  const data = siwaData(nonce, address, 'localhost', uri)
  const { authenticatorData, signature } = arc60Sign(data, sk)
  return app.inject({
    method: 'POST',
    url: '/auth/verify',
    headers,
    payload: { address, data, authenticatorData, signature },
  })
}

describe('cookie sessions', () => {
  beforeEach(async () => {
    await resetUploadState()
  })

  it('stores only a 32-byte token hash and updates last_seen_at on authentication', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const cookie = await sessionCookie(app, address, sk)
    const token = tokenFromCookie(cookie)
    expect(Buffer.from(token, 'base64url')).toHaveLength(32)

    const { rows } = await testPool().query<{
      token_hash: string
      address: string
      created_at: Date
      expires_at: Date
      last_seen_at: Date
    }>('SELECT token_hash, address, created_at, expires_at, last_seen_at FROM sessions')
    expect(rows).toHaveLength(1)
    const [row] = rows
    assert(row !== undefined)
    expect(row.address).toBe(address)
    expect(row.token_hash).toBe(tokenHash(token))
    expect(row.token_hash).not.toBe(token)
    expect(row.created_at).toBeInstanceOf(Date)
    expect(row.last_seen_at).toBeInstanceOf(Date)
    const lifetimeMs = row.expires_at.getTime() - row.created_at.getTime()
    expect(lifetimeMs).toBeGreaterThan(7 * 86_400_000 - 5_000)
    expect(lifetimeMs).toBeLessThan(7 * 86_400_000 + 5_000)

    await testPool().query("UPDATE sessions SET last_seen_at = now() - interval '1 day' WHERE token_hash = $1", [row.token_hash])
    const before = await testPool().query<{ last_seen_at: Date }>('SELECT last_seen_at FROM sessions WHERE token_hash = $1', [
      row.token_hash,
    ])
    const me = await app.inject({ method: 'GET', url: '/me', headers: { cookie } })
    expect(me.statusCode).toBe(200)
    expect(me.json()).toStrictEqual({ address })
    const after = await testPool().query<{ last_seen_at: Date }>('SELECT last_seen_at FROM sessions WHERE token_hash = $1', [
      row.token_hash,
    ])
    const beforeSeen = before.rows[0]?.last_seen_at
    const afterSeen = after.rows[0]?.last_seen_at
    assert(beforeSeen !== undefined)
    assert(afterSeen !== undefined)
    expect(afterSeen.getTime()).toBeGreaterThan(beforeSeen.getTime())
  })

  it('sets an HttpOnly SameSite=Lax cookie without Secure over local HTTP', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const verified = await verifyArc60(app, address, sk)

    expect(verified.statusCode).toBe(200)
    expect(verified.json()).toStrictEqual({ address })
    const setCookie = setCookieValue(verified.headers['set-cookie'])
    expect(setCookie).toMatch(/^session=/u)
    for (const attribute of ['Max-Age=604800', 'Path=/', 'HttpOnly', 'SameSite=Lax']) {
      expect(setCookie).toContain(attribute)
    }
    expect(setCookie).not.toContain('Secure')
    expect(setCookie).not.toContain('Domain=')
  })

  it('uses a Secure __Host- cookie on the configured HTTPS host', async () => {
    const app = testApp({ appUri: 'https://app.example.com' })
    const { address, sk } = keypair()
    const headers = { host: 'app.example.com' }
    const verified = await verifyArc60(app, address, sk, 'https://app.example.com', headers)

    expect(verified.statusCode).toBe(200)
    const setCookie = setCookieValue(verified.headers['set-cookie'])
    expect(setCookie).toMatch(/^__Host-session=/u)
    expect(setCookie).toContain('Secure')
    expect(setCookie).toContain('HttpOnly')
    expect(setCookie).toContain('SameSite=Lax')
    expect(setCookie).not.toContain('Domain=')

    const cookie = cookiePair(setCookie)
    const me = await app.inject({ method: 'GET', url: '/me', headers: { ...headers, cookie } })
    expect(me.statusCode).toBe(200)
    expect(me.json()).toStrictEqual({ address })
  })

  it('scopes a Secure __Secure- cookie to the configured site for an API subdomain', async () => {
    const app = testApp({ appUri: 'https://testnet.example.com' })
    const { address, sk } = keypair()
    const headers = { host: 'api.testnet.example.com' }
    const verified = await verifyArc60(app, address, sk, 'https://testnet.example.com', headers)

    expect(verified.statusCode).toBe(200)
    const setCookie = setCookieValue(verified.headers['set-cookie'])
    expect(setCookie).toMatch(/^__Secure-session=/u)
    expect(setCookie).toContain('Domain=testnet.example.com')
    expect(setCookie).toContain('Secure')
    expect(setCookie).toContain('HttpOnly')
    expect(setCookie).toContain('SameSite=Lax')

    const cookie = cookiePair(setCookie)
    const me = await app.inject({ method: 'GET', url: '/me', headers: { ...headers, cookie } })
    expect(me.statusCode).toBe(200)
    expect(me.json()).toStrictEqual({ address })

    const logout = await app.inject({ method: 'POST', url: '/auth/logout', headers: { ...headers, cookie } })
    expect(logout.statusCode).toBe(200)
    const cleared = setCookieValue(logout.headers['set-cookie'])
    expect(cleared).toMatch(/^__Secure-session=;/u)
    expect(cleared).toContain('Domain=testnet.example.com')
    expect(cleared).toContain('Max-Age=0')
  })

  it('rejects and deletes expired sessions and prunes stale rows on sign-in', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const cookie = await sessionCookie(app, address, sk)
    const hash = tokenHash(tokenFromCookie(cookie))
    await testPool().query("UPDATE sessions SET expires_at = now() - interval '1 second' WHERE token_hash = $1", [hash])

    const expired = await app.inject({ method: 'GET', url: '/me', headers: { cookie } })
    expect(expired.statusCode).toBe(401)
    expect(expired.json()).toStrictEqual({ error: 'invalid or expired session' })
    const cleared = setCookieValue(expired.headers['set-cookie'])
    expect(cleared).toMatch(/^session=;/u)
    expect(cleared).toContain('Max-Age=0')
    expect((await testPool().query('SELECT 1 FROM sessions WHERE token_hash = $1', [hash])).rowCount).toBe(0)

    const staleHash = '0'.repeat(64)
    await testPool().query("INSERT INTO sessions (token_hash, address, expires_at) VALUES ($1, $2, now() - interval '1 minute')", [
      staleHash,
      keypair().address,
    ])
    await sessionCookie(app, address, sk)
    const { rows } = await testPool().query<{ token_hash: string }>('SELECT token_hash FROM sessions')
    expect(rows.some((row) => row.token_hash === staleHash)).toBe(false)
    expect(rows).toHaveLength(1)
  })

  it('rejects missing, invalid, and legacy bearer credentials', async () => {
    const app = testApp()

    const missing = await app.inject({ method: 'GET', url: '/me' })
    expect(missing.statusCode).toBe(401)
    expect(missing.json()).toStrictEqual({ error: 'missing session' })
    expect(missing.headers['set-cookie']).toBeUndefined()

    const invalid = await app.inject({ method: 'GET', url: '/me', headers: { cookie: 'session=not-a-session' } })
    expect(invalid.statusCode).toBe(401)
    expect(invalid.json()).toStrictEqual({ error: 'invalid or expired session' })
    expect(setCookieValue(invalid.headers['set-cookie'])).toContain('Max-Age=0')

    const legacy = await app.inject({ method: 'GET', url: '/me', headers: { authorization: 'Bearer legacy-token' } })
    expect(legacy.statusCode).toBe(401)
    expect(legacy.json()).toStrictEqual({ error: 'missing session' })
  })

  it('logs out only the current session and clears the cookie', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const current = await sessionCookie(app, address, sk)
    const other = await sessionCookie(app, address, sk)

    const logout = await app.inject({ method: 'POST', url: '/auth/logout', headers: { cookie: current } })
    expect(logout.statusCode).toBe(200)
    expect(logout.json()).toStrictEqual({ ok: true })
    const cleared = setCookieValue(logout.headers['set-cookie'])
    expect(cleared).toMatch(/^session=;/u)
    expect(cleared).toContain('Max-Age=0')
    expect(cleared).toContain('HttpOnly')
    expect(cleared).toContain('SameSite=Lax')

    expect((await app.inject({ method: 'GET', url: '/me', headers: { cookie: current } })).statusCode).toBe(401)
    expect((await app.inject({ method: 'GET', url: '/me', headers: { cookie: other } })).statusCode).toBe(200)

    const anonymous = await app.inject({ method: 'POST', url: '/auth/logout' })
    expect(anonymous.statusCode).toBe(200)
    expect(anonymous.json()).toStrictEqual({ ok: true })
    expect(setCookieValue(anonymous.headers['set-cookie'])).toContain('Max-Age=0')
  })

  it('revokes every session for the authenticated wallet on logout-all', async () => {
    const app = testApp()
    const first = keypair()
    const second = keypair()
    const firstCurrent = await sessionCookie(app, first.address, first.sk)
    const firstOther = await sessionCookie(app, first.address, first.sk)
    const secondCookie = await sessionCookie(app, second.address, second.sk)

    const logoutAll = await app.inject({ method: 'POST', url: '/auth/logout-all', headers: { cookie: firstCurrent } })
    expect(logoutAll.statusCode).toBe(200)
    expect(logoutAll.json()).toStrictEqual({ ok: true })
    expect(setCookieValue(logoutAll.headers['set-cookie'])).toContain('Max-Age=0')

    expect((await app.inject({ method: 'GET', url: '/me', headers: { cookie: firstCurrent } })).statusCode).toBe(401)
    expect((await app.inject({ method: 'GET', url: '/me', headers: { cookie: firstOther } })).statusCode).toBe(401)
    expect((await app.inject({ method: 'GET', url: '/me', headers: { cookie: secondCookie } })).statusCode).toBe(200)

    const anonymous = await app.inject({ method: 'POST', url: '/auth/logout-all' })
    expect(anonymous.statusCode).toBe(401)
  })
})

import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest'
import { closeTestPool, resetTestDatabase } from './utils/db.ts'
import { apiFetch, keypair, signIn } from './utils/http.ts'
import type { BackendHandle } from './utils/server.ts'
import { APP_ORIGIN, startBackend } from './utils/server.ts'

const PROFILE_AVATAR_CID = 'QmYwAPJzv9CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'
const runningBackends: BackendHandle[] = []

beforeEach(async () => {
  await resetTestDatabase()
})

afterEach(async () => {
  const backends = runningBackends.splice(0)
  await Promise.all(backends.map((server) => server.stop()))
})

afterAll(async () => {
  try {
    await resetTestDatabase()
  } finally {
    await closeTestPool()
  }
})

describe('backend HTTP journeys', () => {
  it('issues a session cookie, authenticates /me, and revokes it on logout', async () => {
    const backend = await startBackend()
    runningBackends.push(backend)
    const account = keypair()
    const session = await signIn(backend.baseUrl, account)

    expect(session.status).toBe(200)
    expect(session.setCookie).toMatch(/^session=/u)
    expect(session.setCookie).toContain('HttpOnly')
    expect(session.setCookie).toContain('SameSite=Lax')
    expect(session.setCookie).toContain('Path=/')
    expect(session.setCookie).toContain('Max-Age=604800')
    expect(session.setCookie).not.toContain('Secure')

    const me = await apiFetch(backend.baseUrl, '/me', { headers: { cookie: session.cookie } })
    expect(me.status).toBe(200)
    expect(await me.json()).toStrictEqual({ address: account.address })
    expect(me.headers.get('cache-control')).toBe('no-store')

    const anonymous = await fetch(`${backend.baseUrl}/me`)
    expect(anonymous.status).toBe(401)
    expect(await anonymous.json()).toStrictEqual({ error: 'missing session' })

    const logout = await apiFetch(backend.baseUrl, '/auth/logout', {
      method: 'POST',
      headers: { cookie: session.cookie },
    })
    expect(logout.status).toBe(200)
    expect(await logout.json()).toStrictEqual({ ok: true })
    expect(logout.headers.getSetCookie().some((header) => header.startsWith('session='))).toBe(true)

    const afterLogout = await apiFetch(backend.baseUrl, '/me', { headers: { cookie: session.cookie } })
    expect(afterLogout.status).toBe(401)
    expect(await afterLogout.json()).toStrictEqual({ error: 'invalid or expired session' })
  })

  it('serves CORS preflights, security headers, and rejects disallowed origins', async () => {
    const backend = await startBackend()
    runningBackends.push(backend)

    const preflight = await fetch(`${backend.baseUrl}/uploads`, {
      method: 'OPTIONS',
      headers: {
        origin: APP_ORIGIN,
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type, x-request-id',
      },
    })
    expect(preflight.status).toBe(204)
    expect(preflight.headers.get('access-control-allow-origin')).toBe(APP_ORIGIN)
    expect(preflight.headers.get('access-control-allow-credentials')).toBe('true')
    expect(preflight.headers.get('access-control-allow-methods')).toBe('GET, POST, PUT, DELETE, OPTIONS')
    expect(preflight.headers.get('access-control-allow-headers')).toBe('content-type, x-request-id')
    expect(preflight.headers.get('access-control-expose-headers')).toBe(
      'retry-after, x-ratelimit-limit, x-ratelimit-remaining, x-ratelimit-reset, x-request-id',
    )
    expect(preflight.headers.get('access-control-max-age')).toBe('600')
    expect(preflight.headers.get('cache-control')).toBe('max-age=600')
    expect(preflight.headers.get('vary')).toContain('Origin')

    const health = await fetch(`${backend.baseUrl}/health`, { headers: { origin: APP_ORIGIN } })
    expect(health.status).toBe(200)
    expect(health.headers.get('x-content-type-options')).toBe('nosniff')
    expect(health.headers.get('referrer-policy')).toBe('no-referrer')
    expect(health.headers.get('content-security-policy')).toBe("default-src 'none';frame-ancestors 'none'")
    expect(health.headers.get('cross-origin-resource-policy')).toBe('cross-origin')
    expect(health.headers.get('cache-control')).toBe('no-store')
    expect(health.headers.get('access-control-allow-origin')).toBe(APP_ORIGIN)
    expect(health.headers.get('access-control-allow-credentials')).toBe('true')
    expect(health.headers.get('x-request-id')).toBeTruthy()

    const evil = await fetch(`${backend.baseUrl}/health`, { headers: { origin: 'https://evil.example' } })
    expect(evil.headers.get('access-control-allow-origin')).toBeNull()

    const { address } = keypair()
    const missingOrigin = await fetch(`${backend.baseUrl}/auth/challenge`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ address }),
    })
    expect(missingOrigin.status).toBe(403)
    expect(await missingOrigin.json()).toStrictEqual({ error: 'origin not allowed' })

    const evilOrigin = await fetch(`${backend.baseUrl}/auth/challenge`, {
      method: 'POST',
      headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
      body: JSON.stringify({ address }),
    })
    expect(evilOrigin.status).toBe(403)
    expect(await evilOrigin.json()).toStrictEqual({ error: 'origin not allowed' })
  })

  it('supports profile and settings CRUD and account deletion over cookie sessions', async () => {
    const backend = await startBackend()
    runningBackends.push(backend)
    const account = keypair()
    const session = await signIn(backend.baseUrl, account)

    const saveProfile = await apiFetch(backend.baseUrl, '/profiles', {
      method: 'PUT',
      headers: { cookie: session.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        display_name: 'Kyogre',
        avatar_cid: PROFILE_AVATAR_CID,
        bio: 'Collector',
        email: 'kyogre@example.com',
      }),
    })
    expect(saveProfile.status).toBe(200)
    expect(await saveProfile.json()).toStrictEqual({
      address: account.address,
      display_name: 'Kyogre',
      avatar_cid: PROFILE_AVATAR_CID,
      bio: 'Collector',
      email: 'kyogre@example.com',
    })

    const ownProfile = await apiFetch(backend.baseUrl, '/profiles/me', { headers: { cookie: session.cookie } })
    expect(ownProfile.status).toBe(200)
    expect(await ownProfile.json()).toStrictEqual({
      address: account.address,
      display_name: 'Kyogre',
      avatar_cid: PROFILE_AVATAR_CID,
      bio: 'Collector',
      email: 'kyogre@example.com',
    })

    const publicProfile = await fetch(`${backend.baseUrl}/profiles?address=${account.address}`)
    expect(publicProfile.status).toBe(200)
    expect(await publicProfile.json()).toStrictEqual({
      address: account.address,
      display_name: 'Kyogre',
      avatar_cid: PROFILE_AVATAR_CID,
      bio: 'Collector',
    })

    const saveSettings = await apiFetch(backend.baseUrl, '/settings', {
      method: 'PUT',
      headers: { cookie: session.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ notify_funded: false, theme: 'dark' }),
    })
    expect(saveSettings.status).toBe(200)
    expect(await saveSettings.json()).toStrictEqual({
      address: account.address,
      notify_funded: false,
      notify_failed: true,
      theme: 'dark',
    })

    const settings = await apiFetch(backend.baseUrl, '/settings', { headers: { cookie: session.cookie } })
    expect(settings.status).toBe(200)
    expect(await settings.json()).toStrictEqual({
      address: account.address,
      notify_funded: false,
      notify_failed: true,
      theme: 'dark',
    })

    const deletion = await apiFetch(backend.baseUrl, '/profiles/me', {
      method: 'DELETE',
      headers: { cookie: session.cookie },
    })
    expect(deletion.status).toBe(204)
    expect(await deletion.text()).toBe('')

    const publicAfterDelete = await fetch(`${backend.baseUrl}/profiles?address=${account.address}`)
    expect(publicAfterDelete.status).toBe(404)
    expect(await publicAfterDelete.json()).toStrictEqual({ error: 'profile not found' })

    const ownAfterDelete = await apiFetch(backend.baseUrl, '/profiles/me', { headers: { cookie: session.cookie } })
    expect(ownAfterDelete.status).toBe(404)
    expect(await ownAfterDelete.json()).toStrictEqual({ error: 'profile not found' })

    const defaults = await apiFetch(backend.baseUrl, '/settings', { headers: { cookie: session.cookie } })
    expect(defaults.status).toBe(200)
    expect(await defaults.json()).toStrictEqual({
      address: account.address,
      notify_funded: true,
      notify_failed: true,
      theme: 'system',
    })
  })
})

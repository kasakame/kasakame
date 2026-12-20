import { describe, expect, it } from 'vitest'
import { keypair } from '../src/test-fixtures.ts'
import { startTrackedBackend, useIntegrationLifecycle } from './utils/harness.ts'
import { apiFetch, signIn } from './utils/http.ts'
import { APP_ORIGIN } from './utils/server.ts'

const PROFILE_AVATAR_CID = 'QmYwAPJzv9CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG'
useIntegrationLifecycle()

describe('backend HTTP journeys', () => {
  it('issues a session cookie, authenticates /me, and revokes it on logout', async () => {
    const backend = await startTrackedBackend()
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
    const clearedCookie = logout.headers.getSetCookie().find((header) => header.startsWith('session='))
    expect(clearedCookie).toMatch(/^session=;/u)
    expect(clearedCookie).toContain('Max-Age=0')
    expect(clearedCookie).toContain('Path=/')
    expect(clearedCookie).toContain('HttpOnly')
    expect(clearedCookie).toContain('SameSite=Lax')

    const afterLogout = await apiFetch(backend.baseUrl, '/me', { headers: { cookie: session.cookie } })
    expect(afterLogout.status).toBe(401)
    expect(await afterLogout.json()).toStrictEqual({ error: 'invalid or expired session' })
  })

  it('serves CORS preflights, security headers, and rejects disallowed origins', async () => {
    const backend = await startTrackedBackend()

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
    const backend = await startTrackedBackend()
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

    const updateProfile = await apiFetch(backend.baseUrl, '/profiles', {
      method: 'PUT',
      headers: { cookie: session.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        display_name: 'Kyogre Primal',
        avatar_cid: PROFILE_AVATAR_CID,
        bio: 'Updated collector',
        email: 'kyogre2@example.com',
      }),
    })
    expect(updateProfile.status).toBe(200)
    expect(await updateProfile.json()).toStrictEqual({
      address: account.address,
      display_name: 'Kyogre Primal',
      avatar_cid: PROFILE_AVATAR_CID,
      bio: 'Updated collector',
      email: 'kyogre2@example.com',
    })

    const updatedOwnProfile = await apiFetch(backend.baseUrl, '/profiles/me', { headers: { cookie: session.cookie } })
    expect(updatedOwnProfile.status).toBe(200)
    expect(await updatedOwnProfile.json()).toStrictEqual({
      address: account.address,
      display_name: 'Kyogre Primal',
      avatar_cid: PROFILE_AVATAR_CID,
      bio: 'Updated collector',
      email: 'kyogre2@example.com',
    })

    const updatedPublicProfile = await fetch(`${backend.baseUrl}/profiles?address=${account.address}`)
    expect(updatedPublicProfile.status).toBe(200)
    expect(await updatedPublicProfile.json()).toStrictEqual({
      address: account.address,
      display_name: 'Kyogre Primal',
      avatar_cid: PROFILE_AVATAR_CID,
      bio: 'Updated collector',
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

    const updateSettings = await apiFetch(backend.baseUrl, '/settings', {
      method: 'PUT',
      headers: { cookie: session.cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ notify_funded: true, notify_failed: false, theme: 'light' }),
    })
    expect(updateSettings.status).toBe(200)
    expect(await updateSettings.json()).toStrictEqual({
      address: account.address,
      notify_funded: true,
      notify_failed: false,
      theme: 'light',
    })

    const updatedSettings = await apiFetch(backend.baseUrl, '/settings', { headers: { cookie: session.cookie } })
    expect(updatedSettings.status).toBe(200)
    expect(await updatedSettings.json()).toStrictEqual({
      address: account.address,
      notify_funded: true,
      notify_failed: false,
      theme: 'light',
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

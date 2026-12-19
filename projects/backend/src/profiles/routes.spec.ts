import { afterEach, describe, expect, it, vi } from 'vitest'
import { isRecord } from '../record.ts'
import { CID_V0, keypair, testApp, testPool, token } from '../test-fixtures.ts'

const AVATAR = CID_V0
const VALID_ADDRESS = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAY5HFKQ'

describe('profiles', () => {
  afterEach(async () => {
    vi.restoreAllMocks()
    await testPool().query('DELETE FROM profiles')
    await testPool().query('DELETE FROM settings')
    await testPool().query('DELETE FROM auth_nonces')
  })

  it('returns null fields for a fresh address with 404', async () => {
    const app = testApp()

    const missing = await app.inject({ method: 'GET', url: `/profiles?address=${VALID_ADDRESS}` })
    const noAddress = await app.inject({ method: 'GET', url: '/profiles' })
    const invalidAddress = await app.inject({ method: 'GET', url: '/profiles?address=not-an-address' })

    expect(missing.statusCode).toBe(404)
    expect(noAddress.statusCode).toBe(400)
    expect(invalidAddress.statusCode).toBe(400)
  })

  it('allows PUT in the profile and settings preflight', async () => {
    const app = testApp()
    const headers = { origin: 'http://localhost:5173', 'access-control-request-method': 'PUT' }

    const profiles = await app.inject({ method: 'OPTIONS', url: '/profiles', headers })
    const settings = await app.inject({ method: 'OPTIONS', url: '/settings', headers })

    expect(profiles.statusCode).toBe(204)
    expect(settings.statusCode).toBe(204)
    expect(profiles.headers['access-control-allow-methods']).toContain('PUT')
    expect(settings.headers['access-control-allow-methods']).toContain('PUT')
  })

  it('creates and reads a profile', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const auth = await token(app, address, sk)

    const put = await app.inject({
      method: 'PUT',
      url: '/profiles',
      headers: { authorization: `Bearer ${auth}` },
      payload: { display_name: 'Kyogre Fan', bio: 'Collector', avatar_cid: AVATAR, email: 'kyogre@example.com' },
    })
    expect(put.statusCode).toBe(200)
    expect(put.json()).toMatchObject({ address, display_name: 'Kyogre Fan', bio: 'Collector', email: 'kyogre@example.com' })

    const get = await app.inject({ method: 'GET', url: `/profiles?address=${address}` })
    expect(get.statusCode).toBe(200)
    expect(get.json()).toStrictEqual({ address, display_name: 'Kyogre Fan', bio: 'Collector', avatar_cid: AVATAR })
    expect(get.json()).not.toHaveProperty('email')

    const own = await app.inject({ method: 'GET', url: '/profiles/me', headers: { authorization: `Bearer ${auth}` } })
    expect(own.statusCode).toBe(200)
    expect(own.json()).toMatchObject({ address, email: 'kyogre@example.com' })
  })

  it('partially updates and clears fields', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const headers = { authorization: `Bearer ${await token(app, address, sk)}` }

    await app.inject({ method: 'PUT', url: '/profiles', headers, payload: { display_name: 'Old', bio: 'Old bio' } })
    const updated = await app.inject({ method: 'PUT', url: '/profiles', headers, payload: { display_name: 'New', bio: null } })

    expect(updated.statusCode).toBe(200)
    expect(updated.json()).toMatchObject({ display_name: 'New', bio: null })
  })

  it('normalizes empty profile fields to null', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const headers = { authorization: `Bearer ${await token(app, address, sk)}` }

    await app.inject({
      method: 'PUT',
      url: '/profiles',
      headers,
      payload: { display_name: 'Name', bio: 'Bio', avatar_cid: AVATAR, email: 'name@example.com' },
    })
    const cleared = await app.inject({
      method: 'PUT',
      url: '/profiles',
      headers,
      payload: { display_name: '', bio: '', avatar_cid: '', email: '' },
    })

    expect(cleared.statusCode).toBe(200)
    expect(cleared.json()).toMatchObject({ display_name: null, bio: null, avatar_cid: null, email: null })
    const { rows } = await testPool().query<{
      display_name: string | null
      bio: string | null
      avatar_cid: string | null
      email: string | null
    }>('SELECT display_name, bio, avatar_cid, email FROM profiles WHERE address = $1', [address])
    expect(rows).toStrictEqual([{ display_name: null, bio: null, avatar_cid: null, email: null }])
  })

  it('keeps standard multiline text in bio', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const headers = { authorization: `Bearer ${await token(app, address, sk)}` }
    const bio = 'First line\nSecond line\r\nThird line'

    const response = await app.inject({ method: 'PUT', url: '/profiles', headers, payload: { bio } })

    expect(response.statusCode).toBe(200)
    expect(response.json()).toMatchObject({ bio })
  })

  it('rejects NUL and control characters in every profile text field', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const headers = { authorization: `Bearer ${await token(app, address, sk)}` }

    for (const [field, payload] of [
      ['display_name', { display_name: 'Bad\u0000Name' }],
      ['display_name', { display_name: 'Bad\u0007Name' }],
      ['bio', { bio: 'Bad\u0000Bio' }],
      ['bio', { bio: 'Bad\u0085Bio' }],
      ['avatar_cid', { avatar_cid: `${AVATAR}\u0000` }],
      ['email', { email: 'a\u0000@example.com' }],
      ['email', { email: 'a@b\u0085.com' }],
    ] as const) {
      const response = await app.inject({ method: 'PUT', url: '/profiles', headers, payload })
      expect(response.statusCode).toBe(400)
      expect(response.json<{ error: string }>().error).toContain(`body/${field}`)
    }
  })

  it('rejects empty and malformed profiles', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const headers = { authorization: `Bearer ${await token(app, address, sk)}` }

    const empty = await app.inject({ method: 'PUT', url: '/profiles', headers, payload: {} })
    const badType = await app.inject({ method: 'PUT', url: '/profiles', headers, payload: { display_name: 7 } })
    const tooLong = await app.inject({ method: 'PUT', url: '/profiles', headers, payload: { display_name: 'x'.repeat(65) } })
    const badAvatar = await app.inject({ method: 'PUT', url: '/profiles', headers, payload: { avatar_cid: 'QmAvatar' } })
    const badEmail = await app.inject({ method: 'PUT', url: '/profiles', headers, payload: { email: 'not-an-email' } })
    const headerInjection = await app.inject({
      method: 'PUT',
      url: '/profiles',
      headers,
      payload: { email: 'a@example.com\r\nBcc: x@example.com' },
    })
    const c1Control = await app.inject({ method: 'PUT', url: '/profiles', headers, payload: { email: 'a@b\u0085.com' } })
    const notObject = await app.inject({
      method: 'PUT',
      url: '/profiles',
      headers: { ...headers, 'content-type': 'application/json' },
      payload: '"nope"',
    })

    expect(empty.statusCode).toBe(400)
    expect(empty.json()).toStrictEqual({ error: 'nothing to update' })
    expect(badType.statusCode).toBe(400)
    expect(badType.json<{ error: string }>().error).toContain('display_name')
    expect(tooLong.statusCode).toBe(400)
    expect(tooLong.json<{ error: string }>().error).toContain('display_name')
    expect(badAvatar.statusCode).toBe(400)
    expect(badAvatar.json<{ error: string }>().error).toContain('avatar_cid')
    expect(badEmail.statusCode).toBe(400)
    expect(badEmail.json<{ error: string }>().error).toContain('email')
    expect(headerInjection.statusCode).toBe(400)
    expect(headerInjection.json<{ error: string }>().error).toContain('email')
    expect(c1Control.statusCode).toBe(400)
    expect(c1Control.json<{ error: string }>().error).toContain('email')
    expect(notObject.statusCode).toBe(400)
    expect(notObject.json<{ error: string }>().error).toBeTypeOf('string')
  })

  it('strips unmodeled fields from public profile responses', async () => {
    const app = testApp()
    const { address } = keypair()
    await testPool().query("INSERT INTO profiles (address, display_name) VALUES ($1, 'Kyogre')", [address])
    app.addHook('preSerialization', async (request, _reply, payload) => {
      if (!request.url.startsWith('/profiles?') || !isRecord(payload)) return payload
      return { ...payload, email: 'private@example.com' }
    })

    const response = await app.inject({ method: 'GET', url: `/profiles?address=${address}` })

    expect(response.statusCode).toBe(200)
    expect(response.json()).toStrictEqual({ address, display_name: 'Kyogre', avatar_cid: null, bio: null })
  })

  it('caps profile and settings JSON bodies', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const headers = { authorization: `Bearer ${await token(app, address, sk)}` }

    const profile = await app.inject({ method: 'PUT', url: '/profiles', headers, payload: { bio: 'x'.repeat(8_300) } })
    const settings = await app.inject({
      method: 'PUT',
      url: '/settings',
      headers,
      payload: { theme: 'light', padding: 'x'.repeat(1_100) },
    })

    expect(profile.statusCode).toBe(413)
    expect(settings.statusCode).toBe(413)
    expect(profile.json<{ error: string }>().error).toBeTypeOf('string')
    expect(settings.json<{ error: string }>().error).toBeTypeOf('string')
  })

  it('returns 500 when the profile write fails', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const headers = { authorization: `Bearer ${await token(app, address, sk)}` }
    const failure = vi.spyOn(testPool(), 'query').mockRejectedValueOnce(new Error('relation missing'))

    const response = await app.inject({ method: 'PUT', url: '/profiles', headers, payload: { display_name: 'Kyogre' } })
    failure.mockRestore()

    expect(response.statusCode).toBe(500)
    expect(response.json()).toStrictEqual({ error: 'internal server error' })
  })

  it('rejects unauthenticated writes', async () => {
    const app = testApp()

    const put = await app.inject({ method: 'PUT', url: '/profiles', payload: { display_name: 'Ghost' } })
    const settings = await app.inject({ method: 'PUT', url: '/settings', payload: { theme: 'dark' } })
    const own = await app.inject({ method: 'GET', url: '/profiles/me' })

    expect(put.statusCode).toBe(401)
    expect(settings.statusCode).toBe(401)
    expect(own.statusCode).toBe(401)
  })

  it('returns 404 for a missing owner profile', async () => {
    const app = testApp()
    const { address, sk } = keypair()

    const response = await app.inject({
      method: 'GET',
      url: '/profiles/me',
      headers: { authorization: `Bearer ${await token(app, address, sk)}` },
    })

    expect(response.statusCode).toBe(404)
  })
})

describe('settings', () => {
  afterEach(async () => {
    vi.restoreAllMocks()
    await testPool().query('DELETE FROM profiles')
    await testPool().query('DELETE FROM settings')
    await testPool().query('DELETE FROM auth_nonces')
  })

  it('serves defaults before anything is saved', async () => {
    const app = testApp()
    const { address, sk } = keypair()

    const response = await app.inject({
      method: 'GET',
      url: '/settings',
      headers: { authorization: `Bearer ${await token(app, address, sk)}` },
    })

    expect(response.statusCode).toBe(200)
    expect(response.json()).toMatchObject({ address, notify_funded: true, notify_failed: true, theme: 'system' })
  })

  it('rate-limits each authenticated profile and settings route', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const app = testApp()
      const { address, sk } = keypair()
      const headers = { authorization: `Bearer ${await token(app, address, sk)}` }

      for (const request of [
        { method: 'GET' as const, url: '/profiles/me' },
        { method: 'PUT' as const, url: '/profiles', payload: {} },
        { method: 'GET' as const, url: '/settings' },
        { method: 'PUT' as const, url: '/settings', payload: {} },
      ]) {
        for (let index = 0; index < 30; index++) {
          expect((await app.inject({ ...request, headers })).statusCode).toBeLessThan(429)
        }
        expect((await app.inject({ ...request, headers })).statusCode).toBe(429)
      }

      const second = keypair()
      const secondHeaders = { authorization: `Bearer ${await token(app, second.address, second.sk)}` }
      expect((await app.inject({ method: 'GET', url: '/settings', headers: secondHeaders })).statusCode).toBe(200)

      const publicRead = await app.inject({ method: 'GET', url: `/profiles?address=${VALID_ADDRESS}` })
      expect(publicRead.statusCode).toBe(404)

      vi.setSystemTime(Date.now() + 61_000)
      expect((await app.inject({ method: 'GET', url: '/settings', headers })).statusCode).toBe(200)
    } finally {
      vi.useRealTimers()
    }
  })

  it('rate-limits unauthenticated profile writes by IP', async () => {
    const app = testApp()
    const headers = { authorization: 'Bearer bogus' }

    for (let index = 0; index < 60; index++) {
      expect((await app.inject({ method: 'PUT', url: '/profiles', headers, payload: {} })).statusCode).toBe(401)
    }
    expect((await app.inject({ method: 'PUT', url: '/profiles', headers, payload: {} })).statusCode).toBe(429)
  })

  it('rate-limits and validates public profile reads', async () => {
    const app = testApp()

    expect((await app.inject({ method: 'GET', url: '/profiles?address=not-an-address' })).statusCode).toBe(400)
    for (let index = 0; index < 29; index++) {
      expect((await app.inject({ method: 'GET', url: `/profiles?address=${VALID_ADDRESS}` })).statusCode).toBe(404)
    }
    expect((await app.inject({ method: 'GET', url: `/profiles?address=${VALID_ADDRESS}` })).statusCode).toBe(429)
  })

  it('shares the IPv6 /64 bucket for public profile reads', async () => {
    const app = testApp()
    const url = `/profiles?address=${VALID_ADDRESS}`

    for (let index = 0; index < 30; index++) {
      expect((await app.inject({ method: 'GET', url, remoteAddress: '2001:db8:1:2::1' })).statusCode).toBe(404)
    }
    const sameSubnet = await app.inject({ method: 'GET', url, remoteAddress: '2001:db8:1:2:9:9:9:9' })

    expect(sameSubnet.statusCode).toBe(429)
  })

  it('saves and reads settings', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const headers = { authorization: `Bearer ${await token(app, address, sk)}` }

    const put = await app.inject({ method: 'PUT', url: '/settings', headers, payload: { notify_funded: false, theme: 'dark' } })
    expect(put.statusCode).toBe(200)
    expect(put.json()).toMatchObject({ notify_funded: false, notify_failed: true, theme: 'dark' })

    const get = await app.inject({ method: 'GET', url: '/settings', headers })
    expect(get.json()).toMatchObject({ notify_funded: false, theme: 'dark' })
  })

  it('saves notify_failed and every theme', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const headers = { authorization: `Bearer ${await token(app, address, sk)}` }

    for (const theme of ['light', 'dark', 'system'] as const) {
      const put = await app.inject({ method: 'PUT', url: '/settings', headers, payload: { notify_failed: false, theme } })
      expect(put.statusCode).toBe(200)
      expect(put.json()).toMatchObject({ notify_failed: false, theme })
    }
  })

  it('rejects empty and malformed settings', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const headers = { authorization: `Bearer ${await token(app, address, sk)}` }

    const empty = await app.inject({ method: 'PUT', url: '/settings', headers, payload: {} })
    const badBool = await app.inject({ method: 'PUT', url: '/settings', headers, payload: { notify_funded: 'yes' } })
    const badBool2 = await app.inject({ method: 'PUT', url: '/settings', headers, payload: { notify_failed: 0 } })
    const badTheme = await app.inject({ method: 'PUT', url: '/settings', headers, payload: { theme: 'neon' } })
    const notObject = await app.inject({
      method: 'PUT',
      url: '/settings',
      headers: { ...headers, 'content-type': 'application/json' },
      payload: '"nope"',
    })

    expect(empty.statusCode).toBe(400)
    expect(empty.json()).toStrictEqual({ error: 'nothing to update' })
    expect(badBool.statusCode).toBe(400)
    expect(badBool.json<{ error: string }>().error).toContain('notify_funded')
    expect(badBool2.statusCode).toBe(400)
    expect(badBool2.json<{ error: string }>().error).toContain('notify_failed')
    expect(badTheme.statusCode).toBe(400)
    expect(badTheme.json<{ error: string }>().error).toContain('theme')
    expect(notObject.statusCode).toBe(400)
    expect(notObject.json<{ error: string }>().error).toBeTypeOf('string')
  })

  it('returns 500 when the settings write fails', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const headers = { authorization: `Bearer ${await token(app, address, sk)}` }
    const failure = vi.spyOn(testPool(), 'query').mockRejectedValueOnce(new Error('relation missing'))

    const response = await app.inject({ method: 'PUT', url: '/settings', headers, payload: { theme: 'dark' } })
    failure.mockRestore()

    expect(response.statusCode).toBe(500)
    expect(response.json()).toStrictEqual({ error: 'internal server error' })
  })
})

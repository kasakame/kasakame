import assert from 'node:assert/strict'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isRecord } from '../record.ts'
import { CID_V0, keypair, sessionCookie, testApp, testPool } from '../test-fixtures.ts'
import { blockAddress, unblockAddress } from '../uploads/abuse.ts'
import { EMAIL_AUTH_TAG_BYTES, EMAIL_IV_BYTES, EMAIL_KEY_VERSION } from './contacts.ts'

const AVATAR = CID_V0
const VALID_ADDRESS = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAY5HFKQ'

async function resetProfileState(): Promise<void> {
  await testPool().query('DELETE FROM notification_contacts')
  await testPool().query('DELETE FROM profiles')
  await testPool().query('DELETE FROM settings')
  await testPool().query('DELETE FROM auth_nonces')
  await testPool().query('DELETE FROM blocked_addresses')
}

describe('profiles', () => {
  afterEach(async () => {
    vi.restoreAllMocks()
    await resetProfileState()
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
    const auth = await sessionCookie(app, address, sk)

    const put = await app.inject({
      method: 'PUT',
      url: '/profiles',
      headers: { cookie: auth },
      payload: { display_name: 'Kyogre Fan', bio: 'Collector', avatar_cid: AVATAR, email: 'kyogre@example.com' },
    })
    expect(put.statusCode).toBe(200)
    expect(put.json()).toMatchObject({ address, display_name: 'Kyogre Fan', bio: 'Collector', email: 'kyogre@example.com' })

    const get = await app.inject({ method: 'GET', url: `/profiles?address=${address}` })
    expect(get.statusCode).toBe(200)
    expect(get.json()).toStrictEqual({ address, display_name: 'Kyogre Fan', bio: 'Collector', avatar_cid: AVATAR })
    expect(get.json()).not.toHaveProperty('email')

    const own = await app.inject({ method: 'GET', url: '/profiles/me', headers: { cookie: auth } })
    expect(own.statusCode).toBe(200)
    expect(own.json()).toMatchObject({ address, email: 'kyogre@example.com' })
  })

  it('returns matching public profiles for a batch without emails or blocked profiles', async () => {
    const app = testApp()
    const first = keypair()
    const second = keypair()
    const blocked = keypair()
    const missing = keypair()
    await app.inject({
      method: 'PUT',
      url: '/profiles',
      headers: { cookie: await sessionCookie(app, first.address, first.sk) },
      payload: { display_name: 'Kyogre', bio: 'Collector', avatar_cid: AVATAR, email: 'kyogre@example.com' },
    })
    await app.inject({
      method: 'PUT',
      url: '/profiles',
      headers: { cookie: await sessionCookie(app, second.address, second.sk) },
      payload: { display_name: 'Groudon' },
    })
    await app.inject({
      method: 'PUT',
      url: '/profiles',
      headers: { cookie: await sessionCookie(app, blocked.address, blocked.sk) },
      payload: { display_name: 'Blocked' },
    })
    await blockAddress(blocked.address, 'spam campaign', testPool())
    const query = [first.address, second.address, first.address, blocked.address, missing.address]
      .map((address) => `addresses=${address}`)
      .join('&')

    const response = await app.inject({ method: 'GET', url: `/profiles/batch?${query}` })

    expect(response.statusCode).toBe(200)
    const { profiles } = response.json<{ profiles: { address: string }[] }>()
    expect(profiles).toHaveLength(2)
    const byAddress = new Map(profiles.map((profile) => [profile.address, profile]))
    expect(byAddress.get(first.address)).toStrictEqual({
      address: first.address,
      display_name: 'Kyogre',
      avatar_cid: AVATAR,
      bio: 'Collector',
    })
    expect(byAddress.get(second.address)).toStrictEqual({
      address: second.address,
      display_name: 'Groudon',
      avatar_cid: null,
      bio: null,
    })
    expect(byAddress.has(blocked.address)).toBe(false)
    expect(byAddress.has(missing.address)).toBe(false)
  })

  it('deduplicates batch addresses before querying Postgres', async () => {
    const app = testApp()
    const querySpy = vi.spyOn(testPool(), 'query')

    const response = await app.inject({
      method: 'GET',
      url: `/profiles/batch?addresses=${VALID_ADDRESS}&addresses=${VALID_ADDRESS}`,
    })

    expect(response.statusCode).toBe(200)
    expect(response.json()).toStrictEqual({ profiles: [] })
    expect(querySpy).toHaveBeenCalledTimes(1)
    expect(querySpy.mock.calls[0]?.[1]).toStrictEqual([[VALID_ADDRESS]])
  })

  it('rejects invalid, missing, and oversized batch address lists', async () => {
    const app = testApp()
    const fifty = Array.from({ length: 50 }, () => `addresses=${VALID_ADDRESS}`).join('&')
    const fiftyOne = Array.from({ length: 51 }, () => `addresses=${VALID_ADDRESS}`).join('&')

    const accepted = await app.inject({ method: 'GET', url: `/profiles/batch?${fifty}` })
    const tooMany = await app.inject({ method: 'GET', url: `/profiles/batch?${fiftyOne}` })
    const invalid = await app.inject({ method: 'GET', url: '/profiles/batch?addresses=not-an-address' })
    const mixedInvalid = await app.inject({
      method: 'GET',
      url: `/profiles/batch?addresses=${VALID_ADDRESS}&addresses=not-an-address`,
    })
    const missing = await app.inject({ method: 'GET', url: '/profiles/batch' })
    const empty = await app.inject({ method: 'GET', url: '/profiles/batch?addresses=' })

    expect(accepted.statusCode).toBe(200)
    expect(tooMany.statusCode).toBe(400)
    expect(invalid.statusCode).toBe(400)
    expect(mixedInvalid.statusCode).toBe(400)
    expect(missing.statusCode).toBe(400)
    expect(empty.statusCode).toBe(400)
  })

  it('rate-limits batch public profile reads by IP', async () => {
    const app = testApp()
    const url = `/profiles/batch?addresses=${VALID_ADDRESS}`

    for (let index = 0; index < 30; index++) {
      expect((await app.inject({ method: 'GET', url })).statusCode).toBe(200)
    }
    const limited = await app.inject({ method: 'GET', url })

    expect(limited.statusCode).toBe(429)
    expect(limited.headers['retry-after']).toMatch(/^\d+$/u)
  })

  it('rejects blocked profile edits and hides the public profile until unblocked', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const headers = { cookie: await sessionCookie(app, address, sk) }
    await app.inject({ method: 'PUT', url: '/profiles', headers, payload: { display_name: 'Before', bio: 'spam' } })
    await blockAddress(address, 'spam campaign', testPool())
    const freshHeaders = { cookie: await sessionCookie(app, address, sk) }

    const blockedPut = await app.inject({
      method: 'PUT',
      url: '/profiles',
      headers: freshHeaders,
      payload: { display_name: 'After' },
    })
    const malformed = await app.inject({
      method: 'PUT',
      url: '/profiles',
      headers: { ...freshHeaders, 'content-type': 'application/json' },
      payload: '"nope"',
    })
    const hidden = await app.inject({ method: 'GET', url: `/profiles?address=${address}` })

    expect(blockedPut.statusCode).toBe(403)
    expect(blockedPut.json()).toStrictEqual({ error: 'profile edits are disabled for this address' })
    expect(malformed.statusCode).toBe(403)
    expect(hidden.statusCode).toBe(404)
    expect(hidden.json()).toStrictEqual({ error: 'profile not found' })
    const { rows } = await testPool().query<{ display_name: string }>('SELECT display_name FROM profiles WHERE address = $1', [address])
    expect(rows).toStrictEqual([{ display_name: 'Before' }])

    await unblockAddress(address, testPool())
    const restored = await app.inject({ method: 'GET', url: `/profiles?address=${address}` })
    expect(restored.statusCode).toBe(200)
  })

  it('partially updates and clears fields while keeping the stored email', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const headers = { cookie: await sessionCookie(app, address, sk) }

    await app.inject({
      method: 'PUT',
      url: '/profiles',
      headers,
      payload: { display_name: 'Old', bio: 'Old bio', email: 'kyogre@example.com' },
    })
    const updated = await app.inject({ method: 'PUT', url: '/profiles', headers, payload: { display_name: 'New', bio: null } })

    expect(updated.statusCode).toBe(200)
    expect(updated.json()).toMatchObject({ display_name: 'New', bio: null, email: 'kyogre@example.com' })
  })

  it('normalizes empty profile fields to null and clears the encrypted contact', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const headers = { cookie: await sessionCookie(app, address, sk) }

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
    }>('SELECT display_name, bio, avatar_cid FROM profiles WHERE address = $1', [address])
    expect(rows).toStrictEqual([{ display_name: null, bio: null, avatar_cid: null }])
    const contacts = await testPool().query('SELECT 1 FROM notification_contacts WHERE address = $1', [address])
    expect(contacts.rowCount).toBe(0)
    const own = await app.inject({ method: 'GET', url: '/profiles/me', headers })
    expect(own.statusCode).toBe(200)
    expect(own.json()).toMatchObject({ address, email: null })
  })

  it('stores the notification email encrypted outside profiles with a fresh IV per write', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const headers = { cookie: await sessionCookie(app, address, sk) }
    await app.inject({
      method: 'PUT',
      url: '/profiles',
      headers,
      payload: { display_name: 'Kyogre', email: 'kyogre@example.com' },
    })

    const profileEmailColumn = await testPool().query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = current_schema() AND table_name = 'profiles' AND column_name = 'email'`,
    )
    expect(profileEmailColumn.rows).toStrictEqual([])

    const readContact = async (): Promise<{
      email_ciphertext: Buffer
      email_iv: Buffer
      email_auth_tag: Buffer
      key_version: number
    }> => {
      const { rows } = await testPool().query<{
        email_ciphertext: Buffer
        email_iv: Buffer
        email_auth_tag: Buffer
        key_version: number
      }>('SELECT email_ciphertext, email_iv, email_auth_tag, key_version FROM notification_contacts WHERE address = $1', [address])
      expect(rows).toHaveLength(1)
      const [row] = rows
      assert(row !== undefined)
      return row
    }

    const first = await readContact()
    expect(first.email_iv).toHaveLength(EMAIL_IV_BYTES)
    expect(first.email_auth_tag).toHaveLength(EMAIL_AUTH_TAG_BYTES)
    expect(first.key_version).toBe(EMAIL_KEY_VERSION)
    expect(first.email_ciphertext.toString('utf8')).not.toContain('kyogre@example.com')
    expect(JSON.stringify(first)).not.toContain('kyogre@example.com')

    const updated = await app.inject({
      method: 'PUT',
      url: '/profiles',
      headers,
      payload: { email: 'kyogre@example.com' },
    })
    expect(updated.statusCode).toBe(200)
    expect(updated.json()).toMatchObject({ address, email: 'kyogre@example.com' })
    const second = await readContact()
    expect(second.email_iv.equals(first.email_iv)).toBe(false)
    expect(second.email_ciphertext.equals(first.email_ciphertext)).toBe(false)

    const own = await app.inject({ method: 'GET', url: '/profiles/me', headers })
    expect(own.statusCode).toBe(200)
    expect(own.json()).toMatchObject({ address, email: 'kyogre@example.com' })
    const publicProfile = await app.inject({ method: 'GET', url: `/profiles?address=${address}` })
    expect(publicProfile.statusCode).toBe(200)
    expect(publicProfile.json()).not.toHaveProperty('email')
  })

  it('creates a profile for an email-only write and clears it idempotently', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const headers = { cookie: await sessionCookie(app, address, sk) }

    const created = await app.inject({ method: 'PUT', url: '/profiles', headers, payload: { email: 'solo@example.com' } })
    expect(created.statusCode).toBe(200)
    expect(created.json()).toStrictEqual({ address, display_name: null, avatar_cid: null, bio: null, email: 'solo@example.com' })
    const publicProfile = await app.inject({ method: 'GET', url: `/profiles?address=${address}` })
    expect(publicProfile.statusCode).toBe(200)
    expect(publicProfile.json()).not.toHaveProperty('email')

    for (const email of ['', null] as const) {
      const cleared = await app.inject({ method: 'PUT', url: '/profiles', headers, payload: { email } })
      expect(cleared.statusCode).toBe(200)
      expect(cleared.json()).toMatchObject({ address, email: null })
    }
    expect((await testPool().query('SELECT 1 FROM notification_contacts WHERE address = $1', [address])).rowCount).toBe(0)
  })

  it('cascades encrypted contact deletion when the profile is deleted', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const headers = { cookie: await sessionCookie(app, address, sk) }
    await app.inject({ method: 'PUT', url: '/profiles', headers, payload: { email: 'delete@example.com' } })

    const deleted = await testPool().query('DELETE FROM profiles WHERE address = $1', [address])
    expect(deleted.rowCount).toBe(1)
    expect((await testPool().query('SELECT 1 FROM notification_contacts WHERE address = $1', [address])).rowCount).toBe(0)
  })

  it('keeps standard multiline text in bio', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const headers = { cookie: await sessionCookie(app, address, sk) }
    const bio = 'First line\nSecond line\r\nThird line'

    const response = await app.inject({ method: 'PUT', url: '/profiles', headers, payload: { bio } })

    expect(response.statusCode).toBe(200)
    expect(response.json()).toMatchObject({ bio })
  })

  it('rejects NUL and control characters in every profile text field', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const headers = { cookie: await sessionCookie(app, address, sk) }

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
    const headers = { cookie: await sessionCookie(app, address, sk) }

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
    const headers = { cookie: await sessionCookie(app, address, sk) }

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
    const headers = { cookie: await sessionCookie(app, address, sk) }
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
    const deletion = await app.inject({ method: 'DELETE', url: '/profiles/me' })

    expect(put.statusCode).toBe(401)
    expect(settings.statusCode).toBe(401)
    expect(own.statusCode).toBe(401)
    expect(deletion.statusCode).toBe(401)
  })

  it('deletes profile, encrypted contact, and settings idempotently', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const headers = { cookie: await sessionCookie(app, address, sk) }
    const other = keypair()
    const otherHeaders = { cookie: await sessionCookie(app, other.address, other.sk) }
    await app.inject({
      method: 'PUT',
      url: '/profiles',
      headers,
      payload: { display_name: 'Kyogre', bio: 'Collector', email: 'kyogre@example.com' },
    })
    await app.inject({ method: 'PUT', url: '/settings', headers, payload: { notify_funded: false, theme: 'dark' } })
    await app.inject({ method: 'PUT', url: '/profiles', headers: otherHeaders, payload: { display_name: 'Keep' } })

    const deleted = await app.inject({ method: 'DELETE', url: '/profiles/me', headers })
    const repeated = await app.inject({ method: 'DELETE', url: '/profiles/me', headers })
    const publicProfile = await app.inject({ method: 'GET', url: `/profiles?address=${address}` })
    const ownProfile = await app.inject({ method: 'GET', url: '/profiles/me', headers })
    const settings = await app.inject({ method: 'GET', url: '/settings', headers })
    const kept = await app.inject({ method: 'GET', url: `/profiles?address=${other.address}` })

    expect(deleted.statusCode).toBe(204)
    expect(deleted.body).toBe('')
    expect(repeated.statusCode).toBe(204)
    expect(publicProfile.statusCode).toBe(404)
    expect(ownProfile.statusCode).toBe(404)
    expect(settings.statusCode).toBe(200)
    expect(settings.json()).toStrictEqual({ address, notify_funded: true, notify_failed: true, theme: 'system' })
    expect(kept.statusCode).toBe(200)
    expect(kept.json()).toMatchObject({ address: other.address, display_name: 'Keep' })
    for (const table of ['profiles', 'settings', 'notification_contacts']) {
      const { rowCount } = await testPool().query(`SELECT 1 FROM ${table} WHERE address = $1`, [address])
      expect(rowCount).toBe(0)
    }
  })

  it('returns 404 for a missing owner profile', async () => {
    const app = testApp()
    const { address, sk } = keypair()

    const response = await app.inject({
      method: 'GET',
      url: '/profiles/me',
      headers: { cookie: await sessionCookie(app, address, sk) },
    })

    expect(response.statusCode).toBe(404)
  })
})

describe('settings', () => {
  afterEach(async () => {
    vi.restoreAllMocks()
    await resetProfileState()
  })

  it('serves defaults before anything is saved', async () => {
    const app = testApp()
    const { address, sk } = keypair()

    const response = await app.inject({
      method: 'GET',
      url: '/settings',
      headers: { cookie: await sessionCookie(app, address, sk) },
    })

    expect(response.statusCode).toBe(200)
    expect(response.json()).toMatchObject({ address, notify_funded: true, notify_failed: true, theme: 'system' })
  })

  it('rate-limits each authenticated profile and settings route', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const app = testApp()
      const { address, sk } = keypair()
      const headers = { cookie: await sessionCookie(app, address, sk) }

      for (const request of [
        { method: 'GET' as const, url: '/profiles/me' },
        { method: 'DELETE' as const, url: '/profiles/me' },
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
      const secondHeaders = { cookie: await sessionCookie(app, second.address, second.sk) }
      expect((await app.inject({ method: 'GET', url: '/settings', headers: secondHeaders })).statusCode).toBe(200)

      const publicRead = await app.inject({ method: 'GET', url: `/profiles?address=${VALID_ADDRESS}` })
      expect(publicRead.statusCode).toBe(404)

      vi.setSystemTime(Date.now() + 61_000)
      expect((await app.inject({ method: 'GET', url: '/settings', headers })).statusCode).toBe(200)
    } finally {
      vi.useRealTimers()
    }
  })

  it('rate-limits unauthenticated owner profile routes by IP', async () => {
    const app = testApp()
    const headers = { cookie: 'session=bogus' }

    for (const request of [
      { method: 'PUT' as const, url: '/profiles', payload: {} },
      { method: 'DELETE' as const, url: '/profiles/me' },
    ]) {
      for (let index = 0; index < 60; index++) {
        expect((await app.inject({ ...request, headers })).statusCode).toBe(401)
      }
      expect((await app.inject({ ...request, headers })).statusCode).toBe(429)
    }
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
    const headers = { cookie: await sessionCookie(app, address, sk) }

    const put = await app.inject({ method: 'PUT', url: '/settings', headers, payload: { notify_funded: false, theme: 'dark' } })
    expect(put.statusCode).toBe(200)
    expect(put.json()).toMatchObject({ notify_funded: false, notify_failed: true, theme: 'dark' })

    const get = await app.inject({ method: 'GET', url: '/settings', headers })
    expect(get.json()).toMatchObject({ notify_funded: false, theme: 'dark' })
  })

  it('saves notify_failed and every theme', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const headers = { cookie: await sessionCookie(app, address, sk) }

    for (const theme of ['light', 'dark', 'system'] as const) {
      const put = await app.inject({ method: 'PUT', url: '/settings', headers, payload: { notify_failed: false, theme } })
      expect(put.statusCode).toBe(200)
      expect(put.json()).toMatchObject({ notify_failed: false, theme })
    }
  })

  it('rejects empty and malformed settings', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const headers = { cookie: await sessionCookie(app, address, sk) }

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
    const headers = { cookie: await sessionCookie(app, address, sk) }
    const failure = vi.spyOn(testPool(), 'query').mockRejectedValueOnce(new Error('relation missing'))

    const response = await app.inject({ method: 'PUT', url: '/settings', headers, payload: { theme: 'dark' } })
    failure.mockRestore()

    expect(response.statusCode).toBe(500)
    expect(response.json()).toStrictEqual({ error: 'internal server error' })
  })
})

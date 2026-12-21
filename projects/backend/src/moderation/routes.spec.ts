import { afterEach, describe, expect, it } from 'vitest'
import { keypair, sessionCookie, testApp, testPool } from '../test-fixtures.ts'
import { blockAddress } from '../uploads/abuse.ts'
import { hideCampaign, MAX_DAILY_REPORTS_PER_WALLET, reportCampaign } from './store.ts'

describe('moderation', () => {
  afterEach(async () => {
    await testPool().query('DELETE FROM hidden_campaigns')
    await testPool().query('DELETE FROM blocked_addresses')
    await testPool().query('DELETE FROM campaign_reports')
  })

  it('shares the IPv6 /64 bucket for blocked-address reads', async () => {
    const app = testApp()

    for (let index = 0; index < 30; index++) {
      expect(
        (
          await app.inject({
            method: 'GET',
            url: '/moderation/blocked-addresses',
            remoteAddress: '2001:db8:1:2::1',
          })
        ).statusCode,
      ).toBe(200)
    }
    const sameSubnet = await app.inject({
      method: 'GET',
      url: '/moderation/blocked-addresses',
      remoteAddress: '2001:db8:1:2:9:9:9:9',
    })

    expect(sameSubnet.statusCode).toBe(429)
  })

  it('lists blocked creators and hidden campaigns for the browse catalog', async () => {
    const app = testApp()
    const empty = await app.inject({ method: 'GET', url: '/moderation/blocked-addresses' })

    expect(empty.statusCode).toBe(200)
    expect(empty.json()).toStrictEqual({ addresses: [], campaign_ids: [] })

    const first = keypair().address
    const second = keypair().address
    await blockAddress(second, 'spam campaign', testPool())
    await blockAddress(first, 'spam campaign', testPool())
    await hideCampaign('42', testPool())
    await hideCampaign('7', testPool())

    const listed = await app.inject({ method: 'GET', url: '/moderation/blocked-addresses' })

    expect(listed.statusCode).toBe(200)
    expect(listed.json()).toStrictEqual({ addresses: [first, second].sort(), campaign_ids: ['7', '42'] })
    expect(listed.headers['cache-control']).toBe('public, max-age=30')
  })

  it('stores an authenticated report without blocking or hiding the campaign', async () => {
    const app = testApp()
    const { address, sk } = keypair()

    const response = await app.inject({
      method: 'POST',
      url: '/moderation/reports',
      headers: { cookie: await sessionCookie(app, address, sk) },
      payload: { appId: '42', reason: 'spam', note: 'fake giveaway' },
    })

    expect(response.statusCode).toBe(200)
    expect(response.json()).toStrictEqual({ ok: true })
    const { rows } = await testPool().query('SELECT app_id, reporter, reason, note FROM campaign_reports')
    expect(rows).toStrictEqual([{ app_id: '42', reporter: address, reason: 'spam', note: 'fake giveaway' }])
    const moderation = await app.inject({ method: 'GET', url: '/moderation/blocked-addresses' })
    expect(moderation.json()).toStrictEqual({ addresses: [], campaign_ids: [] })
  })

  it('updates duplicate reports from the same wallet for the same campaign', async () => {
    const app = testApp()
    const first = keypair()
    const second = keypair()
    const firstHeaders = { cookie: await sessionCookie(app, first.address, first.sk) }
    const secondHeaders = { cookie: await sessionCookie(app, second.address, second.sk) }

    await app.inject({
      method: 'POST',
      url: '/moderation/reports',
      headers: firstHeaders,
      payload: { appId: '42', reason: 'spam', note: 'first report' },
    })
    const updated = await app.inject({
      method: 'POST',
      url: '/moderation/reports',
      headers: firstHeaders,
      payload: { appId: '42', reason: 'scam' },
    })
    await app.inject({
      method: 'POST',
      url: '/moderation/reports',
      headers: secondHeaders,
      payload: { appId: '42', reason: 'abuse', note: 'other witness' },
    })

    expect(updated.statusCode).toBe(200)
    const { rows } = await testPool().query<{ app_id: string; reporter: string; reason: string; note: string | null }>(
      'SELECT app_id, reporter, reason, note FROM campaign_reports',
    )
    const byReporter = new Map(rows.map((row) => [row.reporter, row]))
    expect(rows).toHaveLength(2)
    expect(byReporter.get(first.address)).toStrictEqual({
      app_id: '42',
      reporter: first.address,
      reason: 'scam',
      note: null,
    })
    expect(byReporter.get(second.address)).toStrictEqual({
      app_id: '42',
      reporter: second.address,
      reason: 'abuse',
      note: 'other witness',
    })
  })

  it('rejects unauthenticated reports', async () => {
    const app = testApp()

    const response = await app.inject({
      method: 'POST',
      url: '/moderation/reports',
      payload: { appId: '42', reason: 'spam' },
    })

    expect(response.statusCode).toBe(401)
    const { rowCount } = await testPool().query('SELECT 1 FROM campaign_reports')
    expect(rowCount).toBe(0)
  })

  it('rejects reports from blocked addresses with 403 without storing a row', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const headers = { cookie: await sessionCookie(app, address, sk) }
    await blockAddress(address, 'spam campaign', testPool())
    const freshHeaders = { cookie: await sessionCookie(app, address, sk) }

    const revoked = await app.inject({ method: 'POST', url: '/moderation/reports', headers, payload: { appId: '42', reason: 'spam' } })
    const blocked = await app.inject({
      method: 'POST',
      url: '/moderation/reports',
      headers: freshHeaders,
      payload: { appId: '42', reason: 'spam' },
    })

    expect(revoked.statusCode).toBe(401)
    expect(blocked.statusCode).toBe(403)
    expect(blocked.json()).toStrictEqual({ error: 'reports are disabled for this address' })
    expect((await testPool().query('SELECT 1 FROM campaign_reports')).rowCount).toBe(0)
  })

  it('rejects invalid report bodies and oversized notes', async () => {
    const app = testApp()
    const base = { appId: '42', reason: 'spam' }
    const invalid = [
      { ...base, appId: '0' },
      { ...base, appId: '18446744073709551616' },
      { ...base, reason: 'unknown' },
      { ...base, note: 'x'.repeat(501) },
      { ...base, note: 'bad\u0000note' },
      { reason: 'spam' },
      { appId: '42' },
    ]

    for (const payload of invalid) {
      const headers = { cookie: await sessionCookie(app) }
      expect((await app.inject({ method: 'POST', url: '/moderation/reports', headers, payload })).statusCode).toBe(400)
    }
    const headers = { cookie: await sessionCookie(app) }
    const oversized = await app.inject({
      method: 'POST',
      url: '/moderation/reports',
      headers,
      payload: { ...base, note: 'x'.repeat(5_000) },
    })
    const accepted = await app.inject({
      method: 'POST',
      url: '/moderation/reports',
      headers,
      payload: { ...base, note: 'x'.repeat(500) },
    })

    expect(oversized.statusCode).toBe(413)
    expect(accepted.statusCode).toBe(200)
  })

  it('rate-limits reports per wallet', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const headers = { cookie: await sessionCookie(app, address, sk) }
    const payload = { appId: '42', reason: 'spam' }

    for (let index = 0; index < 5; index++) {
      expect((await app.inject({ method: 'POST', url: '/moderation/reports', headers, payload })).statusCode).toBe(200)
    }
    const limited = await app.inject({
      method: 'POST',
      url: '/moderation/reports',
      headers,
      payload: { appId: '99', reason: 'spam' },
    })

    expect(limited.statusCode).toBe(429)
    expect(limited.json()).toStrictEqual({ error: 'Too many reports. Wait a minute and try again.' })
    expect(limited.headers['retry-after']).toMatch(/^[1-9]\d*$/u)
    expect((await testPool().query('SELECT 1 FROM campaign_reports WHERE app_id = $1', ['99'])).rowCount).toBe(0)
  })

  it('returns 429 with Retry-After when a wallet hits its daily report cap', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const headers = { cookie: await sessionCookie(app, address, sk) }
    for (let index = 0; index < MAX_DAILY_REPORTS_PER_WALLET; index++) {
      await reportCampaign(address, { appId: String(index + 1), reason: 'spam' }, testPool())
    }

    const capped = await app.inject({
      method: 'POST',
      url: '/moderation/reports',
      headers,
      payload: { appId: '999', reason: 'spam' },
    })
    const updated = await app.inject({
      method: 'POST',
      url: '/moderation/reports',
      headers,
      payload: { appId: '1', reason: 'scam' },
    })

    expect(capped.statusCode).toBe(429)
    expect(capped.json()).toStrictEqual({ error: 'Daily report limit reached. Try again tomorrow.' })
    expect(capped.headers['retry-after']).toMatch(/^[1-9]\d*$/u)
    expect(Number(capped.headers['retry-after'])).toBeLessThanOrEqual(86_400)
    expect(updated.statusCode).toBe(200)
    expect((await testPool().query('SELECT 1 FROM campaign_reports WHERE reporter = $1', [address])).rowCount).toBe(
      MAX_DAILY_REPORTS_PER_WALLET,
    )
  })

  it('rate-limits unauthenticated reports by IP', async () => {
    const app = testApp()
    const headers = { cookie: 'session=bogus' }
    const payload = { appId: '42', reason: 'spam' }

    for (let index = 0; index < 60; index++) {
      expect((await app.inject({ method: 'POST', url: '/moderation/reports', headers, payload })).statusCode).toBe(401)
    }
    expect((await app.inject({ method: 'POST', url: '/moderation/reports', headers, payload })).statusCode).toBe(429)
  })
})

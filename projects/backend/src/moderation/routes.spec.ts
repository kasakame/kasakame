import { afterEach, describe, expect, it } from 'vitest'
import { keypair, testApp, testPool } from '../test-fixtures.ts'
import { blockAddress } from '../uploads/abuse.ts'
import { hideCampaign } from './store.ts'

describe('moderation', () => {
  afterEach(async () => {
    await testPool().query('DELETE FROM hidden_campaigns')
    await testPool().query('DELETE FROM blocked_addresses')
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
})

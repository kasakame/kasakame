import { afterEach, describe, expect, it } from 'vitest'
import { buildApp } from '../app.ts'
import { pool } from '../db.ts'
import { keypair } from '../test-fixtures.ts'
import { blockAddress } from '../uploads/abuse.ts'

describe('moderation', () => {
  afterEach(async () => {
    await pool().query('DELETE FROM blocked_addresses')
  })

  it('shares the IPv6 /64 bucket for blocked-address reads', async () => {
    const app = buildApp()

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

  it('lists blocked creators in address order for the browse catalog', async () => {
    const app = buildApp()
    const empty = await app.inject({ method: 'GET', url: '/moderation/blocked-addresses' })

    expect(empty.statusCode).toBe(200)
    expect(empty.json()).toStrictEqual({ addresses: [] })

    const first = keypair().address
    const second = keypair().address
    await blockAddress(second, 'spam campaign')
    await blockAddress(first, 'spam campaign')

    const listed = await app.inject({ method: 'GET', url: '/moderation/blocked-addresses' })

    expect(listed.statusCode).toBe(200)
    expect(listed.json()).toStrictEqual({ addresses: [first, second].sort() })
    expect(listed.headers['cache-control']).toBe('no-store')
  })
})

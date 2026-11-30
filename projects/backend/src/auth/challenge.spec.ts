import { afterEach, describe, expect, it } from 'vitest'
import { buildApp } from '../app.js'
import { pool } from '../db.js'
import { arc60Sign, keypair, siwaData } from '../test-fixtures.js'
import { createChallenge } from './challenge.js'

describe('challenge lifecycle', () => {
  afterEach(async () => {
    await pool().query('DELETE FROM auth_nonces')
  })

  it('replaces the previous live challenge for an address', async () => {
    const app = buildApp()
    const { address, sk } = keypair()
    const first = await createChallenge(address)
    const second = await createChallenge(address)
    const live = await pool().query<{ nonce: string }>('SELECT nonce FROM auth_nonces WHERE address = $1 AND used_at IS NULL', [address])
    expect(live.rows.map((row) => row.nonce)).toStrictEqual([second.nonce])

    const firstData = siwaData(first.nonce, address)
    const firstSigned = arc60Sign(firstData, sk)
    const rejected = await app.inject({
      method: 'POST',
      url: '/auth/verify',
      payload: { address, data: firstData, ...firstSigned },
    })
    expect(rejected.statusCode).toBe(400)

    const secondData = siwaData(second.nonce, address)
    const secondSigned = arc60Sign(secondData, sk)
    const accepted = await app.inject({
      method: 'POST',
      url: '/auth/verify',
      payload: { address, data: secondData, ...secondSigned },
    })
    expect(accepted.statusCode).toBe(200)
  })

  it('purges expired nonces when issuing a challenge', async () => {
    const { address } = keypair()
    await pool().query("INSERT INTO auth_nonces (nonce, address, expires_at) VALUES ('expired-nonce', $1, now() - interval '1 minute')", [
      address,
    ])

    await createChallenge(address)

    const expired = await pool().query('SELECT 1 FROM auth_nonces WHERE nonce = $1', ['expired-nonce'])
    expect(expired.rowCount).toBe(0)
  })
})

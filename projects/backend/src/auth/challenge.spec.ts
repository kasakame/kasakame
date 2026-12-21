import { afterEach, describe, expect, it, vi } from 'vitest'
import { arc60Sign, keypair, siwaData, testApp, testPool } from '../test-fixtures.ts'
import { createChallenge } from './challenge.ts'

const TABLE_CLEANUP_SQL = 'DELETE FROM auth_nonces WHERE expires_at <= now()'

describe('challenge lifecycle', () => {
  afterEach(async () => {
    vi.restoreAllMocks()
    vi.useRealTimers()
    await testPool().query('DELETE FROM auth_nonces')
  })

  it('keeps multiple live challenges for the same address', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const first = await createChallenge(address, testPool())
    const second = await createChallenge(address, testPool())
    expect(first.nonce).toMatch(/^[0-9a-f]{32}$/u)
    expect(second.nonce).toMatch(/^[0-9a-f]{32}$/u)
    const live = await testPool().query<{ nonce: string }>(
      'SELECT nonce FROM auth_nonces WHERE address = $1 AND used_at IS NULL ORDER BY nonce',
      [address],
    )
    expect(live.rows.map((row) => row.nonce)).toStrictEqual([first.nonce, second.nonce].sort())

    for (const nonce of [first.nonce, second.nonce]) {
      const data = siwaData(nonce, address)
      const signed = arc60Sign(data, sk)
      const accepted = await app.inject({
        method: 'POST',
        url: '/auth/verify',
        payload: { address, data, ...signed },
      })
      expect(accepted.statusCode).toBe(200)
    }
  })

  it('caps live challenges per address', async () => {
    const { address } = keypair()
    const oldest = await createChallenge(address, testPool())
    for (let index = 0; index < 5; index++) {
      await createChallenge(address, testPool())
    }
    const newest = await createChallenge(address, testPool())

    const live = await testPool().query<{ nonce: string }>('SELECT nonce FROM auth_nonces WHERE address = $1 AND used_at IS NULL', [
      address,
    ])
    const liveNonces = live.rows.map((row) => row.nonce)
    expect(liveNonces).toHaveLength(5)
    expect(liveNonces).not.toContain(oldest.nonce)
    expect(liveNonces).toContain(newest.nonce)
  })

  it('caps concurrent challenges for the same address atomically at five', async () => {
    const { address } = keypair()
    const issued = await Promise.all(Array.from({ length: 10 }, () => createChallenge(address, testPool())))
    const issuedSet = new Set(issued.map((challenge) => challenge.nonce))

    const live = await testPool().query<{ nonce: string }>('SELECT nonce FROM auth_nonces WHERE address = $1 AND used_at IS NULL', [
      address,
    ])
    expect(live.rows).toHaveLength(5)
    expect(live.rows.every((row) => issuedSet.has(row.nonce))).toBe(true)
  })

  it('purges expired nonces for the challenged address', async () => {
    const { address } = keypair()
    await testPool().query(
      "INSERT INTO auth_nonces (nonce, address, expires_at) VALUES ('expired-nonce', $1, now() - interval '1 minute')",
      [address],
    )

    await createChallenge(address, testPool())

    const expired = await testPool().query('SELECT 1 FROM auth_nonces WHERE nonce = $1', ['expired-nonce'])
    expect(expired.rowCount).toBe(0)
  })

  it('throttles table-wide expired cleanup', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 24 * 60 * 60 * 1000)
    const { address } = keypair()
    const query = vi.spyOn(testPool(), 'query')
    const tableCleanups = (): number => query.mock.calls.filter(([sql]) => sql === TABLE_CLEANUP_SQL).length

    await createChallenge(address, testPool())
    expect(tableCleanups()).toBe(1)

    await createChallenge(address, testPool())
    expect(tableCleanups()).toBe(1)

    vi.setSystemTime(Date.now() + 24 * 60 * 60 * 1000)
    await createChallenge(address, testPool())
    expect(tableCleanups()).toBe(2)
  })
})

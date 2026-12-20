import { afterEach, describe, expect, it } from 'vitest'
import { CID_V0, keypair, resetUploadState, sessionCookie, testApp, testPool } from '../test-fixtures.ts'
import { blockAddress, isAddressBlocked, recordTakedown } from './abuse.ts'

describe('abuse controls', () => {
  afterEach(async () => {
    await resetUploadState()
  })

  it('blocks an address once and reports it', async () => {
    const { address } = keypair()

    expect(await isAddressBlocked(address, testPool())).toBe(false)
    await blockAddress(address, 'spam campaign', testPool())
    await blockAddress(address, 'second report', testPool())
    expect(await isAddressBlocked(address, testPool())).toBe(true)

    const { rows } = await testPool().query<{ reason: string }>('SELECT reason FROM blocked_addresses WHERE address = $1', [address])
    expect(rows).toStrictEqual([{ reason: 'spam campaign' }])
  })

  it('revokes every active session when blocking an address', async () => {
    const app = testApp()
    const { address, sk } = keypair()
    const other = keypair()
    const cookie = await sessionCookie(app, address, sk)
    const otherCookie = await sessionCookie(app, other.address, other.sk)

    expect((await app.inject({ method: 'GET', url: '/me', headers: { cookie } })).statusCode).toBe(200)
    expect((await app.inject({ method: 'GET', url: '/me', headers: { cookie: otherCookie } })).statusCode).toBe(200)
    await blockAddress(address, 'spam campaign', testPool())

    expect((await app.inject({ method: 'GET', url: '/me', headers: { cookie } })).statusCode).toBe(401)
    expect((await app.inject({ method: 'GET', url: '/me', headers: { cookie: otherCookie } })).statusCode).toBe(200)
  })

  it('keeps the latest takedown outcome per CID', async () => {
    const { address } = keypair()

    await recordTakedown(address, CID_V0, 'spam campaign', 'failed', testPool())
    await recordTakedown(address, CID_V0, 'retried', 'unpinned', testPool())
    await recordTakedown(address, CID_V0, 'retried', 'unpinned', testPool())

    const { rows } = await testPool().query<{ cid: string; reason: string; status: string }>(
      'SELECT cid, reason, status FROM takedown_cids WHERE address = $1',
      [address],
    )
    expect(rows).toStrictEqual([{ cid: CID_V0, reason: 'retried', status: 'unpinned' }])
  })
})

import { afterEach, describe, expect, it } from 'vitest'
import { CID_V0, CID_V1, keypair, resetUploadState, sessionCookie, testApp, testPool } from '../test-fixtures.ts'
import { blockAddress, isAddressBlocked, listUploadedCids, recordTakedown, recordUpload, unblockAddress } from './abuse.ts'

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

  it('records uploaded CIDs per address and deduplicates repeated pins', async () => {
    const first = keypair()
    const second = keypair()

    await recordUpload(first.address, CID_V0, 'image', 1234, testPool())
    await recordUpload(first.address, CID_V0, 'image', 1234, testPool())
    await recordUpload(first.address, CID_V1, 'metadata', 56, testPool())
    await recordUpload(second.address, CID_V1, 'image', 78, testPool())

    expect(await listUploadedCids(first.address, testPool())).toStrictEqual([CID_V0, CID_V1])
    expect(await listUploadedCids(second.address, testPool())).toStrictEqual([CID_V1])
    const { rows } = await testPool().query<{ cid: string; kind: string; bytes: string; has_created_at: boolean }>(
      'SELECT cid, kind, bytes::text AS bytes, created_at IS NOT NULL AS has_created_at FROM uploaded_cids WHERE address = $1 ORDER BY uploaded_cids.bytes',
      [first.address],
    )
    expect(rows).toStrictEqual([
      { cid: CID_V1, kind: 'metadata', bytes: '56', has_created_at: true },
      { cid: CID_V0, kind: 'image', bytes: '1234', has_created_at: true },
    ])
  })

  it('unblocks one address without affecting other blocked addresses', async () => {
    const target = keypair()
    const other = keypair()
    await blockAddress(target.address, 'false positive', testPool())
    await blockAddress(other.address, 'spam', testPool())

    await unblockAddress(target.address, testPool())

    expect(await isAddressBlocked(target.address, testPool())).toBe(false)
    expect(await isAddressBlocked(other.address, testPool())).toBe(true)
    await unblockAddress(target.address, testPool())
    expect(await isAddressBlocked(target.address, testPool())).toBe(false)
  })
})

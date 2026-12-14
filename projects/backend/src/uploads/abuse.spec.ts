import { afterEach, describe, expect, it } from 'vitest'
import { pool } from '../db.ts'
import { CID_V0, keypair, resetUploadState } from '../test-fixtures.ts'
import { blockAddress, isAddressBlocked, recordTakedown } from './abuse.ts'

describe('abuse controls', () => {
  afterEach(async () => {
    await resetUploadState()
  })

  it('blocks an address once and reports it', async () => {
    const { address } = keypair()

    expect(await isAddressBlocked(address)).toBe(false)
    await blockAddress(address, 'spam campaign')
    await blockAddress(address, 'second report')
    expect(await isAddressBlocked(address)).toBe(true)

    const { rows } = await pool().query<{ reason: string }>('SELECT reason FROM blocked_addresses WHERE address = $1', [address])
    expect(rows).toStrictEqual([{ reason: 'spam campaign' }])
  })

  it('keeps the latest takedown outcome per CID', async () => {
    const { address } = keypair()

    await recordTakedown(address, CID_V0, 'spam campaign', 'failed')
    await recordTakedown(address, CID_V0, 'retried', 'unpinned')
    await recordTakedown(address, CID_V0, 'retried', 'unpinned')

    const { rows } = await pool().query<{ cid: string; reason: string; status: string }>(
      'SELECT cid, reason, status FROM takedown_cids WHERE address = $1',
      [address],
    )
    expect(rows).toStrictEqual([{ cid: CID_V0, reason: 'retried', status: 'unpinned' }])
  })
})

import { afterEach, describe, expect, it } from 'vitest'
import { pool } from '../db.ts'
import { ALERT_UPLOAD_BYTES, DAILY_UPLOAD_BYTES, reserveUpload } from './quota.ts'

const ADDRESS = 'QUOTA_TEST_ADDRESS'

describe('reserveUpload', () => {
  afterEach(async () => {
    await pool().query('DELETE FROM upload_quotas')
  })

  it('accumulates bytes and alerts once at the threshold', async () => {
    expect(await reserveUpload(ADDRESS, ALERT_UPLOAD_BYTES - 1)).toStrictEqual({ allowed: true, alert: false })
    expect(await reserveUpload(ADDRESS, 2)).toStrictEqual({ allowed: true, alert: true })
    expect(await reserveUpload(ADDRESS, 1)).toStrictEqual({ allowed: true, alert: false })
  })

  it('rejects uploads over the daily limit', async () => {
    expect(await reserveUpload(ADDRESS, DAILY_UPLOAD_BYTES)).toStrictEqual({ allowed: true, alert: true })
    expect(await reserveUpload(ADDRESS, 1)).toStrictEqual({ allowed: false, alert: false })
  })

  it('rejects a single upload larger than the daily limit', async () => {
    expect(await reserveUpload(ADDRESS, DAILY_UPLOAD_BYTES + 1)).toStrictEqual({ allowed: false, alert: false })
  })

  it('keeps budgets separate per address', async () => {
    expect(await reserveUpload(ADDRESS, DAILY_UPLOAD_BYTES)).toStrictEqual({ allowed: true, alert: true })
    expect(await reserveUpload(`${ADDRESS}_2`, 1)).toStrictEqual({ allowed: true, alert: false })
  })
})

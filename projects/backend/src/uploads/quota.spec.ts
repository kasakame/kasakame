import { afterEach, describe, expect, it } from 'vitest'
import { pool } from '../db.ts'
import { ALERT_UPLOAD_BYTES, DAILY_UPLOAD_BYTES, GLOBAL_DAILY_UPLOAD_BYTES, remainingUploadBytes, reserveUpload } from './quota.ts'

const ADDRESS = 'QUOTA_TEST_ADDRESS'

describe('reserveUpload', () => {
  afterEach(async () => {
    await pool().query('DELETE FROM upload_quotas')
    await pool().query('DELETE FROM upload_global_quotas')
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

  it('reports remaining address bytes', async () => {
    expect(await remainingUploadBytes(ADDRESS)).toBe(DAILY_UPLOAD_BYTES)
    await reserveUpload(ADDRESS, 10)
    expect(await remainingUploadBytes(ADDRESS)).toBe(DAILY_UPLOAD_BYTES - 10)
    await reserveUpload(ADDRESS, DAILY_UPLOAD_BYTES - 10)
    expect(await remainingUploadBytes(ADDRESS)).toBe(0)
  })

  it('reports the smaller of address and global remaining', async () => {
    await pool().query('INSERT INTO upload_global_quotas (day, bytes) VALUES (CURRENT_DATE, $1)', [GLOBAL_DAILY_UPLOAD_BYTES - 5])
    expect(await remainingUploadBytes(ADDRESS)).toBe(5)
  })

  it('rolls back when the reservation query fails', async () => {
    await expect(reserveUpload(ADDRESS, Number.NaN)).rejects.toThrow()
  })

  it('rolls back the address reservation when the global budget is full', async () => {
    const wallets = Array.from(
      { length: Math.floor(GLOBAL_DAILY_UPLOAD_BYTES / DAILY_UPLOAD_BYTES) },
      (_, index) => `${ADDRESS}_${String(index)}`,
    )
    for (const wallet of wallets) {
      expect((await reserveUpload(wallet, DAILY_UPLOAD_BYTES)).allowed).toBe(true)
    }
    const remainder = GLOBAL_DAILY_UPLOAD_BYTES - wallets.length * DAILY_UPLOAD_BYTES
    expect((await reserveUpload(`${ADDRESS}_last`, remainder)).allowed).toBe(true)
    const rejected = `${ADDRESS}_over`
    expect(await reserveUpload(rejected, 1)).toStrictEqual({ allowed: false, alert: false })
    const { rows } = await pool().query('SELECT 1 FROM upload_quotas WHERE address = $1', [rejected])
    expect(rows).toHaveLength(0)
  })
})

import type { Pool } from 'pg'

// A cover is capped at 5 MiB, so 50 MiB is ten covers per address per day.
export const DAILY_UPLOAD_BYTES = 52_428_800
export const ALERT_UPLOAD_BYTES = 26_214_400
// Twenty addresses at their individual cap; protects the shared Pinata account from Sybil wallets.
export const GLOBAL_DAILY_UPLOAD_BYTES = 1_073_741_824

const QUOTA_DAY_SQL = "(now() AT TIME ZONE 'UTC')::date"
const MS_PER_SECOND = 1_000
const MS_PER_DAY = 86_400_000

/**
 * Whole seconds remaining until the next UTC midnight quota reset (at least 1).
 *
 * @param nowMs Current epoch timestamp in milliseconds.
 * @returns Positive integer seconds for a `Retry-After` header.
 */
export function secondsUntilUtcMidnight(nowMs = Date.now()): number {
  return Math.ceil((MS_PER_DAY - (nowMs % MS_PER_DAY)) / MS_PER_SECOND)
}

/** Whether a reservation fits the daily budget and crosses the alert threshold. */
export interface UploadReservation {
  allowed: boolean
  alert: boolean
}

/**
 * Remaining daily bytes for an address.
 *
 * @param address Authenticated wallet address.
 * @param pool Postgres pool.
 * @returns Bytes left in the address budget.
 */
export async function remainingUploadBytes(address: string, pool: Pool): Promise<number> {
  const { rows } = await pool.query<{ remaining: string }>(
    `SELECT LEAST(
       GREATEST($2::bigint - COALESCE((SELECT bytes FROM upload_quotas WHERE address = $1 AND day = ${QUOTA_DAY_SQL}), 0), 0),
       GREATEST($3::bigint - COALESCE((SELECT bytes FROM upload_global_quotas WHERE day = ${QUOTA_DAY_SQL}), 0), 0)
     )::text AS remaining`,
    [address, DAILY_UPLOAD_BYTES, GLOBAL_DAILY_UPLOAD_BYTES],
  )
  // SELECT always yields one row.
  /* v8 ignore next */
  return Number(rows[0]?.remaining ?? 0)
}

/**
 * Reserve upload bytes against the address and global daily budgets; a failed pin still spends the reservation.
 *
 * @param address Authenticated wallet address.
 * @param bytes Upload size in bytes.
 * @param pool Postgres pool.
 * @returns Whether the upload fits and whether this reservation crossed the alert threshold.
 */
export async function reserveUpload(address: string, bytes: number, pool: Pool): Promise<UploadReservation> {
  if (!Number.isSafeInteger(bytes) || bytes < 0) {
    throw new RangeError('upload bytes must be a non-negative safe integer')
  }
  if (bytes > DAILY_UPLOAD_BYTES) return { allowed: false, alert: false }
  const client = await pool.connect()
  const rollback = async (): Promise<boolean> => {
    try {
      await client.query('ROLLBACK')
      return true
    } catch {
      // Rollback failures must not mask the original error; discard that client in finally.
      return false
    }
  }
  let healthy = true
  try {
    await client.query('BEGIN')
    const addressResult = await client.query<{ address: string }>(
      `INSERT INTO upload_quotas (address, day, bytes)
       VALUES ($1, ${QUOTA_DAY_SQL}, $2)
       ON CONFLICT (address, day) DO UPDATE
       SET bytes = upload_quotas.bytes + EXCLUDED.bytes
       WHERE upload_quotas.bytes + EXCLUDED.bytes <= $3
       RETURNING address`,
      [address, bytes, DAILY_UPLOAD_BYTES],
    )
    if (addressResult.rows.length === 0) {
      healthy = await rollback()
      return { allowed: false, alert: false }
    }
    const globalResult = await client.query<{ day: string }>(
      `INSERT INTO upload_global_quotas (day, bytes)
       VALUES (${QUOTA_DAY_SQL}, $1)
       ON CONFLICT (day) DO UPDATE
       SET bytes = upload_global_quotas.bytes + EXCLUDED.bytes
       WHERE upload_global_quotas.bytes + EXCLUDED.bytes <= $2
       RETURNING day`,
      [bytes, GLOBAL_DAILY_UPLOAD_BYTES],
    )
    if (globalResult.rows.length === 0) {
      healthy = await rollback()
      return { allowed: false, alert: false }
    }
    // The conditional update marks the alert once; concurrent reservations cannot log it twice.
    const { rowCount } = await client.query(
      `UPDATE upload_quotas SET alerted = true
       WHERE address = $1 AND day = ${QUOTA_DAY_SQL} AND alerted = false AND bytes >= $2`,
      [address, ALERT_UPLOAD_BYTES],
    )
    await client.query('COMMIT')
    return { allowed: true, alert: rowCount === 1 }
  } catch (error) {
    healthy = await rollback()
    throw error
  } finally {
    if (healthy) client.release()
    else client.release(true)
  }
}

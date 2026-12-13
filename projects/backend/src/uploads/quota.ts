import { pool } from '../db.ts'

// A cover is capped at 5 MiB, so 50 MiB is ten covers per address per day.
export const DAILY_UPLOAD_BYTES = 52_428_800
export const ALERT_UPLOAD_BYTES = 26_214_400
// Twenty addresses at their individual cap; protects the shared Pinata account from Sybil wallets.
export const GLOBAL_DAILY_UPLOAD_BYTES = 1_073_741_824

/** Whether a reservation fits the daily budget and crosses the alert threshold. */
export interface UploadReservation {
  allowed: boolean
  alert: boolean
}

/**
 * Remaining daily bytes for an address.
 *
 * @param address Authenticated wallet address.
 * @returns Bytes left in the address budget.
 */
export async function remainingUploadBytes(address: string): Promise<number> {
  const { rows } = await pool().query<{ remaining: string }>(
    `SELECT LEAST(
       GREATEST($2::bigint - COALESCE((SELECT bytes FROM upload_quotas WHERE address = $1 AND day = CURRENT_DATE), 0), 0),
       GREATEST($3::bigint - COALESCE((SELECT bytes FROM upload_global_quotas WHERE day = CURRENT_DATE), 0), 0)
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
 * @returns Whether the upload fits and whether this reservation crossed the alert threshold.
 */
export async function reserveUpload(address: string, bytes: number): Promise<UploadReservation> {
  if (bytes > DAILY_UPLOAD_BYTES) return { allowed: false, alert: false }
  const client = await pool().connect()
  try {
    await client.query('BEGIN')
    const addressResult = await client.query<{ address: string }>(
      `INSERT INTO upload_quotas (address, day, bytes)
       VALUES ($1, CURRENT_DATE, $2)
       ON CONFLICT (address, day) DO UPDATE
       SET bytes = upload_quotas.bytes + EXCLUDED.bytes
       WHERE upload_quotas.bytes + EXCLUDED.bytes <= $3
       RETURNING address`,
      [address, bytes, DAILY_UPLOAD_BYTES],
    )
    if (addressResult.rows.length === 0) {
      await client.query('ROLLBACK')
      return { allowed: false, alert: false }
    }
    const globalResult = await client.query<{ day: string }>(
      `INSERT INTO upload_global_quotas (day, bytes)
       VALUES (CURRENT_DATE, $1)
       ON CONFLICT (day) DO UPDATE
       SET bytes = upload_global_quotas.bytes + EXCLUDED.bytes
       WHERE upload_global_quotas.bytes + EXCLUDED.bytes <= $2
       RETURNING day`,
      [bytes, GLOBAL_DAILY_UPLOAD_BYTES],
    )
    if (globalResult.rows.length === 0) {
      await client.query('ROLLBACK')
      return { allowed: false, alert: false }
    }
    // The conditional update marks the alert once; concurrent reservations cannot log it twice.
    const { rowCount } = await client.query(
      `UPDATE upload_quotas SET alerted = true
       WHERE address = $1 AND day = CURRENT_DATE AND alerted = false AND bytes >= $2`,
      [address, ALERT_UPLOAD_BYTES],
    )
    await client.query('COMMIT')
    return { allowed: true, alert: rowCount === 1 }
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

import { pool } from '../db.ts'

// A cover is capped at 5 MiB, so 50 MiB is ten covers per address per day.
export const DAILY_UPLOAD_BYTES = 52_428_800
export const ALERT_UPLOAD_BYTES = 26_214_400

/** Whether a reservation fits the daily budget and crosses the alert threshold. */
export interface UploadReservation {
  allowed: boolean
  alert: boolean
}

/**
 * Reserve upload bytes against the address's daily budget; a failed pin still spends the reservation.
 *
 * @param address Authenticated wallet address.
 * @param bytes Upload size in bytes.
 * @returns Whether the upload fits and whether this reservation crossed the alert threshold.
 */
export async function reserveUpload(address: string, bytes: number): Promise<UploadReservation> {
  if (bytes > DAILY_UPLOAD_BYTES) return { allowed: false, alert: false }
  const { rows } = await pool().query<{ address: string }>(
    `INSERT INTO upload_quotas (address, day, bytes)
     VALUES ($1, CURRENT_DATE, $2)
     ON CONFLICT (address, day) DO UPDATE
     SET bytes = upload_quotas.bytes + EXCLUDED.bytes
     WHERE upload_quotas.bytes + EXCLUDED.bytes <= $3
     RETURNING address`,
    [address, bytes, DAILY_UPLOAD_BYTES],
  )
  if (rows.length === 0) return { allowed: false, alert: false }
  // The conditional update marks the alert once; concurrent reservations cannot log it twice.
  const { rowCount } = await pool().query(
    `UPDATE upload_quotas SET alerted = true
     WHERE address = $1 AND day = CURRENT_DATE AND alerted = false AND bytes >= $2`,
    [address, ALERT_UPLOAD_BYTES],
  )
  return { allowed: true, alert: rowCount === 1 }
}

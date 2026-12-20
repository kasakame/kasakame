import type { Pool } from 'pg'

/** Outcome recorded for one CID in the takedown audit trail. */
type TakedownStatus = 'already-unpinned' | 'failed' | 'unpinned'

/**
 * Whether uploads are disabled for an address.
 *
 * @param address Wallet address.
 * @param pool Postgres pool.
 * @returns True when the address is blocked.
 */
export async function isAddressBlocked(address: string, pool: Pool): Promise<boolean> {
  const { rowCount } = await pool.query('SELECT 1 FROM blocked_addresses WHERE address = $1', [address])
  return rowCount === 1
}

/**
 * Block an uploader; repeated blocks keep the first recorded reason.
 *
 * @param address Wallet address.
 * @param reason Operator-visible reason.
 * @param pool Postgres pool.
 */
export async function blockAddress(address: string, reason: string, pool: Pool): Promise<void> {
  // Single statement keeps blocking and session revocation atomic.
  await pool.query(
    `WITH blocked AS (
       INSERT INTO blocked_addresses (address, reason) VALUES ($1, $2) ON CONFLICT (address) DO NOTHING
     )
     DELETE FROM sessions WHERE address = $1`,
    [address, reason],
  )
}

/**
 * Record the latest takedown outcome for a CID, including failed attempts.
 *
 * @param address Uploader address.
 * @param cid CID targeted by the operator.
 * @param reason Operator-visible reason.
 * @param status Latest outcome.
 * @param pool Postgres pool.
 */
export async function recordTakedown(address: string, cid: string, reason: string, status: TakedownStatus, pool: Pool): Promise<void> {
  await pool.query(
    `INSERT INTO takedown_cids (address, cid, reason, status)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (address, cid) DO UPDATE
     SET reason = EXCLUDED.reason, status = EXCLUDED.status, attempted_at = now()`,
    [address, cid, reason, status],
  )
}

export type { TakedownStatus }

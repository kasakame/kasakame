import { MAX_UINT64 } from '@kasakame/constants'
import type { Pool } from 'pg'
import { withTransaction } from '../db.ts'
import { ValidationError } from '../errors.ts'
import type { ReportInput } from '../schemas.ts'

const MAX_APP_ID = MAX_UINT64.toString()
const APP_ID_PATTERN = /^[1-9]\d*$/u
export const MAX_DAILY_REPORTS_PER_WALLET = 20
// Distinct advisory-lock salt from auth_nonces (0) so per-address locks never contend across subsystems.
const REPORT_LOCK_NAMESPACE = 1

/**
 * Whether a value is a canonical positive decimal uint64 campaign app ID.
 *
 * @param value Candidate app ID.
 * @returns True when the value is valid.
 */
export function isValidCampaignAppId(value: string): boolean {
  return APP_ID_PATTERN.test(value) && (value.length < MAX_APP_ID.length || (value.length === MAX_APP_ID.length && value <= MAX_APP_ID))
}

/**
 * List blocked creator addresses in address order.
 *
 * @param pool Postgres pool.
 * @returns Blocked creator addresses.
 */
export async function listBlockedAddresses(pool: Pool): Promise<string[]> {
  const { rows } = await pool.query<{ address: string }>('SELECT address FROM blocked_addresses ORDER BY address')
  return rows.map((row) => row.address)
}

/**
 * List hidden campaign app IDs in numeric order.
 *
 * @param pool Postgres pool.
 * @returns Decimal campaign app IDs.
 */
export async function listHiddenCampaigns(pool: Pool): Promise<string[]> {
  const { rows } = await pool.query<{ app_id: string }>('SELECT app_id FROM hidden_campaigns ORDER BY length(app_id), app_id')
  return rows.map((row) => row.app_id)
}

/**
 * Hide a campaign app ID from the public browse catalog; repeated hides keep the first timestamp.
 *
 * @param appId Decimal campaign app ID.
 * @param pool Postgres pool.
 */
export async function hideCampaign(appId: string, pool: Pool): Promise<void> {
  if (!isValidCampaignAppId(appId)) {
    throw new ValidationError(`invalid campaign app id: ${appId}`)
  }
  await pool.query('INSERT INTO hidden_campaigns (app_id) VALUES ($1) ON CONFLICT (app_id) DO NOTHING', [appId])
}

/**
 * Unhide a campaign app ID; unknown IDs are ignored.
 *
 * @param appId Decimal campaign app ID.
 * @param pool Postgres pool.
 */
export async function unhideCampaign(appId: string, pool: Pool): Promise<void> {
  if (!isValidCampaignAppId(appId)) {
    throw new ValidationError(`invalid campaign app id: ${appId}`)
  }
  await pool.query('DELETE FROM hidden_campaigns WHERE app_id = $1', [appId])
}

/**
 * Store a wallet's report for a campaign, updating existing rows and capping distinct new reports per UTC day.
 *
 * @param reporter Reporting wallet address (from the session, never the body).
 * @param body Validated report body; blank notes are stored as null.
 * @param pool Postgres pool.
 * @returns True when stored or updated, false when the wallet's daily report cap is reached.
 */
export async function reportCampaign(reporter: string, body: ReportInput, pool: Pool): Promise<boolean> {
  const { appId, reason, note } = body
  if (!isValidCampaignAppId(appId)) {
    throw new ValidationError(`invalid campaign app id: ${appId}`)
  }
  return withTransaction(pool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, $2))', [reporter, REPORT_LOCK_NAMESPACE])
    const { rowCount } = await client.query(
      `INSERT INTO campaign_reports (app_id, reporter, reason, note)
       SELECT $1, $2, $3, $4
       WHERE EXISTS (
         SELECT 1 FROM campaign_reports WHERE app_id = $1 AND reporter = $2
       ) OR (
         SELECT count(*) FROM campaign_reports
         WHERE reporter = $2
           AND created_at >= (date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')
       ) < $5
       ON CONFLICT (app_id, reporter) DO UPDATE SET
         reason = EXCLUDED.reason,
         note = EXCLUDED.note,
         updated_at = now()
       RETURNING app_id`,
      [appId, reporter, reason, note === undefined || note === '' ? null : note, MAX_DAILY_REPORTS_PER_WALLET],
    )
    return rowCount === 1
  })
}

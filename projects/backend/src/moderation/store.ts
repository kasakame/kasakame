import type { Pool } from 'pg'
import { ValidationError } from '../errors.ts'
import type { ReportInput } from '../schemas.ts'

const MAX_APP_ID = '18446744073709551615'
const APP_ID_PATTERN = /^[1-9]\d*$/u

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
 * Store a wallet's report for a campaign, updating the existing row on repeat reports.
 *
 * @param reporter Reporting wallet address (from the session, never the body).
 * @param body Validated report body; blank notes are stored as null.
 * @param pool Postgres pool.
 */
export async function reportCampaign(reporter: string, body: ReportInput, pool: Pool): Promise<void> {
  const { appId, reason, note } = body
  if (!isValidCampaignAppId(appId)) {
    throw new ValidationError(`invalid campaign app id: ${appId}`)
  }
  await pool.query(
    `INSERT INTO campaign_reports (app_id, reporter, reason, note)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (app_id, reporter) DO UPDATE SET
       reason = EXCLUDED.reason,
       note = EXCLUDED.note,
       updated_at = now()`,
    [appId, reporter, reason, note === undefined || note === '' ? null : note],
  )
}

import type { Pool } from 'pg'
import { ValidationError } from '../errors.ts'
import type { ProfileInput, SettingsInput } from '../schemas.ts'

// The SQL placeholder offset (address is $1).
const SQL_PARAM_OFFSET = 2

/** A creator profile; nullable fields are unset. */
export interface Profile {
  address: string
  display_name: string | null
  avatar_cid: string | null
  bio: string | null
  email: string | null
}

/** A public creator profile; the email stays private to the owner. */
export type PublicProfile = Omit<Profile, 'email'>

/** Notification and display settings; the backend serves defaults when no row exists. */
export interface Settings {
  address: string
  notify_funded: boolean
  notify_failed: boolean
  theme: string
}

const SETTINGS_DEFAULTS = { notify_funded: true, notify_failed: true, theme: 'system' }

/**
 * Fetch a public profile by address; the email is never selected.
 *
 * @param address Wallet address.
 * @param pool Postgres pool.
 * @returns The public profile, or null when never set.
 */
export async function getPublicProfile(address: string, pool: Pool): Promise<PublicProfile | null> {
  const { rows } = await pool.query<PublicProfile>('SELECT address, display_name, avatar_cid, bio FROM profiles WHERE address = $1', [
    address,
  ])
  const [profile] = rows
  return profile ?? null
}

/**
 * Fetch a full profile by address for its owner.
 *
 * @param address Wallet address.
 * @param pool Postgres pool.
 * @returns The profile, or null when never set.
 */
export async function getProfile(address: string, pool: Pool): Promise<Profile | null> {
  const { rows } = await pool.query<Profile>('SELECT address, display_name, avatar_cid, bio, email FROM profiles WHERE address = $1', [
    address,
  ])
  const [profile] = rows
  return profile ?? null
}

/**
 * Build the partial-update statement shared by profile and settings writes.
 *
 * @param table Target table.
 * @param columns Columns present in the request.
 * @param returning Columns to return.
 * @returns Parameterized upsert SQL; the address is `$1`.
 */
function upsertSql(table: string, columns: readonly string[], returning: string): string {
  const placeholders = columns.map((_, index) => `$${String(index + SQL_PARAM_OFFSET)}`).join(', ')
  const sets = columns.map((column, index) => `${column} = $${String(index + SQL_PARAM_OFFSET)}`).join(', ')
  return `INSERT INTO ${table} (address, ${columns.join(', ')}, updated_at) VALUES ($1, ${placeholders}, now())
     ON CONFLICT (address) DO UPDATE SET ${sets}, updated_at = now()
     RETURNING ${returning}`
}

/**
 * Create or partially update the caller's profile. Omitted fields keep their values, explicit null or empty strings clear them.
 *
 * @param address Wallet address (from the session, never the body).
 * @param body Validated request body with optional profile fields.
 * @param pool Postgres pool.
 * @returns The updated profile.
 */
export async function upsertProfile(address: string, body: ProfileInput, pool: Pool): Promise<Profile> {
  const fields: [string, string | null][] = []
  for (const field of ['display_name', 'avatar_cid', 'bio', 'email'] as const) {
    const value = body[field]
    if (value === undefined) continue
    fields.push([field, value === '' ? null : value])
  }
  if (fields.length === 0) {
    throw new ValidationError('nothing to update')
  }
  const columns = fields.map(([column]) => column)
  const { rows } = await pool.query<Profile>(upsertSql('profiles', columns, 'address, display_name, avatar_cid, bio, email'), [
    address,
    ...fields.map(([, value]) => value),
  ])
  const [profile] = rows
  /* v8 ignore next - RETURNING yields one row on every successful upsert. */
  if (profile === undefined) throw new Error('profile upsert returned no row')
  return profile
}

/**
 * Fetch the caller's settings, falling back to defaults when never saved.
 *
 * @param address Wallet address (from the session).
 * @param pool Postgres pool.
 * @returns The settings.
 */
export async function getSettings(address: string, pool: Pool): Promise<Settings> {
  const { rows } = await pool.query<Settings>('SELECT address, notify_funded, notify_failed, theme FROM settings WHERE address = $1', [
    address,
  ])
  const [settings] = rows
  return settings ?? { address, ...SETTINGS_DEFAULTS }
}

/**
 * Create or partially update the caller's settings.
 *
 * @param address Wallet address (from the session, never the body).
 * @param body Validated request body with optional settings fields.
 * @param pool Postgres pool.
 * @returns The updated settings.
 */
export async function upsertSettings(address: string, body: SettingsInput, pool: Pool): Promise<Settings> {
  const fields: [string, boolean | string][] = []
  if (body.notify_funded !== undefined) fields.push(['notify_funded', body.notify_funded])
  if (body.notify_failed !== undefined) fields.push(['notify_failed', body.notify_failed])
  if (body.theme !== undefined) fields.push(['theme', body.theme])
  if (fields.length === 0) {
    throw new ValidationError('nothing to update')
  }
  const columns = fields.map(([column]) => column)
  const { rows } = await pool.query<Settings>(upsertSql('settings', columns, 'address, notify_funded, notify_failed, theme'), [
    address,
    ...fields.map(([, value]) => value),
  ])
  const [settings] = rows
  /* v8 ignore next - RETURNING yields one row on every successful upsert. */
  if (settings === undefined) throw new Error('settings upsert returned no row')
  return settings
}

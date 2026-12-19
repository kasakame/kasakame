import type { Pool } from 'pg'
import { isCid } from '../cid.ts'
import { ValidationError } from '../errors.ts'
import { isRecord } from '../record.ts'

// Profile field caps and the SQL placeholder offset (address is $1).
const MAX_DISPLAY_NAME = 64
const MAX_AVATAR_CID = 128
const MAX_BIO = 1000
const MAX_EMAIL = 320
const SQL_PARAM_OFFSET = 2
// eslint-disable-next-line regexp/no-super-linear-backtracking -- the field cap bounds the input to 320 chars, so backtracking is not exploitable.
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u
// eslint-disable-next-line no-control-regex -- control characters are exactly what this validation rejects.
const CONTROL_CHARS = /[\u0000-\u001F\u007F-\u009F]/u
// Bio allows LF and CR for multiline text; reject the remaining C0/C1 control characters.
// eslint-disable-next-line no-control-regex -- control characters are exactly what this validation rejects.
const BIO_CONTROL_CHARS = /[\u0000-\u0009\v\f\u000E-\u001F\u007F-\u009F]/u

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

function textField(body: Record<string, unknown>, field: string, max: number): string | null | undefined {
  const value = body[field]
  if (value === undefined) return undefined
  if (value === null) return null
  if (typeof value !== 'string' || value.length > max) {
    throw new ValidationError(`${field} must be a string up to ${String(max)} chars`)
  }
  return value === '' ? null : value
}

/**
 * Whether a string is a plain email address.
 *
 * @param value Candidate email.
 * @returns True for an address-shaped value.
 */
function isEmail(value: string): boolean {
  return EMAIL_PATTERN.test(value)
}

/**
 * Reject NUL/control characters and malformed avatar CIDs or emails before the row reaches SQL.
 *
 * @param field Profile field name.
 * @param value Field value.
 */
function assertFieldValue(field: string, value: string | null): void {
  if (value === null) return
  const controlChars = field === 'bio' ? BIO_CONTROL_CHARS : CONTROL_CHARS
  if (controlChars.test(value)) throw new ValidationError(`${field} contains control characters`)
  if (field === 'avatar_cid' && !isCid(value)) throw new ValidationError('avatar_cid must be a CID')
  if (field === 'email' && !isEmail(value)) throw new ValidationError('email is invalid')
}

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
 * @param body Request body with optional profile fields.
 * @param pool Postgres pool.
 * @returns The updated profile.
 */
export async function upsertProfile(address: string, body: unknown, pool: Pool): Promise<Profile> {
  if (!isRecord(body)) {
    throw new ValidationError('profile must be an object')
  }
  const fields: [string, string | null][] = []
  for (const [field, max] of [
    ['display_name', MAX_DISPLAY_NAME],
    ['avatar_cid', MAX_AVATAR_CID],
    ['bio', MAX_BIO],
    ['email', MAX_EMAIL],
  ] as const) {
    const value = textField(body, field, max)
    if (value === undefined) continue
    assertFieldValue(field, value)
    fields.push([field, value])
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
 * @param body Request body with optional settings fields.
 * @param pool Postgres pool.
 * @returns The updated settings.
 */
export async function upsertSettings(address: string, body: unknown, pool: Pool): Promise<Settings> {
  if (!isRecord(body)) {
    throw new ValidationError('settings must be an object')
  }
  const fields: [string, boolean | string][] = []
  if (body.notify_funded !== undefined) {
    if (typeof body.notify_funded !== 'boolean') throw new ValidationError('notify_funded must be a boolean')
    fields.push(['notify_funded', body.notify_funded])
  }
  if (body.notify_failed !== undefined) {
    if (typeof body.notify_failed !== 'boolean') throw new ValidationError('notify_failed must be a boolean')
    fields.push(['notify_failed', body.notify_failed])
  }
  if (body.theme !== undefined) {
    if (body.theme !== 'light' && body.theme !== 'dark' && body.theme !== 'system')
      throw new ValidationError("theme must be 'light', 'dark', or 'system'")
    fields.push(['theme', body.theme])
  }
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

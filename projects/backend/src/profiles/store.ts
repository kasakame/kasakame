import type { Pool } from 'pg'
import { ValidationError } from '../errors.ts'
import type { ProfileInput, SettingsInput } from '../schemas.ts'
import type { EmailCipher, StoredContact } from './contacts.ts'
import { decryptContact } from './contacts.ts'

// The SQL placeholder offset (address is $1).
const SQL_PARAM_OFFSET = 2
const PUBLIC_PROFILE_COLUMNS = 'address, display_name, avatar_cid, bio'
const PUBLIC_PROFILE_VISIBLE = 'NOT EXISTS (SELECT 1 FROM blocked_addresses WHERE blocked_addresses.address = profiles.address)'
const PROFILE_CONTACT_COLUMNS = `p.address, p.display_name, p.avatar_cid, p.bio,
  CASE WHEN c.address IS NULL THEN NULL ELSE json_build_object(
    'ciphertext', encode(c.email_ciphertext, 'hex'),
    'iv', encode(c.email_iv, 'hex'),
    'authTag', encode(c.email_auth_tag, 'hex'),
    'keyVersion', c.key_version
  ) END AS contact`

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

interface ProfileWithContactRow extends PublicProfile {
  contact: StoredContact | null
}

/**
 * Decrypt a profile row's contact projection for its owner.
 *
 * @param row Profile row with stored contact projection.
 * @param address Wallet address used as AAD.
 * @param cipher Notification email cipher.
 * @returns The profile with its decrypted email.
 */
function profileWithDecryptedEmail(row: ProfileWithContactRow, address: string, cipher: EmailCipher): Profile {
  const { contact, ...profile } = row
  return { ...profile, email: decryptContact(contact, address, cipher) }
}

/** Notification and display settings; the backend serves defaults when no row exists. */
export interface Settings {
  address: string
  notify_funded: boolean
  notify_failed: boolean
  theme: string
}

const SETTINGS_DEFAULTS = { notify_funded: true, notify_failed: true, theme: 'system' }

/**
 * Fetch a public profile by address; the email is never selected and blocked profiles are hidden.
 *
 * @param address Wallet address.
 * @param pool Postgres pool.
 * @returns The public profile, or null when never set or blocked.
 */
export async function getPublicProfile(address: string, pool: Pool): Promise<PublicProfile | null> {
  const { rows } = await pool.query<PublicProfile>(
    `SELECT ${PUBLIC_PROFILE_COLUMNS} FROM profiles
     WHERE profiles.address = $1 AND ${PUBLIC_PROFILE_VISIBLE}`,
    [address],
  )
  const [profile] = rows
  return profile ?? null
}

/**
 * Fetch public profiles for several addresses, hiding blocked profiles.
 *
 * @param addresses Wallet addresses to look up.
 * @param pool Postgres pool.
 * @returns Matching public profiles in address order.
 */
export async function getPublicProfiles(addresses: string[], pool: Pool): Promise<PublicProfile[]> {
  const { rows } = await pool.query<PublicProfile>(
    `SELECT ${PUBLIC_PROFILE_COLUMNS} FROM profiles
     WHERE profiles.address = ANY($1::text[]) AND ${PUBLIC_PROFILE_VISIBLE}
     ORDER BY profiles.address`,
    [addresses],
  )
  return rows
}

/**
 * Fetch a full profile and decrypted notification email for its owner.
 *
 * @param address Wallet address.
 * @param pool Postgres pool.
 * @param cipher Notification email cipher.
 * @returns The profile with decrypted email, or null when the profile row is missing.
 */
export async function getProfile(address: string, pool: Pool, cipher: EmailCipher): Promise<Profile | null> {
  const { rows } = await pool.query<ProfileWithContactRow>(
    `SELECT ${PROFILE_CONTACT_COLUMNS}
     FROM profiles p
     LEFT JOIN notification_contacts c ON c.address = p.address
     WHERE p.address = $1`,
    [address],
  )
  const [row] = rows
  if (row === undefined) return null
  return profileWithDecryptedEmail(row, address, cipher)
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
 * Build the notification-contact mutation CTE and its encrypted parameters.
 *
 * @param address Wallet address used as AAD.
 * @param email Next plaintext email, or null to delete the contact.
 * @param cipher Notification email cipher.
 * @param ciphertextParam First SQL parameter index for the encrypted values.
 * @returns Contact SQL and values to append after the existing parameters.
 */
function contactMutationSql(
  address: string,
  email: string | null,
  cipher: EmailCipher,
  ciphertextParam: number,
): { sql: string; values: (Buffer | number)[] } {
  if (email === null) {
    return { sql: 'DELETE FROM notification_contacts WHERE address = $1 RETURNING address', values: [] }
  }
  const encrypted = cipher.encrypt(email, address)
  const values = [encrypted.ciphertext, encrypted.iv, encrypted.authTag, encrypted.keyVersion]
  const placeholders = values.map((_value, index) => `$${String(ciphertextParam + index)}`).join(', ')
  return {
    sql: `INSERT INTO notification_contacts (address, email_ciphertext, email_iv, email_auth_tag, key_version, updated_at)
      VALUES ($1, ${placeholders}, now())
      ON CONFLICT (address) DO UPDATE SET
        email_ciphertext = EXCLUDED.email_ciphertext,
        email_iv = EXCLUDED.email_iv,
        email_auth_tag = EXCLUDED.email_auth_tag,
        key_version = EXCLUDED.key_version,
        updated_at = now()
      RETURNING address`,
    values,
  }
}

/**
 * Create or partially update the caller's profile and encrypted notification contact. Omitted fields keep their values; explicit null or empty strings clear them.
 *
 * @param address Wallet address (from the session, never the body).
 * @param body Validated request body with optional profile fields.
 * @param pool Postgres pool.
 * @param cipher Notification email cipher.
 * @returns The updated profile with its decrypted email.
 */
export async function upsertProfile(address: string, body: ProfileInput, pool: Pool, cipher: EmailCipher): Promise<Profile> {
  const fields: [string, string | null][] = []
  for (const field of ['display_name', 'avatar_cid', 'bio'] as const) {
    const value = body[field]
    if (value === undefined) continue
    fields.push([field, value === '' ? null : value])
  }
  const { email } = body
  if (fields.length === 0 && email === undefined) {
    throw new ValidationError('nothing to update')
  }
  const columns = fields.map(([column]) => column)
  const values = fields.map(([, value]) => value)
  if (email === undefined) {
    const { rows } = await pool.query<ProfileWithContactRow>(
      `WITH profile AS (${upsertSql('profiles', columns, PUBLIC_PROFILE_COLUMNS)})
       SELECT ${PROFILE_CONTACT_COLUMNS}
       FROM profile p
       LEFT JOIN notification_contacts c ON c.address = p.address`,
      [address, ...values],
    )
    const [row] = rows
    /* v8 ignore next - RETURNING yields one row on every successful upsert. */
    if (row === undefined) throw new Error('profile upsert returned no row')
    return profileWithDecryptedEmail(row, address, cipher)
  }

  const profileSql =
    columns.length === 0
      ? `INSERT INTO profiles (address) VALUES ($1) ON CONFLICT (address) DO UPDATE SET updated_at = now() RETURNING ${PUBLIC_PROFILE_COLUMNS}`
      : upsertSql('profiles', columns, PUBLIC_PROFILE_COLUMNS)
  const params: (string | Buffer | number | null)[] = [address, ...values]
  const nextEmail = email === '' ? null : email
  const contact = contactMutationSql(address, nextEmail, cipher, params.length + 1)
  params.push(...contact.values)
  const { rows } = await pool.query<PublicProfile>(
    `WITH profile AS (${profileSql}), contact AS (${contact.sql})
     SELECT ${PUBLIC_PROFILE_COLUMNS} FROM profile`,
    params,
  )
  const [profile] = rows
  /* v8 ignore next - RETURNING yields one row on every successful upsert. */
  if (profile === undefined) throw new Error('profile upsert returned no row')
  return { ...profile, email: nextEmail }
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

/**
 * Delete an address's profile, encrypted contact, and settings atomically.
 *
 * @param address Wallet address.
 * @param pool Postgres pool.
 */
export async function deleteAccountData(address: string, pool: Pool): Promise<void> {
  await pool.query(
    `WITH removed_profile AS (DELETE FROM profiles WHERE address = $1)
     DELETE FROM settings WHERE address = $1`,
    [address],
  )
}

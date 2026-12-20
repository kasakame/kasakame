/** Move private notification email into an encrypted notification_contacts table. */

const { createCipheriv, createDecipheriv, randomBytes } = require('node:crypto')

// This migration keeps its own crypto and key-validation rules so replaying the snapshot never depends on later app changes.
const EMAIL_ALGORITHM = 'aes-256-gcm'
const EMAIL_IV_BYTES = 12
const EMAIL_KEY_BYTES = 32
const EMAIL_KEY_VERSION = 1
const PLACEHOLDER_VALUES = new Set(['change-me', 'changeme', 'replace-me', 'secret', 'test-secret', 'your-secret-here'])

/**
 * Escape a text value for a migration SQL literal.
 *
 * @param value Text value.
 * @returns Quoted SQL string literal.
 */
function sqlText(value) {
  return `'${value.replaceAll("'", "''")}'`
}

/**
 * Parse the base64 encryption key required to move existing emails.
 *
 * @param raw Raw environment value.
 * @returns The key bytes.
 */
function parseEmailKey(raw) {
  const value = raw?.trim() ?? ''
  if (value === '') {
    throw new Error('EMAIL_ENCRYPTION_KEY is required to migrate stored notification emails')
  }
  if (PLACEHOLDER_VALUES.has(value.toLowerCase())) {
    throw new Error('EMAIL_ENCRYPTION_KEY is a placeholder (see .env.template)')
  }
  const bytes = Buffer.from(value, 'base64')
  if (bytes.length !== EMAIL_KEY_BYTES || bytes.toString('base64') !== value) {
    throw new Error('EMAIL_ENCRYPTION_KEY must be a base64-encoded 32-byte key')
  }
  return bytes
}

/**
 * Encrypt an existing email into bytea SQL expressions for migration backfill.
 *
 * @param email Plaintext email.
 * @param address Wallet address used as AAD.
 * @param key 32-byte encryption key.
 * @returns Ciphertext, IV, auth tag, and key version SQL expressions.
 */
function encryptedEmailSql(email, address, key) {
  const iv = randomBytes(EMAIL_IV_BYTES)
  const cipher = createCipheriv(EMAIL_ALGORITHM, key, iv)
  cipher.setAAD(Buffer.from(address, 'utf8'))
  const ciphertext = Buffer.concat([cipher.update(email, 'utf8'), cipher.final()])
  const toBytea = (bytes) => `decode('${bytes.toString('base64')}', 'base64')`
  return `${toBytea(ciphertext)}, ${toBytea(iv)}, ${toBytea(cipher.getAuthTag())}, ${String(EMAIL_KEY_VERSION)}`
}

/**
 * Decrypt a notification_contacts row for rollback restoration.
 *
 * @param row Stored contact row.
 * @param key 32-byte encryption key.
 * @returns Plaintext email.
 */
function decryptEmail(row, key) {
  if (row.key_version !== EMAIL_KEY_VERSION) {
    throw new Error(`unsupported notification email key version ${String(row.key_version)}`)
  }
  const decipher = createDecipheriv(EMAIL_ALGORITHM, key, row.email_iv)
  decipher.setAAD(Buffer.from(row.address, 'utf8'))
  decipher.setAuthTag(row.email_auth_tag)
  return Buffer.concat([decipher.update(row.email_ciphertext), decipher.final()]).toString('utf8')
}

/**
 * Create notification_contacts, backfill existing emails encrypted, cascade contact deletion with profiles, and drop profiles.email.
 *
 * @param pgm Migration builder.
 */
exports.up = async (/** @type {import('node-pg-migrate').MigrationBuilder} */ pgm) => {
  await pgm.db.query('LOCK TABLE profiles IN ACCESS EXCLUSIVE MODE')
  const existing = await pgm.db.select("SELECT address, email FROM profiles WHERE email IS NOT NULL AND email <> ''")
  const inserts = []
  if (existing.length > 0) {
    const key = parseEmailKey(process.env.EMAIL_ENCRYPTION_KEY)
    for (const row of existing) {
      inserts.push(`INSERT INTO notification_contacts (address, email_ciphertext, email_iv, email_auth_tag, key_version)
        VALUES (${sqlText(row.address)}, ${encryptedEmailSql(row.email, row.address, key)})`)
    }
  }
  pgm.createTable('notification_contacts', {
    address: {
      type: 'text',
      primaryKey: true,
      references: 'profiles(address)',
      onDelete: 'CASCADE',
    },
    email_ciphertext: { type: 'bytea', notNull: true },
    email_iv: { type: 'bytea', notNull: true },
    email_auth_tag: { type: 'bytea', notNull: true },
    key_version: { type: 'integer', notNull: true },
    created_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
    updated_at: { type: 'timestamptz', notNull: true, default: pgm.func('now()') },
  })
  for (const insert of inserts) pgm.sql(insert)
  pgm.dropColumn('profiles', 'email')
}

/**
 * Drop notification_contacts and restore stored emails to profiles.email before dropping the table.
 *
 * @param pgm Migration builder.
 */
exports.down = async (/** @type {import('node-pg-migrate').MigrationBuilder} */ pgm) => {
  await pgm.db.query('LOCK TABLE notification_contacts, profiles IN ACCESS EXCLUSIVE MODE')
  const contacts = await pgm.db.select(
    'SELECT address, email_ciphertext, email_iv, email_auth_tag, key_version FROM notification_contacts ORDER BY address',
  )
  const restores = []
  if (contacts.length > 0) {
    const key = parseEmailKey(process.env.EMAIL_ENCRYPTION_KEY)
    for (const row of contacts) {
      restores.push(`UPDATE profiles SET email = ${sqlText(decryptEmail(row, key))} WHERE address = ${sqlText(row.address)}`)
    }
  }
  pgm.addColumn('profiles', { email: { type: 'text' } })
  for (const restore of restores) pgm.sql(restore)
  pgm.dropTable('notification_contacts')
}

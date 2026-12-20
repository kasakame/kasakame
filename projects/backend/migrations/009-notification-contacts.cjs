/** Move private notification email into an encrypted notification_contacts table. */

const { createCipheriv, randomBytes } = require('node:crypto')

const EMAIL_ALGORITHM = 'aes-256-gcm'
const EMAIL_IV_BYTES = 12
const EMAIL_KEY_BYTES = 32
const EMAIL_KEY_VERSION = 1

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
 * Create notification_contacts, backfill existing emails encrypted, cascade contact deletion with profiles, and drop profiles.email.
 *
 * @param pgm Migration builder.
 */
exports.up = async (/** @type {import('node-pg-migrate').MigrationBuilder} */ pgm) => {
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
 * Drop notification_contacts and restore the legacy profiles.email column.
 *
 * @param pgm Migration builder.
 */
exports.down = (/** @type {import('node-pg-migrate').MigrationBuilder} */ pgm) => {
  pgm.dropTable('notification_contacts')
  pgm.addColumn('profiles', { email: { type: 'text' } })
}

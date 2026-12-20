import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import type { Pool } from 'pg'

const ALGORITHM = 'aes-256-gcm'
const IV_BYTES = 12
// Stored with each ciphertext so future key rotations can select the right key.
const EMAIL_KEY_VERSION = 1

/** Encrypted notification email fields ready for storage. */
interface EncryptedEmail {
  ciphertext: Buffer
  iv: Buffer
  authTag: Buffer
  keyVersion: number
}

/**
 * Encrypt a notification email with AES-256-GCM using a fresh IV and the wallet address as AAD.
 *
 * @param email Plaintext email address.
 * @param address Wallet address used as AAD.
 * @param key 32-byte encryption key.
 * @returns Ciphertext, IV, authentication tag, and key version.
 */
function encryptEmail(email: string, address: string, key: Uint8Array): EncryptedEmail {
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv(ALGORITHM, key, iv)
  cipher.setAAD(Buffer.from(address, 'utf8'))
  const ciphertext = Buffer.concat([cipher.update(email, 'utf8'), cipher.final()])
  return { ciphertext, iv, authTag: cipher.getAuthTag(), keyVersion: EMAIL_KEY_VERSION }
}

/**
 * Decrypt a stored notification email; wrong AAD, key, ciphertext, or key version fails authentication.
 *
 * @param encrypted Encrypted email fields.
 * @param address Wallet address used as AAD.
 * @param key 32-byte encryption key.
 * @returns Plaintext email address.
 */
function decryptEmail(encrypted: EncryptedEmail, address: string, key: Uint8Array): string {
  if (encrypted.keyVersion !== EMAIL_KEY_VERSION) {
    throw new Error(`unsupported notification email key version ${String(encrypted.keyVersion)}`)
  }
  const decipher = createDecipheriv(ALGORITHM, key, encrypted.iv)
  decipher.setAAD(Buffer.from(address, 'utf8'))
  decipher.setAuthTag(encrypted.authTag)
  return Buffer.concat([decipher.update(encrypted.ciphertext), decipher.final()]).toString('utf8')
}

/**
 * Read and decrypt the wallet's notification email, or null when no contact row exists.
 *
 * @param address Wallet address.
 * @param pool Postgres pool.
 * @param key 32-byte encryption key.
 * @returns Plaintext email address, or null when unset.
 */
async function readContactEmail(address: string, pool: Pool, key: Uint8Array): Promise<string | null> {
  const { rows } = await pool.query<EncryptedEmail>(
    `SELECT email_ciphertext AS "ciphertext", email_iv AS "iv", email_auth_tag AS "authTag", key_version AS "keyVersion"
     FROM notification_contacts WHERE address = $1`,
    [address],
  )
  const [contact] = rows
  if (contact === undefined) return null
  return decryptEmail(contact, address, key)
}

export { decryptEmail, EMAIL_KEY_VERSION, encryptEmail, readContactEmail }
export type { EncryptedEmail }

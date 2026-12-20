import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

const ALGORITHM = 'aes-256-gcm'
const EMAIL_IV_BYTES = 12
const EMAIL_AUTH_TAG_BYTES = 16
// Stored with each ciphertext so future key rotations can select the right key.
const EMAIL_KEY_VERSION = 1

/** Encrypted notification email fields ready for storage. */
interface EncryptedEmail {
  ciphertext: Buffer
  iv: Buffer
  authTag: Buffer
  keyVersion: number
}

/** Encrypted contact fields as hex strings in a SQL JSON projection. */
interface StoredContact {
  ciphertext: string
  iv: string
  authTag: string
  keyVersion: number
}

/** AES-256-GCM encrypt/decrypt operations bound to the configured notification email key. */
interface EmailCipher {
  encrypt: (email: string, address: string) => EncryptedEmail
  decrypt: (encrypted: EncryptedEmail, address: string) => string
}

/**
 * Create a notification email cipher bound to the 32-byte key.
 *
 * @param key 32-byte encryption key.
 * @returns The encrypt and decrypt operations.
 */
function createEmailCipher(key: Uint8Array): EmailCipher {
  return {
    encrypt(email, address) {
      const iv = randomBytes(EMAIL_IV_BYTES)
      const cipher = createCipheriv(ALGORITHM, key, iv)
      cipher.setAAD(Buffer.from(address, 'utf8'))
      const ciphertext = Buffer.concat([cipher.update(email, 'utf8'), cipher.final()])
      return { ciphertext, iv, authTag: cipher.getAuthTag(), keyVersion: EMAIL_KEY_VERSION }
    },
    decrypt(encrypted, address) {
      if (encrypted.keyVersion !== EMAIL_KEY_VERSION) {
        throw new Error(`unsupported notification email key version ${String(encrypted.keyVersion)}`)
      }
      const decipher = createDecipheriv(ALGORITHM, key, encrypted.iv)
      decipher.setAAD(Buffer.from(address, 'utf8'))
      decipher.setAuthTag(encrypted.authTag)
      return Buffer.concat([decipher.update(encrypted.ciphertext), decipher.final()]).toString('utf8')
    },
  }
}

/**
 * Decrypt a stored contact projection, or null when the profile has no contact row.
 *
 * @param contact Stored contact projection.
 * @param address Wallet address used as AAD.
 * @param cipher Notification email cipher.
 * @returns Plaintext email address, or null when unset.
 */
function decryptContact(contact: StoredContact | null, address: string, cipher: EmailCipher): string | null {
  if (contact === null) return null
  return cipher.decrypt(
    {
      ciphertext: Buffer.from(contact.ciphertext, 'hex'),
      iv: Buffer.from(contact.iv, 'hex'),
      authTag: Buffer.from(contact.authTag, 'hex'),
      keyVersion: contact.keyVersion,
    },
    address,
  )
}

export { createEmailCipher, decryptContact, EMAIL_AUTH_TAG_BYTES, EMAIL_IV_BYTES, EMAIL_KEY_VERSION }
export type { EmailCipher, EncryptedEmail, StoredContact }

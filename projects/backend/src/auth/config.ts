import { requiredEnv } from '../env.ts'

const MIN_SECRET_BYTES = 32
const GENESIS_HASH_BYTES = 32

/**
 * Deployment domain wallets hash into the ARC-60 authenticator data.
 *
 * @returns The configured `APP_DOMAIN`.
 */
function appDomain(): string {
  return requiredEnv('APP_DOMAIN')
}

/**
 * Deployment URI the SIWA request must carry.
 *
 * @returns The configured `APP_URI`.
 */
function appUri(): string {
  return requiredEnv('APP_URI')
}

/**
 * Optional genesis hash that login payments must carry, so a proof signed for one network cannot be reused on another.
 *
 * @returns The configured 32-byte genesis hash, or undefined when unset.
 */
function loginGenesisHash(): Uint8Array | undefined {
  const value = process.env.GENESIS_HASH
  if (!value) return undefined
  const trimmed = value.trim()
  const bytes = Buffer.from(trimmed, 'base64')
  if (bytes.length !== GENESIS_HASH_BYTES || bytes.toString('base64') !== trimmed) {
    throw new Error('GENESIS_HASH must be a base64-encoded 32-byte hash')
  }
  return bytes
}

/**
 * Fail fast on a malformed GENESIS_HASH.
 */
function assertGenesisHash(): void {
  loginGenesisHash()
}

/**
 * Read and validate the session secret used to sign JWTs.
 *
 * @returns The secret bytes.
 */
function sessionSecret(): Uint8Array {
  const secret = requiredEnv('SESSION_SECRET')
  if (Buffer.byteLength(secret, 'utf8') < MIN_SECRET_BYTES) {
    throw new Error('SESSION_SECRET must be at least 32 bytes (generate one with: openssl rand -hex 32)')
  }
  return new TextEncoder().encode(secret)
}

/**
 * Fail fast on a missing, placeholder, or short session secret.
 */
function assertSessionSecret(): void {
  sessionSecret()
}

export { appDomain, appUri, assertGenesisHash, assertSessionSecret, loginGenesisHash, sessionSecret }

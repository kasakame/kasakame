import algosdk from 'algosdk'
import { pool } from '../db.ts'

const CHALLENGE_TTL_MS = 300_000
const NONCE_BYTES = 16

/** A sign-in challenge for one address: the client embeds the nonce in its SIWA request. */
interface Challenge {
  nonce: string
  expiresAt: string
}

/**
 * Decode base64 to bytes (atob/btoa work in every runtime, unlike Node's Buffer).
 *
 * @param base64 Base64 input.
 * @returns Decoded bytes.
 */
function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

/**
 * Issue a single-use sign-in nonce that the client embeds in the SIWA request it signs.
 *
 * @param address Algorand address to challenge.
 * @returns The nonce and expiry.
 */
async function createChallenge(address: string): Promise<Challenge> {
  const nonceBytes = new Uint8Array(NONCE_BYTES)
  crypto.getRandomValues(nonceBytes)
  const nonce = Buffer.from(nonceBytes).toString('hex')
  const expiresAt = new Date(Date.now() + CHALLENGE_TTL_MS)
  await pool().query('DELETE FROM auth_nonces WHERE expires_at <= now()')
  await pool().query(
    `INSERT INTO auth_nonces (nonce, address, expires_at)
     VALUES ($1, $2, $3)
     ON CONFLICT (address) WHERE used_at IS NULL
     DO UPDATE SET nonce = EXCLUDED.nonce, expires_at = EXCLUDED.expires_at, created_at = now()`,
    [nonce, address, expiresAt.toISOString()],
  )
  return { nonce, expiresAt: expiresAt.toISOString() }
}

/**
 * Claim a live nonce exactly once; a concurrent request finds no row and fails.
 *
 * @param nonce Challenge nonce.
 * @param address Claimed address.
 * @returns Nothing when this call consumed the nonce.
 */
async function consumeNonce(nonce: string, address: string): Promise<void> {
  const claimed = await pool().query(
    'UPDATE auth_nonces SET used_at = now() WHERE nonce = $1 AND address = $2 AND used_at IS NULL AND expires_at > now() RETURNING nonce',
    [nonce, address],
  )
  if (claimed.rowCount !== 1) {
    throw new Error('invalid or expired challenge')
  }
}

/**
 * The exact note a login payment must carry, binding this deployment's domain to a live challenge nonce; the frontend builds the same string.
 *
 * @param domain Deployment domain (matches `APP_DOMAIN`).
 * @param nonce Live challenge nonce for the address.
 * @returns The note text.
 */
function loginNote(domain: string, nonce: string): string {
  return `kasakame login ${domain} ${nonce}`
}

/**
 * Decode a signed login payment and check its shape: a single-key zero self-payment with no close-out or rekey.
 *
 * @param signedTxn Base64 signed transaction bytes.
 * @returns The decoded payment and its signature.
 */
function decodeLoginPayment(signedTxn: string): { txn: algosdk.Transaction; sig: Uint8Array } {
  let decoded: algosdk.SignedTransaction
  try {
    decoded = algosdk.decodeSignedTransaction(base64ToBytes(signedTxn))
  } catch {
    throw new Error('malformed signed transaction')
  }
  const { txn, sig, msig, lsig, sgnr } = decoded
  if (sig === undefined) {
    throw new Error('expected a single key signature')
  }
  if ([msig, lsig, sgnr].some((part) => part !== undefined)) {
    throw new Error('expected a single key signature')
  }
  const { payment } = txn
  if (payment === undefined) {
    throw new Error('expected a self payment')
  }
  if (payment.receiver.toString() !== txn.sender.toString()) {
    throw new Error('expected a self payment')
  }
  if (payment.amount !== BigInt(0)) {
    throw new Error('expected a zero payment')
  }
  if (payment.closeRemainderTo !== undefined || txn.rekeyTo !== undefined) {
    throw new Error('close-out and rekey are not allowed')
  }
  return { txn, sig }
}

export { base64ToBytes, consumeNonce, createChallenge, decodeLoginPayment, loginNote }
export type { Challenge }

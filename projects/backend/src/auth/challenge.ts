import algosdk from 'algosdk'
import { pool } from '../db.ts'
import { ValidationError } from '../errors.ts'
import { loginGenesisHash } from './config.ts'

const CHALLENGE_TTL_MS = 300_000
const NONCE_BYTES = 16
// Two minimum fees; only accepted alongside expired rounds so the signed payment cannot be broadcast.
const MAX_LOGIN_FEE = 2_000n
const EXPIRED_FIRST_VALID = 1n
const EXPIRED_LAST_VALID = 2n

/** A sign-in challenge for one address: the client embeds the nonce in its SIWA request. */
interface Challenge {
  nonce: string
  expiresAt: string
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
    throw new ValidationError('invalid or expired challenge')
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
 * Reject parameters that would let a signed login payment be broadcast or replayed on another network.
 *
 * @param txn Decoded login payment.
 */
function assertUnbroadcastable(txn: algosdk.Transaction): void {
  if (txn.group !== undefined) {
    throw new ValidationError('grouped transactions are not allowed')
  }
  if (txn.lease !== undefined && txn.lease.length > 0) {
    throw new ValidationError('leased transactions are not allowed')
  }
  const genesisHash = loginGenesisHash()
  if (genesisHash !== undefined) {
    const actual = txn.genesisHash
    if (actual === undefined || !Buffer.from(actual).equals(genesisHash)) {
      throw new ValidationError('transaction is not bound to this deployment')
    }
  }
  const expired = txn.firstValid === EXPIRED_FIRST_VALID && txn.lastValid === EXPIRED_LAST_VALID
  if (txn.fee !== BigInt(0) && !(txn.fee <= MAX_LOGIN_FEE && expired)) {
    throw new ValidationError('login payment must be unbroadcastable')
  }
}

/**
 * Decode a signed login payment and check its shape: a single-key zero self-payment with no close-out, rekey, group, or lease, and parameters that cannot be broadcast.
 *
 * @param signedTxn Base64 signed transaction bytes.
 * @returns The decoded payment and its signature.
 */
function decodeLoginPayment(signedTxn: string): { txn: algosdk.Transaction; sig: Uint8Array } {
  let decoded: algosdk.SignedTransaction
  try {
    decoded = algosdk.decodeSignedTransaction(Buffer.from(signedTxn, 'base64'))
  } catch {
    throw new ValidationError('malformed signed transaction')
  }
  const { txn, sig, msig, lsig, sgnr } = decoded
  if (sig === undefined) {
    throw new ValidationError('expected a single key signature')
  }
  if ([msig, lsig, sgnr].some((part) => part !== undefined)) {
    throw new ValidationError('expected a single key signature')
  }
  const { payment } = txn
  if (payment === undefined) {
    throw new ValidationError('expected a self payment')
  }
  if (payment.receiver.toString() !== txn.sender.toString()) {
    throw new ValidationError('expected a self payment')
  }
  if (payment.amount !== BigInt(0)) {
    throw new ValidationError('expected a zero payment')
  }
  if (payment.closeRemainderTo !== undefined || txn.rekeyTo !== undefined) {
    throw new ValidationError('close-out and rekey are not allowed')
  }
  assertUnbroadcastable(txn)
  return { txn, sig }
}

export { consumeNonce, createChallenge, decodeLoginPayment, loginNote }
export type { Challenge }

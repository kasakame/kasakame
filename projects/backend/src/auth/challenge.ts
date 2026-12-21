import algosdk from 'algosdk'
import { randomBytes } from 'node:crypto'
import type { Pool } from 'pg'
import { withTransaction } from '../db.ts'
import { ValidationError } from '../errors.ts'

const CHALLENGE_TTL_MS = 300_000
const NONCE_BYTES = 16
const NONCE_PATTERN = /^[0-9a-f]{32}$/u
const MAX_LIVE_CHALLENGES = 5
const CLEANUP_INTERVAL_MS = 60_000
// Table-wide expired sweeps run at most once per interval instead of on every challenge.
let lastCleanupAt = 0
// Two minimum fees; only accepted alongside expired rounds so the signed payment cannot be broadcast.
const MAX_LOGIN_FEE = 2_000n
const EXPIRED_FIRST_VALID = 1n
const EXPIRED_LAST_VALID = 2n
const INSERT_AND_PRUNE_SQL = `
  WITH inserted AS (
    INSERT INTO auth_nonces (nonce, address, expires_at)
    VALUES ($1, $2, $3)
  )
  DELETE FROM auth_nonces
  WHERE address = $2
    AND (
      expires_at <= now()
      OR (
        used_at IS NULL
        AND nonce NOT IN (
          SELECT nonce FROM auth_nonces
          WHERE address = $2 AND used_at IS NULL AND expires_at > now()
          ORDER BY created_at DESC, expires_at DESC, nonce DESC
          LIMIT $4
        )
      )
    )
`

/**
 * Decode a strict canonical base64 string (no whitespace, valid alphabet, strict padding and trailing bits).
 *
 * @param value Base64-encoded input.
 * @param errorMessage Validation error message on failure.
 * @returns Decoded bytes.
 */
function decodeStrictBase64(value: string, errorMessage: string): Buffer {
  const bytes = Buffer.from(value, 'base64')
  if (bytes.toString('base64') !== value) {
    throw new ValidationError(errorMessage)
  }
  return bytes
}

/** A sign-in challenge for one address: the client embeds the nonce in its SIWA request. */
interface Challenge {
  nonce: string
  expiresAt: string
}

/**
 * Issue a single-use sign-in nonce, keeping up to five live challenges per address.
 *
 * @param address Algorand address to challenge.
 * @param pool Postgres pool.
 * @returns The nonce and expiry.
 */
async function createChallenge(address: string, pool: Pool): Promise<Challenge> {
  const nonce = randomBytes(NONCE_BYTES).toString('hex')
  const now = Date.now()
  const expiresAt = new Date(now + CHALLENGE_TTL_MS)
  const expiresAtIso = expiresAt.toISOString()
  if (now - lastCleanupAt >= CLEANUP_INTERVAL_MS) {
    lastCleanupAt = now
    await pool.query('DELETE FROM auth_nonces WHERE expires_at <= now()')
  }
  await withTransaction(pool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [address])
    // CTE DELETE reads the pre-insert snapshot, so keeping MAX_LIVE_CHALLENGES - 1 existing rows leaves MAX_LIVE_CHALLENGES total.
    await client.query(INSERT_AND_PRUNE_SQL, [nonce, address, expiresAtIso, MAX_LIVE_CHALLENGES - 1])
  })
  return { nonce, expiresAt: expiresAtIso }
}

/**
 * Claim a live nonce exactly once; a concurrent request finds no row and fails.
 *
 * @param nonce Challenge nonce.
 * @param address Claimed address.
 * @param pool Postgres pool.
 * @returns Nothing when this call consumed the nonce.
 */
async function consumeNonce(nonce: string, address: string, pool: Pool): Promise<void> {
  const claimed = await pool.query(
    'UPDATE auth_nonces SET used_at = now() WHERE nonce = $1 AND address = $2 AND used_at IS NULL AND expires_at > now() RETURNING nonce',
    [nonce, address],
  )
  if (claimed.rowCount !== 1) {
    throw new ValidationError('invalid or expired challenge')
  }
}

/**
 * Whether a value has the shape of an issued challenge nonce.
 *
 * @param value Candidate nonce.
 * @returns True for 32 lowercase hex characters.
 */
function isNonce(value: string): boolean {
  return NONCE_PATTERN.test(value)
}

/**
 * Extract the challenge nonce from a login payment note bound to this deployment domain.
 *
 * @param domain Deployment domain (matches `APP_DOMAIN`).
 * @param note Decoded transaction note.
 * @returns The nonce, or undefined when the note is not a login note for this deployment.
 */
function parseLoginNote(domain: string, note: string): string | undefined {
  const prefix = `kasakame login ${domain} `
  return note.startsWith(prefix) ? note.slice(prefix.length) : undefined
}

/**
 * Reject parameters that would let a signed login payment be broadcast or replayed on another network.
 *
 * @param txn Decoded login payment.
 * @param genesisHash Configured network genesis hash, when pinned.
 */
function assertUnbroadcastable(txn: algosdk.Transaction, genesisHash: Uint8Array | undefined): void {
  if (txn.group !== undefined) {
    throw new ValidationError('grouped transactions are not allowed')
  }
  if (txn.lease !== undefined && txn.lease.length > 0) {
    throw new ValidationError('leased transactions are not allowed')
  }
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
 * @param genesisHash Configured network genesis hash, when pinned.
 * @returns The decoded payment and its signature.
 */
function decodeLoginPayment(signedTxn: string, genesisHash: Uint8Array | undefined): { txn: algosdk.Transaction; sig: Uint8Array } {
  let decoded: algosdk.SignedTransaction
  const raw = decodeStrictBase64(signedTxn, 'malformed signed transaction')
  try {
    decoded = algosdk.decodeSignedTransaction(raw)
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
  assertUnbroadcastable(txn, genesisHash)
  return { txn, sig }
}

export { consumeNonce, createChallenge, decodeLoginPayment, decodeStrictBase64, isNonce, parseLoginNote }
export type { Challenge }

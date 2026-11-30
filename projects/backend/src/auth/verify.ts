import algosdk from 'algosdk'
import { createHash } from 'node:crypto'
import nacl from 'tweetnacl'
import { pool } from '../db.js'
import { base64ToBytes, consumeNonce, decodeLoginPayment, loginNote } from './challenge.js'
import { appDomain, appUri } from './config.js'
import { issueSessionToken } from './token.js'

/**
 * Narrow an unknown value to a string-keyed record.
 *
 * @param value Value to check.
 * @returns True for non-null objects.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/**
 * Concat two byte arrays (tweetnacl works on plain Uint8Arrays in every realm).
 *
 * @param first First bytes.
 * @param second Second bytes.
 * @returns Concatenated bytes.
 */
function concatBytes(first: Uint8Array, second: Uint8Array): Uint8Array {
  const out = new Uint8Array(first.length + second.length)
  out.set(first)
  out.set(second, first.length)
  return out
}

/**
 * SHA-256 digest (ARC-60 signing input hashing).
 *
 * @param bytes Input bytes.
 * @returns The 32-byte digest.
 */
function sha256(bytes: Uint8Array): Uint8Array {
  return createHash('sha256').update(bytes).digest()
}

/**
 * Verify an ARC-60 SIWA request: the wallet signs `sha256(data) || sha256(authenticatorData)` with the domain hash leading the authenticator data; nonces are single-use, rekeyed accounts unsupported.
 *
 * @param address Claimed Algorand address.
 * @param data The exact canonified SIWA JSON string that was signed.
 * @param authenticatorData Base64 ARC-60 authenticator data.
 * @param signature Base64 signature over the ARC-60 signing input.
 * @returns Session JWT (Bearer token, seven days).
 */
async function verifyChallenge(address: string, data: string, authenticatorData: string, signature: string): Promise<string> {
  let siwa: unknown
  try {
    siwa = JSON.parse(data) as unknown
  } catch {
    throw new Error('malformed SIWA request')
  }
  if (!isRecord(siwa)) {
    throw new Error('malformed SIWA request')
  }
  const { domain, uri, account_address, type, version, nonce } = siwa
  if (typeof nonce !== 'string' || nonce === '') {
    throw new Error('malformed SIWA request')
  }
  if (domain !== appDomain() || uri !== appUri() || account_address !== address || type !== 'ed25519' || version !== '1') {
    throw new Error('SIWA request is not bound to this deployment')
  }
  // ARC-60 binds the domain via the authenticator data's leading hash; trailing fields are allowed, so only the prefix is compared.
  const authenticatorBytes = base64ToBytes(authenticatorData)
  const domainHash = sha256(new TextEncoder().encode(appDomain()))
  if (
    authenticatorBytes.length < domainHash.length ||
    !Buffer.from(authenticatorBytes.subarray(0, domainHash.length)).equals(Buffer.from(domainHash))
  ) {
    throw new Error('signature is not bound to this deployment')
  }
  const valid = nacl.sign.detached.verify(
    concatBytes(sha256(new TextEncoder().encode(data)), sha256(base64ToBytes(authenticatorData))),
    base64ToBytes(signature),
    algosdk.decodeAddress(address).publicKey,
  )
  if (!valid) {
    throw new Error('invalid signature')
  }
  await consumeNonce(nonce, address)
  return issueSessionToken(address)
}

/**
 * Verify a wallet-signed zero self-payment login (fallback for wallets without message signing); it is never broadcast, so no fee is paid.
 *
 * @param address Claimed Algorand address.
 * @param signedTxn Base64 signed payment bytes (sender and receiver are the address, amount zero).
 * @returns Session JWT (Bearer token, seven days).
 */
async function verifyTransactionChallenge(address: string, signedTxn: string): Promise<string> {
  const { txn, sig } = decodeLoginPayment(signedTxn)
  if (txn.sender.toString() !== address) {
    throw new Error('transaction is not from the claimed address')
  }
  const note = Buffer.from(txn.note).toString('utf8')
  const domain = appDomain()
  const live = (
    await pool().query<{ nonce: string }>('SELECT nonce FROM auth_nonces WHERE address = $1 AND used_at IS NULL AND expires_at > now()', [
      address,
    ])
  ).rows.map((row) => row.nonce)
  const nonce = live.find((candidate) => note === loginNote(domain, candidate))
  if (nonce === undefined) {
    throw new Error('invalid or expired challenge')
  }
  const valid = nacl.sign.detached.verify(txn.bytesToSign(), sig, algosdk.decodeAddress(address).publicKey)
  if (!valid) {
    throw new Error('invalid signature')
  }
  await consumeNonce(nonce, address)
  return issueSessionToken(address)
}

export { verifyChallenge, verifyTransactionChallenge }

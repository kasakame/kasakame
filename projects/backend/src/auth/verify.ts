import algosdk from 'algosdk'
import { createHash } from 'node:crypto'
import type { Pool } from 'pg'
import { ValidationError } from '../errors.ts'
import { isRecord } from '../record.ts'
import type { BackendConfig } from '../startup.ts'
import { consumeNonce, decodeLoginPayment, isNonce, parseLoginNote } from './challenge.ts'
import { verifyEd25519 } from './ed25519.ts'
import { issueSessionToken } from './token.ts'

interface AuthRuntime {
  config: BackendConfig
  pool: Pool
}

/**
 * SHA-256 digest (ARC-60 signing input hashing).
 *
 * @param bytes Input bytes.
 * @returns The 32-byte digest.
 */
function sha256(bytes: Uint8Array): Buffer {
  return createHash('sha256').update(bytes).digest()
}

/**
 * Verify an ARC-60 SIWA request: the wallet signs `sha256(data) || sha256(authenticatorData)` with the domain hash leading the authenticator data; nonces are single-use, rekeyed accounts unsupported.
 *
 * @param address Claimed Algorand address.
 * @param data The exact canonified SIWA JSON string that was signed.
 * @param authenticatorData Base64 ARC-60 authenticator data.
 * @param signature Base64 signature over the ARC-60 signing input.
 * @param runtime Backend configuration and Postgres pool.
 * @returns Session JWT (Bearer token, seven days).
 */
async function verifyChallenge(
  address: string,
  data: string,
  authenticatorData: string,
  signature: string,
  runtime: AuthRuntime,
): Promise<string> {
  let siwa: unknown
  try {
    siwa = JSON.parse(data) as unknown
  } catch {
    throw new ValidationError('malformed SIWA request')
  }
  if (!isRecord(siwa)) {
    throw new ValidationError('malformed SIWA request')
  }
  const { domain, uri, account_address, type, version, nonce } = siwa
  if (typeof nonce !== 'string' || !isNonce(nonce)) {
    throw new ValidationError('malformed SIWA request')
  }
  if (
    domain !== runtime.config.appDomain ||
    uri !== runtime.config.appUri ||
    account_address !== address ||
    type !== 'ed25519' ||
    version !== '1'
  ) {
    throw new ValidationError('SIWA request is not bound to this deployment')
  }
  // ARC-60 binds the domain via the authenticator data's leading hash; trailing fields are allowed, so only the prefix is compared.
  const authenticatorBytes = Buffer.from(authenticatorData, 'base64')
  const domainHash = sha256(new TextEncoder().encode(runtime.config.appDomain))
  if (authenticatorBytes.length < domainHash.length || !authenticatorBytes.subarray(0, domainHash.length).equals(domainHash)) {
    throw new ValidationError('signature is not bound to this deployment')
  }
  const valid = verifyEd25519(
    Buffer.concat([sha256(new TextEncoder().encode(data)), sha256(authenticatorBytes)]),
    Buffer.from(signature, 'base64'),
    algosdk.decodeAddress(address).publicKey,
  )
  if (!valid) {
    throw new ValidationError('invalid signature')
  }
  await consumeNonce(nonce, address, runtime.pool)
  return issueSessionToken(address, runtime.config.sessionSecret)
}

/**
 * Verify a wallet-signed zero self-payment login (fallback for wallets without message signing); it is never broadcast, so no fee is paid.
 *
 * @param address Claimed Algorand address.
 * @param signedTxn Base64 signed payment bytes (sender and receiver are the address, amount zero).
 * @param runtime Backend configuration and Postgres pool.
 * @returns Session JWT (Bearer token, seven days).
 */
async function verifyTransactionChallenge(address: string, signedTxn: string, runtime: AuthRuntime): Promise<string> {
  const { txn, sig } = decodeLoginPayment(signedTxn, runtime.config.genesisHash)
  if (txn.sender.toString() !== address) {
    throw new ValidationError('transaction is not from the claimed address')
  }
  const note = Buffer.from(txn.note).toString('utf8')
  const nonce = parseLoginNote(runtime.config.appDomain, note)
  if (nonce === undefined || !isNonce(nonce)) {
    throw new ValidationError('invalid or expired challenge')
  }
  const valid = verifyEd25519(txn.bytesToSign(), sig, algosdk.decodeAddress(address).publicKey)
  if (!valid) {
    throw new ValidationError('invalid signature')
  }
  await consumeNonce(nonce, address, runtime.pool)
  return issueSessionToken(address, runtime.config.sessionSecret)
}

export { verifyChallenge, verifyTransactionChallenge }

import type { KeyObject } from 'node:crypto'
import { createPublicKey, verify } from 'node:crypto'

const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')

function publicKeyObject(rawKey: Uint8Array): KeyObject {
  return createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(rawKey)]), format: 'der', type: 'spki' })
}

/**
 * Verify an Ed25519 signature with Node's crypto.
 *
 * @param message Signed bytes.
 * @param signature 64-byte signature.
 * @param publicKey 32-byte raw public key.
 * @returns True when the signature is valid.
 */
export function verifyEd25519(message: Uint8Array, signature: Uint8Array, publicKey: Uint8Array): boolean {
  return verify(null, Buffer.from(message), publicKeyObject(publicKey), Buffer.from(signature))
}

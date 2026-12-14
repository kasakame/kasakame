import type { KeyObject } from 'node:crypto'
import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto'

const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')
const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex')
const ED25519_SEED_BYTES = 32

function publicKeyObject(rawKey: Uint8Array): KeyObject {
  return createPublicKey({ key: Buffer.concat([ED25519_SPKI_PREFIX, Buffer.from(rawKey)]), format: 'der', type: 'spki' })
}

function privateKeyObject(sk: Uint8Array): KeyObject {
  return createPrivateKey({
    key: Buffer.concat([ED25519_PKCS8_PREFIX, Buffer.from(sk.subarray(0, ED25519_SEED_BYTES))]),
    format: 'der',
    type: 'pkcs8',
  })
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

/**
 * Sign bytes with a raw Ed25519 secret key.
 *
 * @param message Signed bytes.
 * @param sk Algorand 64-byte secret key (seed followed by the public key).
 * @returns The 64-byte signature.
 */
export function signEd25519(message: Uint8Array, sk: Uint8Array): Uint8Array {
  return sign(null, Buffer.from(message), privateKeyObject(sk))
}

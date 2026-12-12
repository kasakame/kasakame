import { decodeAddress } from 'algosdk'

// App-id and base32 bit widths, plus the byte mask used by the decoder.
const APP_ID_BYTES = 8
const BASE32_BITS_PER_CHAR = 5
const BITS_PER_BYTE = 8
const BYTE_MASK = 255

/**
 * Convert an Algorand address to its 32-byte key as hex.
 *
 * @param addr An Algorand address.
 * @returns Its 32-byte public key as hex.
 */
export function addrHex(addr: string): string {
  return Buffer.from(decodeAddress(addr).publicKey).toString('hex')
}

/**
 * Concatenate hex strings into bytes.
 *
 * @param hexes Hex strings.
 * @returns The concatenated bytes.
 */
export function concatHex(hexes: string[]): Uint8Array {
  return new Uint8Array(Buffer.concat(hexes.map((hex) => Buffer.from(hex, 'hex'))))
}

/**
 * Encode an application id as 8 big-endian bytes.
 *
 * @param appId An application id.
 * @returns Its 8-byte big-endian encoding.
 */
export function appIdBytes(appId: bigint): Buffer {
  const buffer = Buffer.alloc(APP_ID_BYTES)
  buffer.writeBigUInt64BE(appId)
  return buffer
}

/**
 * Decode an unpadded RFC 4648 base32 string (confirmed TxIDs) to bytes.
 *
 * @param input Unpadded base32 input.
 * @returns The decoded bytes.
 */
export function base32ToBytes(input: string): Uint8Array {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = 0
  let value = 0
  const out: number[] = []
  for (const char of input) {
    const index = alphabet.indexOf(char)
    if (index === -1) throw new Error(`Invalid base32 character: ${char}`)
    value = (value << BASE32_BITS_PER_CHAR) | index
    bits += BASE32_BITS_PER_CHAR
    if (bits >= BITS_PER_BYTE) {
      out.push((value >>> (bits - BITS_PER_BYTE)) & BYTE_MASK)
      bits -= BITS_PER_BYTE
      value &= (1 << bits) - 1
    }
  }
  return new Uint8Array(out)
}

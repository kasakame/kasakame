// Word and byte widths for big-endian uint64 encoding.
const UINT64_BYTES = 8
const UINT64_BYTES_BIG = 8n
const BYTE_MASK = 0xffn

/**
 * Encode an unsigned 64-bit integer big-endian.
 *
 * @param value The value (must fit in 64 bits).
 * @returns 8 bytes big-endian.
 */
export function u64be(value: bigint): Uint8Array {
  const out = new Uint8Array(UINT64_BYTES)
  let v = value
  for (let i = 7; i >= 0; i--) {
    out[i] = Number(v & BYTE_MASK)
    v >>= UINT64_BYTES_BIG
  }
  return out
}

/**
 * Decode 8 bytes big-endian.
 *
 * @param value Exactly 8 bytes.
 * @returns The decoded bigint.
 */
export function u64beDecode(value: Uint8Array): bigint {
  if (value.length !== UINT64_BYTES) throw new Error(`bad uint64 length: ${value.length.toString()}`)
  let v = 0n
  for (const byte of value) v = (v << UINT64_BYTES_BIG) | BigInt(byte)
  return v
}

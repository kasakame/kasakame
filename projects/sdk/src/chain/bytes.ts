// Byte width for big-endian uint64 encoding.
const UINT64_BYTES = 8

/**
 * Encode an unsigned 64-bit integer big-endian.
 *
 * @param value The value (must fit in 64 bits).
 * @returns 8 bytes big-endian.
 */
export function u64be(value: bigint): Uint8Array {
  const out = new Uint8Array(UINT64_BYTES)
  new DataView(out.buffer).setBigUint64(0, value)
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
  return new DataView(value.buffer, value.byteOffset, value.byteLength).getBigUint64(0)
}

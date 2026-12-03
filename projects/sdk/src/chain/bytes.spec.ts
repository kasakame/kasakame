import { describe, expect, it } from 'vitest'
import { u64be, u64beDecode } from './bytes.js'

function hex(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('hex')
}

describe('uint64 bytes', () => {
  it('rejects a wrong length', () => {
    expect(() => u64beDecode(new Uint8Array(7))).toThrow('bad uint64 length')
  })

  it('encodes and decodes big-endian', () => {
    expect(hex(u64be(0x0203040506070809n))).toStrictEqual('0203040506070809')
    expect(u64beDecode(u64be(123456789n))).toStrictEqual(123456789n)
  })
})

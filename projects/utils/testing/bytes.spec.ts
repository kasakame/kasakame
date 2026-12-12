import { encodeAddress } from 'algosdk'
import { describe, expect, it } from 'vitest'
import { addrHex, appIdBytes, base32ToBytes, concatHex } from './bytes.js'

describe('addrHex', () => {
  it('returns the 32-byte public key as hex', () => {
    expect(addrHex(encodeAddress(new Uint8Array(32)))).toBe('00'.repeat(32))
  })
})

describe('concatHex', () => {
  it('concatenates hex strings', () => {
    expect(Buffer.from(concatHex(['0102', '03'])).toString('hex')).toBe('010203')
  })

  it('returns empty bytes for no inputs', () => {
    expect(concatHex([])).toHaveLength(0)
  })
})

describe('appIdBytes', () => {
  it('encodes an app id big-endian', () => {
    expect(appIdBytes(0x0102030405060708n).toString('hex')).toBe('0102030405060708')
  })
})

describe('base32ToBytes', () => {
  it('decodes unpadded RFC 4648 base32', () => {
    expect(Buffer.from(base32ToBytes('MZXW6')).toString()).toBe('foo')
  })

  it('returns empty bytes for empty input', () => {
    expect(base32ToBytes('')).toHaveLength(0)
  })

  it('rejects characters outside the base32 alphabet', () => {
    expect(() => base32ToBytes('MZXW1')).toThrow('Invalid base32 character: 1')
    expect(() => base32ToBytes('mzxw6')).toThrow('Invalid base32 character: m')
  })
})

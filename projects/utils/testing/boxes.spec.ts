import { describe, expect, it } from 'vitest'
import { decodeCampaignBox, registrationBoxRef, vaultBoxRef } from './boxes.js'

const appId = 0x0102030405060708n

function packedBox(): Uint8Array {
  const bytes = Buffer.alloc(65)
  bytes.writeBigUInt64BE(11n, 0)
  bytes.writeBigUInt64BE(22n, 8)
  bytes.fill(0xab, 16, 48)
  bytes.writeBigUInt64BE(33n, 48)
  bytes.writeUInt8(1, 56)
  bytes.writeBigUInt64BE(44n, 57)
  return bytes
}

describe('box references', () => {
  it('builds the vault campaign-box name', () => {
    const ref = vaultBoxRef(9n, appId)
    expect(ref.appId).toBe(9n)
    expect(Buffer.from(ref.name).toString('hex')).toBe('630102030405060708')
  })

  it('builds the Registry registration-box name', () => {
    const ref = registrationBoxRef(9n, appId)
    expect(ref.appId).toBe(9n)
    expect(Buffer.from(ref.name).toString('hex')).toBe('720102030405060708')
  })
})

describe('decodeCampaignBox', () => {
  it('decodes the 65-byte layout', () => {
    expect(decodeCampaignBox(packedBox())).toStrictEqual({
      paidIn: 11n,
      paidOut: 22n,
      root: 'ab'.repeat(32),
      n: 33n,
      status: 1,
      settledAt: 44n,
    })
  })

  it('rejects a box with the wrong length', () => {
    expect(() => decodeCampaignBox(new Uint8Array(64))).toThrow('campaign box has 64 bytes, expected 65')
  })
})

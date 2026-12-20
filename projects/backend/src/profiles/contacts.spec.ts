import assert from 'node:assert/strict'
import { describe, expect, it } from 'vitest'
import { decryptEmail, EMAIL_KEY_VERSION, encryptEmail } from './contacts.ts'

const KEY = new Uint8Array(32).fill(7)
const OTHER_KEY = new Uint8Array(32).fill(8)
const ADDRESS = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAY5HFKQ'

describe('notification email encryption', () => {
  it('encrypts with AES-256-GCM, a fresh 12-byte IV, and address AAD', () => {
    const first = encryptEmail('kyogre@example.com', ADDRESS, KEY)
    const second = encryptEmail('kyogre@example.com', ADDRESS, KEY)

    expect(first.iv).toHaveLength(12)
    expect(second.iv).toHaveLength(12)
    expect(first.iv.equals(second.iv)).toBe(false)
    expect(first.ciphertext.equals(second.ciphertext)).toBe(false)
    expect(first.authTag).toHaveLength(16)
    expect(first.keyVersion).toBe(EMAIL_KEY_VERSION)
    expect(first.ciphertext.toString('utf8')).not.toContain('kyogre@example.com')
    expect(decryptEmail(first, ADDRESS, KEY)).toBe('kyogre@example.com')
  })

  it('rejects wrong address, wrong key, tampered ciphertext, and unknown key versions', () => {
    const encrypted = encryptEmail('kyogre@example.com', ADDRESS, KEY)

    expect(() => decryptEmail(encrypted, 'OTHER-ADDRESS', KEY)).toThrow()
    expect(() => decryptEmail(encrypted, ADDRESS, OTHER_KEY)).toThrow()

    const tampered = Buffer.from(encrypted.ciphertext)
    const [firstByte] = tampered
    assert(firstByte !== undefined)
    tampered[0] = firstByte ^ 1
    expect(() => decryptEmail({ ...encrypted, ciphertext: tampered }, ADDRESS, KEY)).toThrow()

    expect(() => decryptEmail({ ...encrypted, keyVersion: EMAIL_KEY_VERSION + 1 }, ADDRESS, KEY)).toThrow(
      /unsupported notification email key version 2/u,
    )
  })
})

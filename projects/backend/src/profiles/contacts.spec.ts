import assert from 'node:assert/strict'
import { describe, expect, it } from 'vitest'
import { createEmailCipher, EMAIL_AUTH_TAG_BYTES, EMAIL_IV_BYTES, EMAIL_KEY_VERSION } from './contacts.ts'

const KEY = new Uint8Array(32).fill(7)
const OTHER_KEY = new Uint8Array(32).fill(8)
const ADDRESS = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAY5HFKQ'

describe('notification email encryption', () => {
  it('encrypts with AES-256-GCM, a fresh 12-byte IV, and address AAD', () => {
    const cipher = createEmailCipher(KEY)
    const first = cipher.encrypt('kyogre@example.com', ADDRESS)
    const second = cipher.encrypt('kyogre@example.com', ADDRESS)

    expect(first.iv).toHaveLength(EMAIL_IV_BYTES)
    expect(second.iv).toHaveLength(EMAIL_IV_BYTES)
    expect(first.iv.equals(second.iv)).toBe(false)
    expect(first.ciphertext.equals(second.ciphertext)).toBe(false)
    expect(first.authTag).toHaveLength(EMAIL_AUTH_TAG_BYTES)
    expect(first.keyVersion).toBe(EMAIL_KEY_VERSION)
    expect(first.ciphertext.toString('utf8')).not.toContain('kyogre@example.com')
    expect(cipher.decrypt(first, ADDRESS)).toBe('kyogre@example.com')
  })

  it('rejects wrong address, wrong key, tampered ciphertext, and unknown key versions', () => {
    const cipher = createEmailCipher(KEY)
    const encrypted = cipher.encrypt('kyogre@example.com', ADDRESS)

    expect(() => cipher.decrypt(encrypted, 'OTHER-ADDRESS')).toThrow()
    expect(() => createEmailCipher(OTHER_KEY).decrypt(encrypted, ADDRESS)).toThrow()

    const tampered = Buffer.from(encrypted.ciphertext)
    const [firstByte] = tampered
    assert(firstByte !== undefined)
    tampered[0] = firstByte ^ 1
    expect(() => cipher.decrypt({ ...encrypted, ciphertext: tampered }, ADDRESS)).toThrow()

    expect(() => cipher.decrypt({ ...encrypted, keyVersion: EMAIL_KEY_VERSION + 1 }, ADDRESS)).toThrow(
      /unsupported notification email key version 2/u,
    )
  })
})

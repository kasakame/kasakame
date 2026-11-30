import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { selectorOf } from './selector.js'

describe('selectorOf', () => {
  it('returns the first four SHA-512/256 bytes as hex', () => {
    expect(selectorOf('pledge(pay,byte[])void')).toBe('a4030bd2')
  })

  it('hashes an empty signature', () => {
    const expected = createHash('sha512-256').update('').digest('hex').slice(0, 8)
    expect(selectorOf('')).toBe(expected)
  })
})

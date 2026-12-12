import { describe, expect, it } from 'vitest'
import { parsePositiveInteger } from './inputs.js'

describe('parsePositiveInteger', () => {
  it('parses a positive integer', () => {
    expect(parsePositiveInteger('52')).toBe(52)
  })

  it('rejects zero, negatives, decimals, and non-numbers', () => {
    expect(parsePositiveInteger('0')).toBeNull()
    expect(parsePositiveInteger('-3')).toBeNull()
    expect(parsePositiveInteger('1.5')).toBeNull()
    expect(parsePositiveInteger('abc')).toBeNull()
  })
})

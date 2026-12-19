import { describe, expect, it } from 'vitest'
import { integerEnv, requiredEnv } from './env.ts'

describe('requiredEnv', () => {
  it('rejects missing and blank values', () => {
    expect(() => requiredEnv('KASAKAME_ABSENT_TEST_ENV', {})).toThrow(/not set/u)
    expect(() => requiredEnv('KASAKAME_BLANK_TEST_ENV', { KASAKAME_BLANK_TEST_ENV: '   ' })).toThrow(/not set/u)
  })

  it('rejects placeholders after trimming', () => {
    expect(() => requiredEnv('KASAKAME_PLACEHOLDER_TEST_ENV', { KASAKAME_PLACEHOLDER_TEST_ENV: ' Change-Me ' })).toThrow(/placeholder/u)
  })

  it('returns the trimmed value', () => {
    expect(requiredEnv('KASAKAME_VALUE_TEST_ENV', { KASAKAME_VALUE_TEST_ENV: '  value  ' })).toBe('value')
  })
})

describe('integerEnv', () => {
  it('returns the fallback when unset', () => {
    expect(integerEnv('KASAKAME_PORT_TEST_ENV', 3001, 1, 65_535, {})).toBe(3001)
  })

  it('accepts bounded integers', () => {
    expect(integerEnv('KASAKAME_PORT_TEST_ENV', 3001, 1, 65_535, { KASAKAME_PORT_TEST_ENV: ' 8080 ' })).toBe(8080)
  })

  it('rejects non-integers and out-of-range values', () => {
    for (const value of ['', 'abc', '12.5', '-1', '0', '65536']) {
      expect(() => integerEnv('KASAKAME_PORT_TEST_ENV', 3001, 1, 65_535, { KASAKAME_PORT_TEST_ENV: value })).toThrow(
        /KASAKAME_PORT_TEST_ENV must be an integer between 1 and 65535/u,
      )
    }
  })
})

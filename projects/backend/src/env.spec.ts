import { afterEach, describe, expect, it, vi } from 'vitest'
import { requiredEnv } from './env.ts'

describe('requiredEnv', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('rejects missing and blank values', () => {
    expect(() => requiredEnv('KASAKAME_ABSENT_TEST_ENV')).toThrow(/not set/u)
    vi.stubEnv('KASAKAME_BLANK_TEST_ENV', '   ')
    expect(() => requiredEnv('KASAKAME_BLANK_TEST_ENV')).toThrow(/not set/u)
  })

  it('rejects placeholders after trimming', () => {
    vi.stubEnv('KASAKAME_PLACEHOLDER_TEST_ENV', ' Change-Me ')
    expect(() => requiredEnv('KASAKAME_PLACEHOLDER_TEST_ENV')).toThrow(/placeholder/u)
  })

  it('returns the trimmed value', () => {
    vi.stubEnv('KASAKAME_VALUE_TEST_ENV', '  value  ')
    expect(requiredEnv('KASAKAME_VALUE_TEST_ENV')).toBe('value')
  })
})

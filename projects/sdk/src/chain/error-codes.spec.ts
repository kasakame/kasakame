import { describe, expect, it } from 'vitest'
import { SdkError } from '../runtime/sdk-error.js'
import {
  absenceError,
  CONTRACT_ERROR_CODES,
  CONTRACT_ERRORS,
  contractErrorCodeFor,
  failureTypeFor,
  isMissingBoxFailure,
  READ_ABSENCE_CODES,
  READ_ABSENCES,
} from './error-codes.js'
import { levelForFailure } from './errors.js'

describe('contract error registry', () => {
  it('keeps the generated codes unique and sorted', () => {
    expect(new Set(CONTRACT_ERROR_CODES).size).toBe(CONTRACT_ERROR_CODES.length)
    expect([...CONTRACT_ERROR_CODES].sort()).toStrictEqual(CONTRACT_ERROR_CODES)
    const allCodes = [...CONTRACT_ERROR_CODES, ...READ_ABSENCE_CODES]
    expect(new Set(allCodes).size).toBe(allCodes.length)
  })

  it('resolves every assert message to its paired code', () => {
    for (const [message, code] of CONTRACT_ERRORS) {
      expect(contractErrorCodeFor(`logic eval error: ${message}. Details: pc=1`)).toBe(code)
    }
  })

  it('gives every code a failure type and a log level', () => {
    for (const code of CONTRACT_ERROR_CODES) {
      expect(['warn', 'error']).toContain(levelForFailure(failureTypeFor(code)))
    }
  })

  it('keeps the explicit type overrides', () => {
    expect(failureTypeFor('stale-or-forged-frontier')).toBe('stale-proof')
    expect(failureTypeFor('proof-does-not-match-root')).toBe('stale-proof')
    expect(failureTypeFor('campaign-is-not-open')).toBe('routing')
    expect(failureTypeFor('campaign-is-not-refundable')).toBe('chain-state')
  })

  it('resolves messages, slugged simulate text, and unknown text', () => {
    expect(contractErrorCodeFor('campaign is not open')).toBe('campaign-is-not-open')
    expect(contractErrorCodeFor('logic eval error: campaign is not open. Details: pc=1')).toBe('campaign-is-not-open')
    expect(contractErrorCodeFor('goal was reached, no refunds')).toBe('goal-was-reached-no-refunds')
    expect(contractErrorCodeFor('boom')).toBeUndefined()
  })
})

describe('read absence registry', () => {
  it('gives every absence code a skip reason and a developer message', () => {
    expect(new Set(READ_ABSENCE_CODES).size).toBe(READ_ABSENCE_CODES.length)
    for (const code of READ_ABSENCE_CODES) {
      expect(READ_ABSENCES[code].skip.length).toBeGreaterThan(0)
      const error = absenceError('fetchVaultBox', code, 7n)
      expect(error.code).toBe(code)
      expect(['warn', 'error']).toContain(levelForFailure(error.type))
      expect(READ_ABSENCES[code].message(7n)).toContain('7')
    }
  })

  it('builds a typed not-found failure', () => {
    expect(absenceError('fetchVaultBox', 'vault-box-missing', 7n)).toMatchObject({
      type: 'not-found',
      code: 'vault-box-missing',
      operation: 'fetchVaultBox',
      appId: 7n,
    })
  })

  it('detects the missing-box client message through one adapter', () => {
    expect(isMissingBoxFailure(new SdkError('chain-state', 'box not found'))).toBe(true)
    expect(isMissingBoxFailure(new SdkError('chain-state', 'box is malformed'))).toBe(false)
  })
})

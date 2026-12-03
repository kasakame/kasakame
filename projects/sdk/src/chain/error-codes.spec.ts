import { describe, expect, it } from 'vitest'
import { SdkError } from '../runtime/sdk-error.js'
import {
  absenceError,
  CONTRACT_ERROR_BY_MESSAGE,
  CONTRACT_ERROR_CODES,
  CONTRACT_ERROR_MESSAGES,
  contractErrorCodeFor,
  ERROR_TYPE_BY_CODE,
  failureTypeFor,
  isMissingBoxFailure,
  READ_ABSENCE_CODES,
  READ_ABSENCES,
} from './error-codes.js'
import { levelForFailure } from './errors.js'

describe('contract error registry', () => {
  it('keeps the generated codes and messages unique and sorted', () => {
    expect(new Set(CONTRACT_ERROR_CODES).size).toBe(CONTRACT_ERROR_CODES.length)
    expect([...CONTRACT_ERROR_CODES].sort()).toStrictEqual(CONTRACT_ERROR_CODES)
    expect(new Set(CONTRACT_ERROR_MESSAGES).size).toBe(CONTRACT_ERROR_MESSAGES.length)
    const allCodes = [...CONTRACT_ERROR_CODES, ...READ_ABSENCE_CODES]
    expect(new Set(allCodes).size).toBe(allCodes.length)
  })

  it('maps every contract message to a generated code', () => {
    for (const message of CONTRACT_ERROR_MESSAGES) {
      expect(CONTRACT_ERROR_BY_MESSAGE[message]).toBeDefined()
    }
    for (const code of Object.values(CONTRACT_ERROR_BY_MESSAGE)) {
      expect(CONTRACT_ERROR_CODES).toContain(code)
    }
  })

  it('gives every code a failure type and a log level', () => {
    for (const code of CONTRACT_ERROR_CODES) {
      expect(['warn', 'error']).toContain(levelForFailure(failureTypeFor(code)))
    }
    for (const code of Object.keys(ERROR_TYPE_BY_CODE)) {
      expect(CONTRACT_ERROR_CODES).toContain(code)
    }
  })

  it('keeps the explicit type overrides', () => {
    expect(failureTypeFor('stale-proof')).toBe('stale-proof')
    expect(failureTypeFor('campaign-not-open')).toBe('routing')
    expect(failureTypeFor('campaign-not-refundable')).toBe('chain-state')
  })

  it('resolves exact messages, messages inside simulate text, and unknown text', () => {
    expect(contractErrorCodeFor('campaign is not open')).toBe('campaign-not-open')
    expect(contractErrorCodeFor('logic eval error: campaign is not open. Details: pc=1')).toBe('campaign-not-open')
    expect(contractErrorCodeFor('campaign reached its maximum size; it can no longer accept pledges')).toBe('campaign-max-size')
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

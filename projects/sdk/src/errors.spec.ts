import { describe, expect, it } from 'vitest'
import { levelForFailure } from './chain/failure-log.js'
import type { LookupErrorCode, SdkErrorCode } from './codes.js'
import {
  CONTRACT_CODES,
  isCreatorOnlyErrorCode,
  LOOKUP_CODES,
  NETWORK_CODES,
  REGISTRY_CODES,
  SESSION_CODES,
  STATE_CODES,
  VALIDATION_CODES,
  WALLET_CODES,
} from './codes.js'
import type { SdkErrorType } from './errors.js'
import {
  contractErrorCodeFor,
  isMissingBoxFailure,
  isReroutable,
  isStaleProof,
  LOOKUP_ERRORS,
  lookupError,
  SdkError,
  typeForCode,
} from './errors.js'
import type { ContractErrorCode } from './generated/contract-errors.js'
import { CONTRACT_ERROR_CODES_BY_METHOD, CONTRACT_ERRORS } from './generated/contract-errors.js'
import { OPERATIONS } from './operations.js'

const CONTRACT_CODE_LIST: readonly ContractErrorCode[] = Object.values(CONTRACT_CODES)
const ALL_CODES: readonly SdkErrorCode[] = [
  ...CONTRACT_CODE_LIST,
  ...Object.values(VALIDATION_CODES),
  ...Object.values(LOOKUP_CODES),
  ...Object.values(STATE_CODES),
  ...Object.values(REGISTRY_CODES),
  ...Object.values(WALLET_CODES),
  ...Object.values(SESSION_CODES),
  ...Object.values(NETWORK_CODES),
].sort()

const CODE_FAMILIES: readonly (readonly [SdkErrorType, readonly SdkErrorCode[]])[] = [
  ['contract', CONTRACT_CODE_LIST],
  ['lookup', Object.values(LOOKUP_CODES)],
  ['validation', Object.values(VALIDATION_CODES)],
  ['wallet', Object.values(WALLET_CODES)],
  ['session', Object.values(SESSION_CODES)],
  ['network', Object.values(NETWORK_CODES)],
  ['registry', Object.values(REGISTRY_CODES)],
  ['state', Object.values(STATE_CODES)],
]

type Same<Left, Right> = [Left] extends [Right] ? ([Right] extends [Left] ? true : false) : false
type FamilyCodes =
  | (typeof VALIDATION_CODES)[keyof typeof VALIDATION_CODES]
  | (typeof WALLET_CODES)[keyof typeof WALLET_CODES]
  | (typeof SESSION_CODES)[keyof typeof SESSION_CODES]
  | (typeof NETWORK_CODES)[keyof typeof NETWORK_CODES]
  | (typeof REGISTRY_CODES)[keyof typeof REGISTRY_CODES]
  | (typeof STATE_CODES)[keyof typeof STATE_CODES]
const FAMILY_CODES_MATCH: Same<SdkErrorCode, ContractErrorCode | LookupErrorCode | FamilyCodes> = true

describe('error code registry', () => {
  it('keeps the generated codes unique and sorted', () => {
    expect(new Set(CONTRACT_CODE_LIST).size).toBe(CONTRACT_CODE_LIST.length)
    expect([...CONTRACT_CODE_LIST].sort()).toStrictEqual(CONTRACT_CODE_LIST)
    const allCodes = CODE_FAMILIES.flatMap(([, codes]) => codes)
    expect(new Set(allCodes).size).toBe(allCodes.length)
    expect([...allCodes].sort((left, right) => left.localeCompare(right))).toStrictEqual(ALL_CODES)
  })

  it('resolves every assert message to its paired code', () => {
    for (const [message, code] of CONTRACT_ERRORS) {
      expect(contractErrorCodeFor(`logic eval error: ${message}. Details: pc=1`)).toBe(code)
    }
  })

  it('gives every public code a type and a log level', () => {
    expect(new Set(ALL_CODES).size).toBe(ALL_CODES.length)
    expect([...ALL_CODES].sort()).toStrictEqual(ALL_CODES)
    for (const code of ALL_CODES) {
      expect(typeForCode(code)).toBeDefined()
      expect(['warn', 'error']).toContain(levelForFailure(typeForCode(code)))
    }
  })

  it('maps each code family to its type', () => {
    for (const [type, codes] of CODE_FAMILIES) {
      for (const code of codes) expect(typeForCode(code)).toBe(type)
    }
    // @ts-expect-error -- an unknown future code falls back to unknown.
    expect(typeForCode('future-code')).toBe('unknown')
  })

  it('keeps the public code union in sync with the family lists', () => {
    expect(FAMILY_CODES_MATCH).toBe(true)
  })

  it('derives the type from the code and exposes the behavior predicates', () => {
    const stale = SdkError.fromCode('proof-does-not-match-root', 'stale')
    expect(stale.type).toBe('contract')
    expect(isStaleProof(stale)).toBe(true)
    expect(isReroutable(stale)).toBe(false)
    const lookup = SdkError.fromCode('campaign-not-found', 'missing')
    expect(lookup.type).toBe('lookup')
    expect(isReroutable(lookup)).toBe(true)
    expect(isReroutable(SdkError.fromCode('campaign-is-not-open', 'closed'))).toBe(true)
    expect(SdkError.fromType('unknown', 'boom').type).toBe('unknown')
    expect(new SdkError('validation', 'boom', { code: 'campaign-is-not-open' }).type).toBe('contract')
  })

  it('resolves messages, slugged simulate text, and unknown text', () => {
    expect(contractErrorCodeFor('campaign is not open')).toBe('campaign-is-not-open')
    expect(contractErrorCodeFor('logic eval error: campaign is not open. Details: pc=1')).toBe('campaign-is-not-open')
    expect(contractErrorCodeFor('goal was reached, no refunds')).toBe('goal-was-reached-no-refunds')
    expect(contractErrorCodeFor('boom')).toBeUndefined()
  })
})

describe('CONTRACT_ERROR_CODES_BY_METHOD', () => {
  const BY_METHOD = CONTRACT_ERROR_CODES_BY_METHOD as Readonly<Record<string, Readonly<Record<string, readonly ContractErrorCode[]>>>>
  const CONTRACT_METHODS = {
    Campaign: ['create', 'pledge', 'cancelPledge', 'refund', 'claim', 'abort', 'delete'],
    ClaimsVault: [
      'create',
      'credit',
      'payBack',
      'payClaim',
      'settle',
      'settleOpen',
      'refund',
      'notifyDelete',
      'releaseClaimed',
      'finalize',
    ],
    Registry: ['create', 'bindVault', 'register', 'unregister', 'isRegistered'],
  }

  it('covers every contract and ABI method', () => {
    expect(Object.keys(CONTRACT_ERROR_CODES_BY_METHOD.Campaign)).toStrictEqual(CONTRACT_METHODS.Campaign)
    expect(Object.keys(CONTRACT_ERROR_CODES_BY_METHOD.ClaimsVault)).toStrictEqual(CONTRACT_METHODS.ClaimsVault)
    expect(Object.keys(CONTRACT_ERROR_CODES_BY_METHOD.Registry)).toStrictEqual(CONTRACT_METHODS.Registry)
  })

  it('attributes every generated code to at least one method', () => {
    const attributed = Object.values(BY_METHOD).flatMap((methods) => Object.values(methods).flat())
    expect([...new Set(attributed)].sort()).toStrictEqual(CONTRACT_CODE_LIST)
  })

  it('keeps every method list unique and sorted', () => {
    for (const methods of Object.values(BY_METHOD)) {
      for (const codes of Object.values(methods)) {
        expect(new Set(codes).size).toBe(codes.length)
        expect([...codes].sort()).toStrictEqual(codes)
      }
    }
  })

  it('attributes a shared helper assert to every calling method', () => {
    expect(CONTRACT_ERROR_CODES_BY_METHOD.Campaign.cancelPledge).toContain('proof-does-not-match-root')
    expect(CONTRACT_ERROR_CODES_BY_METHOD.Campaign.refund).toContain('proof-does-not-match-root')
  })

  it('attributes inner-call asserts to the called method', () => {
    expect(CONTRACT_ERROR_CODES_BY_METHOD.ClaimsVault.credit).toContain('matching-payment-not-found-in-group')
    expect(CONTRACT_ERROR_CODES_BY_METHOD.Campaign.pledge).not.toContain('matching-payment-not-found-in-group')
  })
})

describe('lookup error registry', () => {
  it('gives every lookup code a skip reason and a developer message', () => {
    const lookupCodes = Object.values(LOOKUP_CODES)
    expect(new Set(lookupCodes).size).toBe(lookupCodes.length)
    for (const code of lookupCodes) {
      expect(LOOKUP_ERRORS[code].skip.length).toBeGreaterThan(0)
      const error = lookupError(OPERATIONS.fetchVaultBox, code, 7n)
      expect(error.code).toBe(code)
      expect(['warn', 'error']).toContain(levelForFailure(error.type))
      expect(LOOKUP_ERRORS[code].message(7n)).toContain('7')
    }
  })

  it('builds a typed lookup failure', () => {
    expect(lookupError(OPERATIONS.fetchVaultBox, 'vault-box-missing', 7n)).toMatchObject({
      type: 'lookup',
      code: 'vault-box-missing',
      operation: 'fetchVaultBox',
      appId: 7n,
    })
  })

  it('detects the missing-box client message through one adapter', () => {
    expect(isMissingBoxFailure(new SdkError('lookup', 'box not found'))).toBe(true)
    expect(isMissingBoxFailure(new SdkError('lookup', 'box is malformed'))).toBe(false)
  })
})

describe('SdkError', () => {
  it('carries the type, code, context, cause, and details', () => {
    const cause = new Error('boom')
    const error = new SdkError('contract', 'boom', {
      code: 'campaign-is-not-open',
      operation: 'claim',
      appId: 42n,
      txId: 'TX',
      pc: 12,
      trace: ['op 1', 'op 2 <--- Error'],
      cause,
      details: { raw: true },
    })

    expect(error).toMatchObject({
      name: 'SdkError',
      message: 'boom',
      type: 'contract',
      code: 'campaign-is-not-open',
      operation: 'claim',
      appId: 42n,
      txId: 'TX',
      pc: 12,
      trace: ['op 1', 'op 2 <--- Error'],
    })
    expect(error.cause).toBe(cause)
    expect(error.details).toStrictEqual({ raw: true })
  })

  it('leaves absent options undefined', () => {
    const error = new SdkError('unknown', 'boom')

    expect(error.code).toBeUndefined()
    expect(error.operation).toBeUndefined()
    expect(error.appId).toBeUndefined()
    expect(error.txId).toBeUndefined()
    expect(error.pc).toBeUndefined()
    expect(error.trace).toBeUndefined()
    expect(error.cause).toBeUndefined()
    expect(error.details).toBeUndefined()
  })
})

describe('contract code map', () => {
  it('lists one stable code per generated assert', () => {
    expect(CONTRACT_CODE_LIST).toContain('campaign-is-not-open')
    expect(CONTRACT_CODE_LIST).toContain('campaign-reached-maximum-size')
    expect(CONTRACT_CODE_LIST).toContain('stale-or-forged-frontier')
    expect(CONTRACT_CODE_LIST).toContain('proof-does-not-match-root')
    expect(CONTRACT_CODE_LIST).not.toContain('campaign-not-open')
    expect(CONTRACT_CODE_LIST).not.toContain('contract')
    expect([...CONTRACT_CODE_LIST].sort()).toStrictEqual(CONTRACT_CODE_LIST)
    expect(new Set(CONTRACT_CODE_LIST).size).toBe(CONTRACT_CODE_LIST.length)
  })
})

describe('creator-only codes', () => {
  it('covers every creator-only contract assert and nothing else', () => {
    const creatorOnly = [
      CONTRACT_CODES.onlyTheCampaignCreatorCanRegister,
      CONTRACT_CODES.onlyTheCampaignCreatorCanUnregister,
      CONTRACT_CODES.onlyTheCreatorCanAbort,
      CONTRACT_CODES.onlyTheCreatorCanClaim,
      CONTRACT_CODES.onlyTheCreatorCanDelete,
    ]
    const byConvention = CONTRACT_CODE_LIST.filter(
      (code) => code.startsWith('only-the-creator') || code.startsWith('only-the-campaign-creator'),
    )
    expect(byConvention).toStrictEqual(creatorOnly)
    for (const code of creatorOnly) expect(isCreatorOnlyErrorCode(code)).toBe(true)
    expect(isCreatorOnlyErrorCode(CONTRACT_CODES.campaignIsNotOpen)).toBe(false)
    expect(isCreatorOnlyErrorCode(undefined)).toBe(false)
  })
})

import type { ReadAbsenceCode } from '../error-code.js'
import type { SdkErrorType, SdkReadOperation } from '../runtime/sdk-error.js'
import { SdkError } from '../runtime/sdk-error.js'
import type { ContractErrorCode } from './contract-errors.js'
import { CONTRACT_ERRORS } from './contract-errors.js'

export { READ_ABSENCE_CODES } from '../error-code.js'
export type { ReadAbsenceCode, SdkErrorCode } from '../error-code.js'
export { CONTRACT_ERROR_CODES, CONTRACT_ERRORS } from './contract-errors.js'
export type { ContractErrorCode } from './contract-errors.js'

/** Why a read returned without data. */
export type ReadSkipReason = 'not-found' | 'not-indexed' | 'missing-box' | 'not-a-campaign'

interface ReadAbsence {
  skip: ReadSkipReason
  message: (appId: bigint) => string
}

/** Public absence code to its internal skip reason and developer message. */
export const READ_ABSENCES: Readonly<Record<ReadAbsenceCode, ReadAbsence>> = {
  'campaign-not-found': {
    skip: 'not-found',
    message: (appId) => `campaign ${appId.toString()} was not found`,
  },
  'campaign-not-indexed': {
    skip: 'not-indexed',
    message: (appId) => `campaign ${appId.toString()} is not indexed`,
  },
  'not-a-campaign': {
    skip: 'not-a-campaign',
    message: (appId) => `application ${appId.toString()} is not a campaign`,
  },
  'vault-box-missing': {
    skip: 'missing-box',
    message: (appId) => `campaign ${appId.toString()} has no vault box`,
  },
}

/**
 * Build the typed not-found failure for an expected absence; the read boundary already logged the skip.
 *
 * @param operation The public read operation.
 * @param code The stable absence code.
 * @param appId The application the read targeted.
 * @returns The typed absence failure.
 */
export function absenceError(operation: SdkReadOperation, code: ReadAbsenceCode, appId: bigint): SdkError {
  return new SdkError('not-found', READ_ABSENCES[code].message(appId), { code, operation, appId })
}

/** Codes whose failure type is not the ordinary chain-state rejection. */
const FAILURE_TYPE_BY_CODE: Readonly<Partial<Record<ContractErrorCode, SdkErrorType>>> = {
  'campaign-is-not-open': 'routing',
  'stale-or-forged-frontier': 'stale-proof',
  'proof-does-not-match-root': 'stale-proof',
}

// Longest text first so a generic assert cannot win over a more specific one.
const MATCH_ERRORS = [...CONTRACT_ERRORS].sort(([left], [right]) => right.length - left.length)

/**
 * Resolve the stable contract code for a failure text.
 *
 * @param text The failure text, from the node, AlgoKit, or a simulate error.
 * @returns The contract code, or undefined for a non-contract failure.
 */
export function contractErrorCodeFor(text: string): ContractErrorCode | undefined {
  return MATCH_ERRORS.find(([message]) => text.includes(message))?.[1]
}

/**
 * The failure category for a contract code.
 *
 * @param code The contract code.
 * @returns The mapped type, or `chain-state` for an ordinary contract assert.
 */
export function failureTypeFor(code: ContractErrorCode): SdkErrorType {
  return FAILURE_TYPE_BY_CODE[code] ?? 'chain-state'
}

// The generated box accessor throws a plain Error; algod exposes no typed box-missing code.
const MISSING_BOX_PATTERN = /box not found/iu

/**
 * Whether a classified failure is the missing-box error the generated client throws.
 *
 * @param error The classified failure.
 * @returns True for the algod box-not-found message.
 */
export function isMissingBoxFailure(error: SdkError): boolean {
  return MISSING_BOX_PATTERN.test(error.message)
}

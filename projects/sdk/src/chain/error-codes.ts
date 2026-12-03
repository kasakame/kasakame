import type { SdkErrorType, SdkReadOperation } from '../runtime/sdk-error.js'
import { SdkError } from '../runtime/sdk-error.js'
import type { ContractErrorCode } from './contract-errors.js'
import { CONTRACT_ERROR_BY_MESSAGE, CONTRACT_ERROR_MESSAGES, ERROR_TYPE_BY_CODE } from './contract-errors.js'

export { CONTRACT_ERROR_BY_MESSAGE, CONTRACT_ERROR_CODES, CONTRACT_ERROR_MESSAGES, ERROR_TYPE_BY_CODE } from './contract-errors.js'
export type { ContractErrorCode } from './contract-errors.js'

/** Why a read returned without data. */
export type ReadSkipReason = 'not-found' | 'not-indexed' | 'missing-box' | 'not-a-campaign'

/** Every absence code a public read can throw. */
export const READ_ABSENCE_CODES = ['campaign-not-found', 'campaign-not-indexed', 'not-a-campaign', 'vault-box-missing'] as const

/** Stable code for a public read whose requested resource is absent. */
export type ReadAbsenceCode = (typeof READ_ABSENCE_CODES)[number]

/** Every code a public `SdkError` can carry. */
export type SdkErrorCode = ContractErrorCode | ReadAbsenceCode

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

/**
 * Resolve the stable contract code for a failure text.
 *
 * @param text The failure text, or the exact assert message.
 * @returns The contract code, or undefined for a non-contract failure.
 */
export function contractErrorCodeFor(text: string): ContractErrorCode | undefined {
  const exact = CONTRACT_ERROR_BY_MESSAGE[text]
  if (exact !== undefined) return exact
  const message = CONTRACT_ERROR_MESSAGES.find((candidate) => text.includes(candidate))
  return message === undefined ? undefined : CONTRACT_ERROR_BY_MESSAGE[message]
}

/**
 * The failure category for a contract code.
 *
 * @param code The contract code.
 * @returns The override type, or `chain-state` for an ordinary contract assert.
 */
export function failureTypeFor(code: ContractErrorCode): SdkErrorType {
  return ERROR_TYPE_BY_CODE[code] ?? 'chain-state'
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

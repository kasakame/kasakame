import type { ContractErrorCode } from './generated/contract-errors.js'

/** Every absence code a public read can throw. */
export const READ_ABSENCE_CODES = ['campaign-not-found', 'campaign-not-indexed', 'not-a-campaign', 'vault-box-missing'] as const

/** Stable code for a public read whose requested resource is absent. */
export type ReadAbsenceCode = (typeof READ_ABSENCE_CODES)[number]

/** Every code a public `SdkError` can carry. */
export type SdkErrorCode = ContractErrorCode | ReadAbsenceCode

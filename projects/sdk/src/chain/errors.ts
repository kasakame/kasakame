import type { SdkErrorType, SdkOperation, SdkReadOperation } from '../errors.js'
import { MAX_TRACE_LINES, SdkError } from '../errors.js'
import { getSdkLogger } from '../runtime/log.js'
import { failureEventFor } from './events.js'

export { classifyChainError, CONTRACT_ERROR_CODES, CONTRACT_ERRORS, READ_ABSENCE_CODES } from '../errors.js'
export type {
  ContractErrorCode,
  ReadAbsenceCode,
  SdkErrorCode,
  SdkErrorContext,
  SdkErrorOptions,
  SdkErrorType,
  SdkOperation,
  SdkReadOperation,
} from '../errors.js'
export { SdkError }

// Protocol and user failures are expected; network, deployment-mismatch, and unknown failures are not.
const EXPECTED_FAILURE_TYPES: ReadonlySet<SdkErrorType> = new Set([
  'validation',
  'wallet-rejected',
  'session',
  'routing',
  'not-found',
  'chain-state',
  'stale-proof',
])

/**
 * Build the nested failure object.
 *
 * @param error The classified failure.
 * @returns The JSON-safe error context.
 */
export function errorObject(error: SdkError): Record<string, unknown> {
  return {
    type: error.type,
    ...(error.code === undefined ? {} : { code: error.code }),
    ...(error.txId === undefined ? {} : { txId: error.txId }),
    message: error.message,
    name: error.name,
  }
}

/**
 * Build the warn or error context for a failure.
 *
 * @param error The classified failure.
 * @param extra Operation-specific fields to merge into the event.
 * @returns The JSON-safe failure context.
 */
function errorContext(error: SdkError, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ...(error.appId === undefined ? {} : { appId: error.appId.toString() }),
    ...extra,
    error: errorObject(error),
  }
}

/**
 * Build the debug-only contract diagnostic context.
 *
 * @param error The classified failure.
 * @param trace The truncated TEAL trace.
 * @returns The JSON-safe diagnostic context.
 */
function diagnosticContext(error: SdkError, trace: string[] | undefined): Record<string, unknown> {
  const context: Record<string, unknown> = {}
  if (error.operation !== undefined) context.operation = error.operation
  if (error.appId !== undefined) context.appId = error.appId.toString()
  if (error.txId !== undefined) context.txId = error.txId
  if (error.pc !== undefined) context.pc = error.pc
  if (trace !== undefined && trace.length > 0) context.trace = trace
  return context
}

/**
 * The log level for a failure category.
 *
 * @param type The failure category.
 * @returns Warn for expected rejections, error for unexpected ones.
 */
export function levelForFailure(type: SdkErrorType): 'warn' | 'error' {
  return EXPECTED_FAILURE_TYPES.has(type) ? 'warn' : 'error'
}

/**
 * Log a final failure at warn for expected rejections, error for unexpected ones.
 *
 * @param operation The read or write operation that failed.
 * @param error The classified failure.
 * @param extra Operation-specific fields to merge into the event.
 */
export function logFailure(operation: SdkOperation | SdkReadOperation, error: SdkError, extra: Record<string, unknown> = {}): void {
  const trace = error.trace?.slice(0, MAX_TRACE_LINES)
  if (error.pc !== undefined || (trace !== undefined && trace.length > 0)) {
    getSdkLogger().debug('contract.diagnostic', diagnosticContext(error, trace))
  }
  getSdkLogger()[levelForFailure(error.type)](failureEventFor(operation), errorContext(error, extra))
}

/**
 * Log a final failure, then throw it.
 *
 * @param operation The read or write operation that failed.
 * @param error The classified failure.
 * @param extra Operation-specific fields to merge into the event.
 * @throws {SdkError} Always.
 */
export function fail(operation: SdkOperation | SdkReadOperation, error: SdkError, extra: Record<string, unknown> = {}): never {
  logFailure(operation, error, extra)
  throw error
}

/**
 * Log and throw a validation failure.
 *
 * @param message The original failure message.
 * @param operation The operation that failed.
 * @param extra Operation-specific fields to merge into the failure event.
 * @throws {SdkError} Always.
 */
export function failValidation(message: string, operation: SdkOperation, extra: Record<string, unknown> = {}): never {
  fail(operation, new SdkError('validation', message, { operation }), extra)
}

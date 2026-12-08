import type { SdkErrorCode, ValidationErrorCode } from '../codes.js'
import type { SdkErrorOptions, SdkErrorType } from '../errors.js'
import { MAX_TRACE_LINES, SdkError } from '../errors.js'
import type { SdkOperationEntry } from '../operations.js'
import { logAt } from '../runtime/log.js'

/** Nested error object every failure event carries. */
export interface FailureEventError {
  type: SdkErrorType
  code?: SdkErrorCode
  txId?: string
  message: string
  name: string
  pc?: number
  trace?: readonly string[]
}

/** Context every failure event carries. */
export interface FailureEventContext extends Record<string, unknown> {
  appId?: string
  durationMs?: number
  error: FailureEventError
}

/** Log level for each failure category. */
export const LOG_LEVEL_BY_TYPE: Readonly<Record<SdkErrorType, 'warn' | 'error'>> = {
  contract: 'warn',
  lookup: 'warn',
  validation: 'warn',
  wallet: 'warn',
  session: 'warn',
  network: 'error',
  registry: 'error',
  state: 'error',
  unknown: 'error',
}

/**
 * Build the nested failure object.
 *
 * @param error The classified failure.
 * @returns The JSON-safe error context.
 */
export function errorObject(error: SdkError): FailureEventError {
  const trace = error.trace?.slice(0, MAX_TRACE_LINES)
  return {
    type: error.type,
    ...(error.code === undefined ? {} : { code: error.code }),
    ...(error.txId === undefined ? {} : { txId: error.txId }),
    message: error.message,
    name: error.name,
    ...(error.pc === undefined ? {} : { pc: error.pc }),
    ...(trace === undefined || trace.length === 0 ? {} : { trace }),
  }
}

/**
 * Build the warn or error context for a failure.
 *
 * @param error The classified failure.
 * @param extra Operation-specific fields to merge into the event.
 * @returns The JSON-safe failure context.
 */
function errorContext(error: SdkError, extra: Record<string, unknown> = {}): FailureEventContext {
  return {
    ...(error.appId === undefined ? {} : { appId: error.appId.toString() }),
    ...extra,
    error: errorObject(error),
  }
}

/**
 * The log level for a failure category.
 *
 * @param type The failure category.
 * @returns Warn for expected rejections, error for unexpected ones.
 */
export function levelForFailure(type: SdkErrorType): 'warn' | 'error' {
  return LOG_LEVEL_BY_TYPE[type]
}

/**
 * Log a final failure at warn for expected rejections, error for unexpected ones.
 *
 * @param operation The read or write operation that failed.
 * @param error The classified failure.
 * @param extra Operation-specific fields to merge into the event.
 */
export function logFailure(operation: SdkOperationEntry, error: SdkError, extra: Record<string, unknown> = {}): void {
  logAt(levelForFailure(error.type), operation.events.failure, errorContext(error, extra))
}

/**
 * Log a final failure, then throw it.
 *
 * @param operation The read or write operation that failed.
 * @param error The classified failure.
 * @param extra Operation-specific fields to merge into the event.
 * @throws {SdkError} Always.
 */
export function fail(operation: SdkOperationEntry, error: SdkError, extra: Record<string, unknown> = {}): never {
  logFailure(operation, error, extra)
  throw error
}

/**
 * Build a typed validation failure without logging.
 *
 * @param code The stable validation code, declared by the operation.
 * @param message The original failure message.
 * @param operation The operation that failed.
 * @param options Optional context and diagnostics.
 * @returns The typed failure.
 */
export function validationFailure(
  code: ValidationErrorCode,
  message: string,
  operation: SdkOperationEntry,
  options: Omit<SdkErrorOptions, 'code' | 'operation'> = {},
): SdkError {
  return SdkError.fromCode(code, message, { ...options, operation: operation.name })
}

import type { SdkErrorOptions, SdkErrorType, SdkOperation, SdkWriteOperation } from '../errors.js'
import { MAX_TRACE_LINES, SdkError } from '../errors.js'
import { EVENTS } from '../events.js'
import type { OperationValidationCode } from '../operations.js'
import { getSdkLogger, logEvent } from '../runtime/log.js'
import type { FailureEventContext, FailureEventError } from './events.js'
import { failureEventFor } from './events.js'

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
function errorContext(error: SdkError, extra: Record<string, unknown> = {}): FailureEventContext {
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
  return LOG_LEVEL_BY_TYPE[type]
}

/**
 * Log a final failure at warn for expected rejections, error for unexpected ones.
 *
 * @param operation The read or write operation that failed.
 * @param error The classified failure.
 * @param extra Operation-specific fields to merge into the event.
 */
export function logFailure(operation: SdkOperation, error: SdkError, extra: Record<string, unknown> = {}): void {
  const trace = error.trace?.slice(0, MAX_TRACE_LINES)
  if (error.pc !== undefined || (trace !== undefined && trace.length > 0)) {
    logEvent(EVENTS.contractDiagnostic, diagnosticContext(error, trace))
  }
  getSdkLogger()[levelForFailure(error.type)](failureEventFor(operation).name, errorContext(error, extra))
}

/**
 * Log a final failure, then throw it.
 *
 * @param operation The read or write operation that failed.
 * @param error The classified failure.
 * @param extra Operation-specific fields to merge into the event.
 * @throws {SdkError} Always.
 */
export function fail(operation: SdkOperation, error: SdkError, extra: Record<string, unknown> = {}): never {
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
export function validationFailure<O extends SdkOperation>(
  code: OperationValidationCode<O>,
  message: string,
  operation: O,
  options: Omit<SdkErrorOptions, 'code' | 'operation'> = {},
): SdkError {
  return SdkError.fromCode(code, message, { ...options, operation })
}

/**
 * Log and throw a validation failure.
 *
 * @param code The stable validation code, declared by the operation.
 * @param message The original failure message.
 * @param operation The operation that failed.
 * @param extra Operation-specific fields to merge into the failure event.
 * @throws {SdkError} Always.
 */
export function failValidation<O extends SdkWriteOperation>(
  code: OperationValidationCode<O>,
  message: string,
  operation: O,
  extra: Record<string, unknown> = {},
): never {
  fail(operation, validationFailure(code, message, operation), extra)
}

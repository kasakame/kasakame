import { getSdkLogger } from '../runtime/log.js'
import type { SdkErrorContext, SdkErrorOptions, SdkErrorType, SdkOperation, SdkReadOperation } from '../runtime/sdk-error.js'
import { SdkError } from '../runtime/sdk-error.js'
import type { ContractErrorCode } from './error-codes.js'
import { contractErrorCodeFor, failureTypeFor } from './error-codes.js'
import { failureEventFor } from './events.js'

export { SdkError } from '../runtime/sdk-error.js'
export type { SdkErrorContext, SdkErrorOptions, SdkErrorType, SdkOperation, SdkReadOperation } from '../runtime/sdk-error.js'
export { CONTRACT_ERROR_CODES, CONTRACT_ERRORS, READ_ABSENCE_CODES } from './error-codes.js'
export type { ContractErrorCode, ReadAbsenceCode, SdkErrorCode } from './error-codes.js'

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
// Bounds for the TEAL context printed at debug; the full program stays out of the log.
const MAX_TRACE_LINES = 20
const TRACE_CONTEXT_LINES = 10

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

const WALLET_REJECTION_PATTERN = /\breject|\bdenied|dismissed|cancelled by user|\bcancelled\b/iu
const SESSION_PATTERN = /not initialized correctly|session expired|no session|has disconnected|disconnected|no signer found/iu
const NETWORK_PATTERN = /fetch failed|ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT|socket hang up|network error|timeout|timed out/iu
const NOT_FOUND_PATTERN = /not found|does not exist/iu

/** The assert message and optional contract diagnostics from a logic error. */
interface LogicDetails {
  message: string
  txId?: string
  pc?: number
  trace?: string[]
}

/**
 * Narrow a value to a string-keyed record.
 *
 * @param value Value to check.
 * @returns True for non-null objects.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/**
 * Narrow a value to an unknown array without widening the elements to `any`.
 *
 * @param value Value to check.
 * @returns True for arrays.
 */
function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value)
}

/**
 * The TEAL source window around a LogicError's program counter, if available.
 *
 * @param error The caught failure.
 * @returns Up to 20 TEAL lines with the failing line marked, or undefined.
 */
function traceFromProgram(error: Record<string, unknown>): string[] | undefined {
  const { program, teal_line: tealLine } = error
  if (!isUnknownArray(program) || typeof tealLine !== 'number' || tealLine <= 0) return undefined
  const lines = program.filter((line): line is string => typeof line === 'string')
  if (lines.length === 0) return undefined
  const start = Math.max(0, tealLine - TRACE_CONTEXT_LINES)
  const window = lines.slice(start, Math.min(lines.length, tealLine + TRACE_CONTEXT_LINES + 1))
  if (window.length === 0) return undefined
  const line = window[tealLine - start]
  if (line !== undefined) window[tealLine - start] = `${line} <--- Error`
  return window.slice(0, MAX_TRACE_LINES)
}

/**
 * Stringify the trace entries a node or simulator attached to a logic error.
 *
 * @param traces The raw trace array.
 * @returns Up to 20 trace lines, or undefined when none are usable.
 */
function traceFromLed(traces: unknown): string[] | undefined {
  if (!isUnknownArray(traces)) return undefined
  const lines = traces.flatMap((trace): string[] => {
    if (typeof trace === 'string') return [trace]
    if (!isRecord(trace)) return []
    const { source, line, pc } = trace
    if (typeof source === 'string') {
      return [typeof line === 'number' ? `${String(line)}: ${source}` : source]
    }
    return typeof pc === 'number' ? [`pc ${String(pc)}`] : []
  })
  return lines.length === 0 ? undefined : lines.slice(0, MAX_TRACE_LINES)
}

/**
 * Extract the assert message, transaction id, and contract diagnostics from an algokit-utils LogicError.
 *
 * @param error The caught failure.
 * @returns The logic-error details, or undefined for another error shape.
 */
function logicDetails(error: unknown): LogicDetails | undefined {
  if (!isRecord(error)) return undefined
  const { led } = error
  if (!isRecord(led)) return undefined
  const { msg: message, txId, pc, traces } = led
  if (typeof message !== 'string') return undefined
  const trace = traceFromProgram(error) ?? traceFromLed(traces)
  return {
    message,
    ...(typeof txId === 'string' ? { txId } : {}),
    ...(typeof pc === 'number' ? { pc } : {}),
    ...(trace === undefined ? {} : { trace }),
  }
}

/**
 * Infer the failure type from its text and code.
 *
 * @param text The failure text.
 * @param code The resolved assert code, if any.
 * @returns The failure category.
 */
function errorTypeFor(text: string, code: ContractErrorCode | undefined): SdkErrorType {
  if (code !== undefined) return failureTypeFor(code)
  if (WALLET_REJECTION_PATTERN.test(text)) return 'wallet-rejected'
  if (SESSION_PATTERN.test(text)) return 'session'
  if (/\b404\b|no application found/iu.test(text) || NOT_FOUND_PATTERN.test(text)) return 'not-found'
  if (NETWORK_PATTERN.test(text)) return 'network'
  return 'unknown'
}

/**
 * Build the constructor options for a classified failure.
 *
 * @param context Optional operation and application context.
 * @param txId The transaction id, when known.
 * @param code The stable assert code, when known.
 * @param led The extracted logic-error details, when any.
 * @param error The original failure.
 * @returns The SdkError options.
 */
function classifyOptions(
  context: SdkErrorContext,
  txId: string | undefined,
  code: ContractErrorCode | undefined,
  led: LogicDetails | undefined,
  error: unknown,
): SdkErrorOptions {
  const options: SdkErrorOptions = { cause: error, details: error }
  if (context.operation !== undefined) options.operation = context.operation
  if (context.appId !== undefined) options.appId = context.appId
  if (txId !== undefined) options.txId = txId
  if (code !== undefined) options.code = code
  if (led?.pc !== undefined) options.pc = led.pc
  if (led?.trace !== undefined) options.trace = led.trace
  return options
}

/**
 * Whether the context supplies a field the classified failure is missing.
 *
 * @param error The classified failure.
 * @param context The outer context.
 * @returns True when a merge would add context.
 */
function needsContext(error: SdkError, context: SdkErrorContext): boolean {
  return (
    (context.operation !== undefined && error.operation === undefined) ||
    (context.appId !== undefined && error.appId === undefined) ||
    (context.txId !== undefined && error.txId === undefined)
  )
}

/**
 * Merge outer context into an existing classified failure.
 *
 * @param error The classified failure.
 * @param context The outer context.
 * @returns Constructor options that keep the existing fields and fill the missing ones.
 */
function mergeOptions(error: SdkError, context: SdkErrorContext): SdkErrorOptions {
  const operation = error.operation ?? context.operation
  const appId = error.appId ?? context.appId
  const txId = error.txId ?? context.txId
  const options: SdkErrorOptions = { cause: error }
  if (operation !== undefined) options.operation = operation
  if (appId !== undefined) options.appId = appId
  if (txId !== undefined) options.txId = txId
  if (error.code !== undefined) options.code = error.code
  if (error.pc !== undefined) options.pc = error.pc
  if (error.trace !== undefined) options.trace = error.trace
  if (error.details !== undefined) options.details = error.details
  return options
}

/**
 * Classify a chain failure, preserving the original message.
 *
 * @param error The caught failure: a LogicError, a simulate error, or anything else.
 * @param context Optional operation and application context.
 * @returns The typed failure.
 */
export function classifyChainError(error: unknown, context: SdkErrorContext = {}): SdkError {
  if (error instanceof SdkError) {
    return needsContext(error, context) ? new SdkError(error.type, error.message, mergeOptions(error, context)) : error
  }
  const message = error instanceof Error ? error.message : String(error)
  const led = logicDetails(error)
  const text = led?.message ?? message
  const code = contractErrorCodeFor(text)
  const txId = context.txId ?? led?.txId
  return new SdkError(errorTypeFor(text, code), message, classifyOptions(context, txId, code, led, error))
}

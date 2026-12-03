import type {
  ContractErrorCode,
  SdkErrorCode,
  SdkErrorContext,
  SdkErrorOptions,
  SdkErrorType,
  SdkOperation,
  SdkReadOperation,
  ValidationErrorCode,
} from '../errors.js'
import { contractErrorCodeFor, SdkError } from '../errors.js'
import { getSdkLogger } from '../runtime/log.js'
import { failureEventFor } from './events.js'

export {
  CONTRACT_ERROR_CODES,
  CONTRACT_ERRORS,
  LOOKUP_ERROR_CODES,
  NETWORK_ERROR_CODES,
  REGISTRY_ERROR_CODES,
  SDK_ERROR_CODES,
  SESSION_ERROR_CODES,
  STATE_ERROR_CODES,
  VALIDATION_ERROR_CODES,
  WALLET_ERROR_CODES,
} from '../errors.js'
export type {
  ClientErrorCode,
  ContractErrorCode,
  LookupErrorCode,
  NetworkErrorCode,
  RegistryErrorCode,
  SdkErrorCode,
  SdkErrorContext,
  SdkErrorOptions,
  SdkErrorType,
  SdkOperation,
  SdkReadOperation,
  SessionErrorCode,
  StateErrorCode,
  ValidationErrorCode,
  WalletErrorCode,
} from '../errors.js'
export { SdkError }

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
  return LOG_LEVEL_BY_TYPE[type]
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
 * @param code The stable validation code.
 * @param message The original failure message.
 * @param operation The operation that failed.
 * @param extra Operation-specific fields to merge into the failure event.
 * @throws {SdkError} Always.
 */
export function failValidation(
  code: ValidationErrorCode,
  message: string,
  operation: SdkOperation,
  extra: Record<string, unknown> = {},
): never {
  fail(operation, SdkError.fromCode(code, message, { operation }), extra)
}

const WALLET_DISMISSAL_PATTERN = /dismissed|cancelled by user|closed by user|modal_closed/iu
const WALLET_REJECTION_PATTERN = /\breject|\bdenied|\bcancelled\b/iu
const SESSION_NOT_INITIALIZED_PATTERN = /not initialized correctly/iu
const SESSION_EXPIRED_PATTERN = /session expired/iu
const SESSION_DISCONNECTED_PATTERN = /has disconnected|disconnected/iu
const SESSION_NO_SIGNER_PATTERN = /no signer found/iu
const NETWORK_TIMEOUT_PATTERN = /timeout|timed out/iu
const NETWORK_RATE_LIMIT_PATTERN = /\b429\b|rate limit|too many requests/iu
const NETWORK_SERVER_ERROR_PATTERN = /\b5\d\d\b|server error/iu
const NETWORK_PATTERN = /fetch failed|ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT|socket hang up|network error/iu
const NOT_FOUND_PATTERN = /not found|does not exist/iu
const HTTP_NOT_FOUND_PATTERN = /\b404\b|no application found/iu

// Bounds for the TEAL context printed at debug; the full program stays out of the log.
export const MAX_TRACE_LINES = 20
const TRACE_CONTEXT_LINES = 10

/** The assert message and optional contract diagnostics from a logic error. */
interface LogicDetails {
  message: string
  txId?: string
  pc?: number
  trace?: string[]
}

/** The type and optional code inferred from a failure text. */
interface ClassifiedText {
  type: SdkErrorType
  code?: SdkErrorCode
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
 * Infer the failure category and code from its text.
 *
 * @param text The failure text.
 * @param contractCode The resolved contract code, if any.
 * @returns The category and optional code.
 */
function classifyText(text: string, contractCode: ContractErrorCode | undefined): ClassifiedText {
  if (contractCode !== undefined) return { type: 'contract', code: contractCode }
  if (WALLET_DISMISSAL_PATTERN.test(text)) return { type: 'wallet', code: 'dismissed' }
  if (WALLET_REJECTION_PATTERN.test(text)) return { type: 'wallet', code: 'rejected' }
  if (SESSION_NOT_INITIALIZED_PATTERN.test(text)) return { type: 'session', code: 'not-initialized' }
  if (SESSION_EXPIRED_PATTERN.test(text)) return { type: 'session', code: 'expired' }
  if (SESSION_DISCONNECTED_PATTERN.test(text)) return { type: 'session', code: 'disconnected' }
  if (SESSION_NO_SIGNER_PATTERN.test(text)) return { type: 'session', code: 'no-signer' }
  if (HTTP_NOT_FOUND_PATTERN.test(text) || NOT_FOUND_PATTERN.test(text)) return { type: 'lookup' }
  if (NETWORK_TIMEOUT_PATTERN.test(text)) return { type: 'network', code: 'timeout' }
  if (NETWORK_RATE_LIMIT_PATTERN.test(text)) return { type: 'network', code: 'rate-limited' }
  if (NETWORK_SERVER_ERROR_PATTERN.test(text)) return { type: 'network', code: 'server-error' }
  if (NETWORK_PATTERN.test(text)) return { type: 'network', code: 'unreachable' }
  return { type: 'unknown' }
}

/**
 * Build the constructor options for a classified failure.
 *
 * @param context Optional operation and application context.
 * @param txId The transaction id, when known.
 * @param led The extracted logic-error details, when any.
 * @param error The original failure.
 * @returns The SdkError options.
 */
function classifyOptions(
  context: SdkErrorContext,
  txId: string | undefined,
  led: LogicDetails | undefined,
  error: unknown,
): SdkErrorOptions {
  const options: SdkErrorOptions = { cause: error, details: error }
  if (context.operation !== undefined) options.operation = context.operation
  if (context.appId !== undefined) options.appId = context.appId
  if (txId !== undefined) options.txId = txId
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
  const classified = classifyText(text, contractErrorCodeFor(text))
  const txId = context.txId ?? led?.txId
  const options = classifyOptions(context, txId, led, error)
  return classified.code === undefined
    ? SdkError.fromType(classified.type, message, options)
    : SdkError.fromCode(classified.code, message, options)
}

import type { DerivedErrorFamily, LookupErrorCode, SdkCodeFamily, SdkErrorCode } from './codes.js'
import {
  CONTRACT_CODES,
  LOOKUP_CODES,
  NETWORK_CODES,
  REGISTRY_CODES,
  SESSION_CODES,
  STATE_CODES,
  VALIDATION_CODES,
  WALLET_CODES,
} from './codes.js'
import type { ContractErrorCode } from './generated/contract-errors.js'
import { CONTRACT_ERRORS } from './generated/contract-errors.js'
import type { SdkDeploymentEntry, SdkOperation, SdkReadEntry } from './operations.js'

/** Stable category of an SDK failure, driving recovery and user-facing copy. */
export type SdkErrorType = DerivedErrorFamily | SdkCodeFamily | 'unknown'

const TYPE_BY_CODE = new Map<SdkErrorCode, SdkErrorType>()
for (const code of Object.values(CONTRACT_CODES)) TYPE_BY_CODE.set(code, 'contract')
for (const code of Object.values(LOOKUP_CODES)) TYPE_BY_CODE.set(code, 'lookup')
for (const code of Object.values(VALIDATION_CODES)) TYPE_BY_CODE.set(code, 'validation')
for (const code of Object.values(WALLET_CODES)) TYPE_BY_CODE.set(code, 'wallet')
for (const code of Object.values(SESSION_CODES)) TYPE_BY_CODE.set(code, 'session')
for (const code of Object.values(NETWORK_CODES)) TYPE_BY_CODE.set(code, 'network')
for (const code of Object.values(REGISTRY_CODES)) TYPE_BY_CODE.set(code, 'registry')
for (const code of Object.values(STATE_CODES)) TYPE_BY_CODE.set(code, 'state')

/**
 * The source category for a code.
 *
 * @param code The public error code.
 * @returns The category that owns the code.
 */
export function typeForCode(code: SdkErrorCode): SdkErrorType {
  return TYPE_BY_CODE.get(code) ?? 'unknown'
}

/** Optional context attached to a classified failure. */
export interface SdkErrorContext {
  /** The operation that failed. */
  operation?: SdkOperation
  /** The campaign or other application the operation targeted. */
  appId?: bigint
  /** The transaction id the node reported, when known. */
  txId?: string
}

/** Constructor options for {@link SdkError}. */
export interface SdkErrorOptions extends SdkErrorContext {
  /** Stable code, from the contract assert or the SDK registry. */
  code?: SdkErrorCode
  /** Program counter reported by the contract logic error. */
  pc?: number
  /** TEAL lines around the failing program counter, capped for logging. */
  trace?: readonly string[]
  /** The original failure. */
  cause?: unknown
  /** Raw classifier input, kept for diagnostics and logging. */
  details?: unknown
}

/** Typed failure returned by SDK operations; the message is always the original failure text. */
export class SdkError extends Error {
  readonly code?: SdkErrorCode
  readonly type: SdkErrorType
  readonly operation?: SdkOperation
  readonly appId?: bigint
  readonly txId?: string
  readonly pc?: number
  readonly trace?: readonly string[]
  readonly cause?: unknown
  readonly details?: unknown

  /**
   * Build a typed SDK failure.
   *
   * @param type The failure category when no code is present.
   * @param message The original failure message.
   * @param options Optional code, operation context, diagnostics, cause, and raw details.
   */
  constructor(type: SdkErrorType, message: string, options: SdkErrorOptions = {}) {
    super(message)
    this.name = 'SdkError'
    this.type = options.code === undefined ? type : typeForCode(options.code)
    if (options.code !== undefined) this.code = options.code
    if (options.operation !== undefined) this.operation = options.operation
    if (options.appId !== undefined) this.appId = options.appId
    if (options.txId !== undefined) this.txId = options.txId
    if (options.pc !== undefined) this.pc = options.pc
    if (options.trace !== undefined) this.trace = options.trace
    if (options.cause !== undefined) this.cause = options.cause
    if (options.details !== undefined) this.details = options.details
  }

  /**
   * Build a failure from a known code.
   *
   * @param code The public error code.
   * @param message The original failure message.
   * @param options Optional context and diagnostics.
   * @returns The typed failure.
   */
  static fromCode(code: SdkErrorCode, message: string, options: SdkErrorOptions = {}): SdkError {
    return new SdkError(typeForCode(code), message, { ...options, code })
  }

  /**
   * Build a failure from a category when no code is known.
   *
   * @param type The failure category.
   * @param message The original failure message.
   * @param options Optional context and diagnostics.
   * @returns The typed failure.
   */
  static fromType(type: SdkErrorType, message: string, options: SdkErrorOptions = {}): SdkError {
    return new SdkError(type, message, options)
  }
}

/** Why a lookup returned without data. */
export type LookupSkipReason = 'lookup' | 'not-indexed' | 'missing-box' | 'not-campaign'

interface LookupError {
  skip: LookupSkipReason
  message: (appId: bigint) => string
}

/** Public lookup code to its internal skip reason and developer message. */
export const LOOKUP_ERRORS: Readonly<Record<LookupErrorCode, LookupError>> = {
  [LOOKUP_CODES.campaignNotFound]: {
    skip: 'lookup',
    message: (appId) => `campaign ${appId.toString()} was not found`,
  },
  [LOOKUP_CODES.campaignNotIndexed]: {
    skip: 'not-indexed',
    message: (appId) => `campaign ${appId.toString()} is not indexed`,
  },
  [LOOKUP_CODES.notACampaign]: {
    skip: 'not-campaign',
    message: (appId) => `application ${appId.toString()} is not a campaign`,
  },
  [LOOKUP_CODES.vaultBoxMissing]: {
    skip: 'missing-box',
    message: (appId) => `campaign ${appId.toString()} has no vault box`,
  },
}

/**
 * Build the typed lookup failure for a read; the read boundary already logged the skip.
 *
 * @param operation The public read operation.
 * @param code The stable lookup code.
 * @param appId The application the read targeted.
 * @returns The typed lookup failure.
 */
export function lookupError(operation: SdkReadEntry | SdkDeploymentEntry, code: LookupErrorCode, appId: bigint): SdkError {
  return SdkError.fromCode(code, LOOKUP_ERRORS[code].message(appId), { operation: operation.name, appId })
}

const STALE_PROOF_CODES: ReadonlySet<SdkErrorCode> = new Set([CONTRACT_CODES.staleOrForgedFrontier, CONTRACT_CODES.proofDoesNotMatchRoot])

/**
 * Whether the failure is a stale proof that can be retried.
 *
 * @param error The classified failure.
 * @returns True for a stale contract proof.
 */
export function isStaleProof(error: SdkError): boolean {
  return error.code !== undefined && STALE_PROOF_CODES.has(error.code)
}

/**
 * Whether the failure can be retried through another route.
 *
 * @param error The classified failure.
 * @returns True for a lookup failure or a closed campaign.
 */
export function isReroutable(error: SdkError): boolean {
  return error.type === 'lookup' || error.code === CONTRACT_CODES.campaignIsNotOpen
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

const WALLET_DISMISSAL_PATTERN = /dismissed|cancell?ed by user|aborted by user|closed by user|modal_closed/iu
const WALLET_CANCELLATION_PATTERN = /\b(?:cancelled|canceled)\b/iu
const WALLET_ABORT_PATTERN = /\baborted\b/iu
const WALLET_REQUEST_PATTERN = /\brequest\b/iu
const BARE_WALLET_DISMISSAL_PATTERN = /^(?:cancelled|canceled)$/iu
const WALLET_REJECTION_PATTERN = /\b(?:rejected|denied)\b/iu
const BARE_WALLET_REJECTION_PATTERN = /^rejected$/iu
const WALLET_CONTEXT_PATTERN = /\b(?:wallet|user|signature|sign)\b/iu
const SESSION_NOT_INITIALIZED_PATTERN = /not initialized correctly/iu
const SESSION_EXPIRED_PATTERN = /session expired/iu
const SESSION_DISCONNECTED_PATTERN = /has disconnected|disconnected/iu
const SESSION_NO_SIGNER_PATTERN = /no signer found/iu
const NETWORK_TIMEOUT_PATTERN = /timeout|timed out/iu
const HTTP_STATUS_FORBIDDEN = 403
const HTTP_STATUS_NOT_FOUND = 404
const HTTP_STATUS_REQUEST_TIMEOUT = 408
const HTTP_STATUS_TOO_MANY_REQUESTS = 429
const HTTP_STATUS_SERVER_ERROR = 500
const HTTP_STATUS_GATEWAY_TIMEOUT = 504
const HTTP_STATUS_TEXT_PREFIX = String.raw`\b(?:http(?: status)?|status(?:code| code)?)\s*(?:[:=]\s*)?`
const NETWORK_RATE_LIMIT_PATTERN = new RegExp(
  `${HTTP_STATUS_TEXT_PREFIX}${String(HTTP_STATUS_TOO_MANY_REQUESTS)}\\b|rate limit|too many requests`,
  'iu',
)
const NETWORK_SERVER_ERROR_PATTERN = new RegExp(`${HTTP_STATUS_TEXT_PREFIX}5\\d\\d\\b|server error`, 'iu')
const NETWORK_BROWSER_PATTERN = /failed to fetch|load failed|networkerror when attempting to fetch resource/iu
const NETWORK_ABORT_PATTERN = /aborterror|\baborted\b/iu
const NETWORK_SOCKET_PATTERN = /fetch failed|ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT|socket hang up|network error/iu
const ABORT_ERROR_NAME = 'AbortError'
const TORN_BLOCK_PATTERN = /not found in its round block/iu
const NOT_FOUND_PATTERN = /not found|does not exist/iu
const HTTP_NOT_FOUND_PATTERN = new RegExp(`${HTTP_STATUS_TEXT_PREFIX}${String(HTTP_STATUS_NOT_FOUND)}\\b|no application found`, 'iu')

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
 * The HTTP status carried by an error or its response, when present.
 *
 * @param error The caught failure.
 * @returns The numeric status, or undefined.
 */
function httpStatus(error: unknown): number | undefined {
  if (!isRecord(error)) return undefined
  const response = isRecord(error.response) ? error.response : undefined
  const candidates = [error.status, error.statusCode, response?.status, response?.statusCode]
  return candidates.find((value): value is number => typeof value === 'number' && Number.isInteger(value))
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
 * Infer the failure category and code from the failure text and optional structured status.
 *
 * @param text The failure text.
 * @param contractCode The resolved contract code, if any.
 * @param status The HTTP status attached to the failure, if any.
 * @param name The error name (`AbortError` is a network failure regardless of text).
 * @returns The category and optional code.
 */
function classifyText(text: string, contractCode: ContractErrorCode | undefined, status: number | undefined, name: string): ClassifiedText {
  if (contractCode !== undefined) return { type: 'contract', code: contractCode }
  if (name === ABORT_ERROR_NAME) return { type: 'network', code: NETWORK_CODES.unreachable }
  // Torn replays fail before a generic not-found lookup, so callers do not reroute a refund.
  if (TORN_BLOCK_PATTERN.test(text)) return { type: 'state' }
  return classifyStatus(status) ?? classifyWalletOrSession(text) ?? classifyReadOrNetwork(text)
}

/**
 * Classify a structured HTTP status before any text pattern can read a number out of it.
 *
 * @param status The HTTP status attached to the failure.
 * @returns The classified status, or undefined when it needs text classification.
 */
function classifyStatus(status: number | undefined): ClassifiedText | undefined {
  if (status === HTTP_STATUS_NOT_FOUND) return { type: 'lookup' }
  if (status === HTTP_STATUS_REQUEST_TIMEOUT || status === HTTP_STATUS_GATEWAY_TIMEOUT) {
    return { type: 'network', code: NETWORK_CODES.timeout }
  }
  if (status === HTTP_STATUS_TOO_MANY_REQUESTS) return { type: 'network', code: NETWORK_CODES.rateLimited }
  if (status === HTTP_STATUS_FORBIDDEN) return { type: 'unknown' }
  if (status !== undefined && status >= HTTP_STATUS_SERVER_ERROR) return { type: 'network', code: NETWORK_CODES.serverError }
  return undefined
}

/**
 * Classify wallet and session failures from their text.
 *
 * @param text The failure text.
 * @returns The classified failure, or undefined for another category.
 */
function classifyWalletOrSession(text: string): ClassifiedText | undefined {
  if (
    WALLET_DISMISSAL_PATTERN.test(text) ||
    BARE_WALLET_DISMISSAL_PATTERN.test(text) ||
    (WALLET_CANCELLATION_PATTERN.test(text) && (WALLET_CONTEXT_PATTERN.test(text) || WALLET_REQUEST_PATTERN.test(text))) ||
    (WALLET_ABORT_PATTERN.test(text) && WALLET_CONTEXT_PATTERN.test(text))
  ) {
    return { type: 'wallet', code: WALLET_CODES.dismissed }
  }
  if (BARE_WALLET_REJECTION_PATTERN.test(text) || (WALLET_REJECTION_PATTERN.test(text) && WALLET_CONTEXT_PATTERN.test(text))) {
    return { type: 'wallet', code: WALLET_CODES.rejected }
  }
  if (SESSION_NOT_INITIALIZED_PATTERN.test(text)) return { type: 'session', code: SESSION_CODES.notInitialized }
  if (SESSION_EXPIRED_PATTERN.test(text)) return { type: 'session', code: SESSION_CODES.expired }
  if (SESSION_DISCONNECTED_PATTERN.test(text)) return { type: 'session', code: SESSION_CODES.disconnected }
  if (SESSION_NO_SIGNER_PATTERN.test(text)) return { type: 'session', code: SESSION_CODES.noSigner }
  return undefined
}

/**
 * Classify read, block, and network failures from their text.
 *
 * @param text The failure text.
 * @returns The classified failure; unknown when no pattern matches.
 */
function classifyReadOrNetwork(text: string): ClassifiedText {
  if (HTTP_NOT_FOUND_PATTERN.test(text) || NOT_FOUND_PATTERN.test(text)) return { type: 'lookup' }
  if (NETWORK_TIMEOUT_PATTERN.test(text)) return { type: 'network', code: NETWORK_CODES.timeout }
  if (NETWORK_RATE_LIMIT_PATTERN.test(text)) return { type: 'network', code: NETWORK_CODES.rateLimited }
  if (NETWORK_SERVER_ERROR_PATTERN.test(text)) return { type: 'network', code: NETWORK_CODES.serverError }
  if (NETWORK_BROWSER_PATTERN.test(text) || NETWORK_ABORT_PATTERN.test(text) || NETWORK_SOCKET_PATTERN.test(text)) {
    return { type: 'network', code: NETWORK_CODES.unreachable }
  }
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
 * Extract a message from an `Error`, a plain object carrying a non-empty string `message`, or any other thrown value.
 *
 * @param error The caught failure.
 * @returns The extracted message text.
 */
function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (isRecord(error) && typeof error.message === 'string' && error.message.length > 0) return error.message
  return String(error)
}

/**
 * Classify a failure, preserving the original message.
 *
 * @param error The caught failure: a LogicError, a simulate error, or anything else.
 * @param context Optional operation and application context.
 * @returns The typed failure.
 */
export function classifyError(error: unknown, context: SdkErrorContext = {}): SdkError {
  if (error instanceof SdkError) {
    return needsContext(error, context) ? new SdkError(error.type, error.message, mergeOptions(error, context)) : error
  }
  const message = errorMessage(error)
  const led = logicDetails(error)
  const text = led?.message ?? message
  const name = isRecord(error) && typeof error.name === 'string' ? error.name : ''
  const classified = classifyText(text, contractErrorCodeFor(text), httpStatus(error), name)
  const txId = context.txId ?? led?.txId
  const options = classifyOptions(context, txId, led, error)
  return classified.code === undefined
    ? SdkError.fromType(classified.type, message, options)
    : SdkError.fromCode(classified.code, message, options)
}

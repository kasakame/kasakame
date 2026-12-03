import type { ContractErrorCode } from './generated/contract-errors.js'
import { CONTRACT_ERRORS } from './generated/contract-errors.js'

export { CONTRACT_ERROR_CODES, CONTRACT_ERRORS } from './generated/contract-errors.js'
export type { ContractErrorCode } from './generated/contract-errors.js'

/** Stable category of an SDK failure, driving retries and user-facing recovery. */
export type SdkErrorType =
  | 'validation'
  | 'wallet-rejected'
  | 'session'
  | 'registry-mismatch'
  | 'stale-proof'
  | 'routing'
  | 'chain-state'
  | 'not-found'
  | 'network'
  | 'unknown'

/** SDK write operation that produced a failure. */
export type SdkOperation =
  | 'createCampaign'
  | 'registerCampaign'
  | 'verifyDeployment'
  | 'pledge'
  | 'cancelPledge'
  | 'refund'
  | 'claim'
  | 'deleteCampaign'
  | 'settleOpen'
  | 'releaseClaimed'
  | 'finalize'

/** SDK read operation that produced a failure. */
export type SdkReadOperation =
  | 'fetchChainTimestamp'
  | 'fetchCampaignHeader'
  | 'getCampaign'
  | 'listCampaigns'
  | 'fetchMyLeaves'
  | 'fetchMyPledge'
  | 'loadTree'
  | 'fetchPledges'
  | 'fetchSpends'
  | 'fetchVaultBox'
  | 'fetchVaultConfig'
  | 'fetchRegisteredCampaignIds'
  | 'enumerateCampaigns'
  | 'isRegistered'
  | 'verifyDeployment'

/** Every absence code a public read can throw. */
export const READ_ABSENCE_CODES = ['campaign-not-found', 'campaign-not-indexed', 'not-a-campaign', 'vault-box-missing'] as const

/** Stable code for a public read whose requested resource is absent. */
export type ReadAbsenceCode = (typeof READ_ABSENCE_CODES)[number]

/** Every code a public `SdkError` can carry. */
export type SdkErrorCode = ContractErrorCode | ReadAbsenceCode

/** Optional context attached to a classified failure. */
export interface SdkErrorContext {
  /** The read or write operation that failed. */
  operation?: SdkOperation | SdkReadOperation
  /** The campaign or other application the operation targeted. */
  appId?: bigint
  /** The transaction id the node reported, when known. */
  txId?: string
}

/** Constructor options for {@link SdkError}. */
export interface SdkErrorOptions extends SdkErrorContext {
  /** Stable code, from the contract assert or the read absence registry. */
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

/** Typed failure returned by SDK write helpers; the message is always the original failure text. */
export class SdkError extends Error {
  readonly type: SdkErrorType
  readonly code?: SdkErrorCode
  readonly operation?: SdkOperation | SdkReadOperation
  readonly appId?: bigint
  readonly txId?: string
  readonly pc?: number
  readonly trace?: readonly string[]
  readonly cause?: unknown
  readonly details?: unknown

  /**
   * Build a typed SDK failure.
   *
   * @param type The failure category.
   * @param message The original failure message.
   * @param options Optional code, operation context, diagnostics, cause, and raw details.
   */
  constructor(type: SdkErrorType, message: string, options: SdkErrorOptions = {}) {
    super(message)
    this.name = 'SdkError'
    this.type = type
    if (options.code !== undefined) this.code = options.code
    if (options.operation !== undefined) this.operation = options.operation
    if (options.appId !== undefined) this.appId = options.appId
    if (options.txId !== undefined) this.txId = options.txId
    if (options.pc !== undefined) this.pc = options.pc
    if (options.trace !== undefined) this.trace = options.trace
    if (options.cause !== undefined) this.cause = options.cause
    if (options.details !== undefined) this.details = options.details
  }
}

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

const WALLET_REJECTION_PATTERN = /\breject|\bdenied|dismissed|cancelled by user|\bcancelled\b/iu
const SESSION_PATTERN = /not initialized correctly|session expired|no session|has disconnected|disconnected|no signer found/iu
const NETWORK_PATTERN = /fetch failed|ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT|socket hang up|network error|timeout|timed out/iu
const NOT_FOUND_PATTERN = /not found|does not exist/iu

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

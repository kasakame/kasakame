import type { ContractErrorCode } from './generated/contract-errors.js'
import { CONTRACT_ERROR_CODES, CONTRACT_ERRORS } from './generated/contract-errors.js'
import type { OperationErrors, SdkDeploymentOperation, SdkOperation, SdkReadOperation, SdkWriteOperation } from './operations.js'
import { OPERATION_ERROR_FAMILIES, OPERATIONS } from './operations.js'

export { contractErrorsFor, contractErrorsForMethods } from './contract-errors.js'
export type { ContractMethod, ContractMethodRef, ContractName } from './contract-errors.js'
export { CONTRACT_ERROR_CODES, CONTRACT_ERROR_CODES_BY_METHOD, CONTRACT_ERRORS } from './generated/contract-errors.js'
export type { ContractErrorCode } from './generated/contract-errors.js'
export type { SdkDeploymentOperation, SdkOperation, SdkReadOperation, SdkWriteOperation }

/** Stable category of an SDK failure, driving recovery and user-facing copy. */
export type SdkErrorType = 'contract' | 'lookup' | 'validation' | 'wallet' | 'session' | 'network' | 'registry' | 'state' | 'unknown'

/** Every lookup code a public read can throw. */
export const LOOKUP_ERROR_CODES = ['campaign-not-found', 'campaign-not-indexed', 'not-a-campaign', 'vault-box-missing'] as const

/** Stable code for a read that could not resolve its resource. */
export type LookupErrorCode = (typeof LOOKUP_ERROR_CODES)[number]

/** Validation codes for caller input and SDK configuration. */
export type ValidationErrorCode =
  'sdk-not-configured' | 'missing-bytecode' | 'invalid-title' | 'invalid-metadata' | 'invalid-goal' | 'invalid-deadline' | 'invalid-amount'

export const VALIDATION_ERROR_CODES = [
  'sdk-not-configured',
  'missing-bytecode',
  'invalid-title',
  'invalid-metadata',
  'invalid-goal',
  'invalid-deadline',
  'invalid-amount',
] as const satisfies readonly ValidationErrorCode[]

/** Stable code for a wallet failure. */
export type WalletErrorCode = 'rejected' | 'dismissed'

/** Wallet codes for rejection and dismissal. */
export const WALLET_ERROR_CODES = ['rejected', 'dismissed'] as const satisfies readonly WalletErrorCode[]

/** Stable code for a wallet session failure. */
export type SessionErrorCode = 'not-initialized' | 'expired' | 'disconnected' | 'no-signer'

/** Session codes for a missing or expired wallet session. */
export const SESSION_ERROR_CODES = [
  'not-initialized',
  'expired',
  'disconnected',
  'no-signer',
] as const satisfies readonly SessionErrorCode[]

/** Stable code for a network failure. */
export type NetworkErrorCode = 'unreachable' | 'timeout' | 'rate-limited' | 'server-error'

/** Network codes for node and indexer transport failures. */
export const NETWORK_ERROR_CODES = ['unreachable', 'timeout', 'rate-limited', 'server-error'] as const satisfies readonly NetworkErrorCode[]

/** Stable code for a registry failure. */
export type RegistryErrorCode = 'hash-mismatch'

/** Registry codes for deployment mismatch. */
export const REGISTRY_ERROR_CODES = ['hash-mismatch'] as const satisfies readonly RegistryErrorCode[]

/** Stable code for an on-chain state failure. */
export type StateErrorCode = 'missing-registry' | 'missing-refund-window' | 'missing-sweep-target' | 'invalid-box'

/** State codes for missing on-chain fields. */
export const STATE_ERROR_CODES = [
  'missing-registry',
  'missing-refund-window',
  'missing-sweep-target',
  'invalid-box',
] as const satisfies readonly StateErrorCode[]

/** Every code a public `SdkError` can carry. */
export type SdkErrorCode =
  | ContractErrorCode
  | LookupErrorCode
  | ValidationErrorCode
  | WalletErrorCode
  | SessionErrorCode
  | NetworkErrorCode
  | RegistryErrorCode
  | StateErrorCode

/** Every public code, sorted. */
export const SDK_ERROR_CODES: readonly SdkErrorCode[] = [
  ...CONTRACT_ERROR_CODES,
  ...LOOKUP_ERROR_CODES,
  ...VALIDATION_ERROR_CODES,
  ...WALLET_ERROR_CODES,
  ...SESSION_ERROR_CODES,
  ...NETWORK_ERROR_CODES,
  ...REGISTRY_ERROR_CODES,
  ...STATE_ERROR_CODES,
].sort()

/** Codes every operation can produce, declared once. */
export const UNIVERSAL_OPERATION_ERRORS = {
  validation: ['sdk-not-configured'],
  network: NETWORK_ERROR_CODES,
} as const satisfies OperationErrors

/** Codes every write operation can produce, declared once. */
export const WRITE_OPERATION_ERRORS = {
  wallet: WALLET_ERROR_CODES,
  session: SESSION_ERROR_CODES,
} as const satisfies OperationErrors

/** Flat universal codes, in family order. */
export const UNIVERSAL_OPERATION_ERROR_CODES: readonly SdkErrorCode[] = [
  ...UNIVERSAL_OPERATION_ERRORS.validation,
  ...UNIVERSAL_OPERATION_ERRORS.network,
]

/** Flat write-only codes, in family order. */
export const WRITE_OPERATION_ERROR_CODES: readonly SdkErrorCode[] = [...WRITE_OPERATION_ERRORS.wallet, ...WRITE_OPERATION_ERRORS.session]

const TYPE_BY_CODE = new Map<SdkErrorCode, SdkErrorType>()
for (const code of CONTRACT_ERROR_CODES) TYPE_BY_CODE.set(code, 'contract')
for (const code of LOOKUP_ERROR_CODES) TYPE_BY_CODE.set(code, 'lookup')
for (const code of VALIDATION_ERROR_CODES) TYPE_BY_CODE.set(code, 'validation')
for (const code of WALLET_ERROR_CODES) TYPE_BY_CODE.set(code, 'wallet')
for (const code of SESSION_ERROR_CODES) TYPE_BY_CODE.set(code, 'session')
for (const code of NETWORK_ERROR_CODES) TYPE_BY_CODE.set(code, 'network')
for (const code of REGISTRY_ERROR_CODES) TYPE_BY_CODE.set(code, 'registry')
for (const code of STATE_ERROR_CODES) TYPE_BY_CODE.set(code, 'state')

/**
 * The source category for a code.
 *
 * @param code The public error code.
 * @returns The category that owns the code.
 */
export function typeForCode(code: SdkErrorCode): SdkErrorType {
  return TYPE_BY_CODE.get(code) ?? 'unknown'
}

/**
 * Every code an operation can produce, including the universal families.
 *
 * @param operation The public operation.
 * @returns The sorted codes.
 */
export function operationErrorCodes(operation: SdkOperation): readonly SdkErrorCode[] {
  const { errors }: { errors: OperationErrors } = OPERATIONS[operation]
  const { kind } = OPERATIONS[operation]
  const codes: SdkErrorCode[] = [...UNIVERSAL_OPERATION_ERROR_CODES]
  if (kind === 'write') codes.push(...WRITE_OPERATION_ERROR_CODES)
  for (const family of OPERATION_ERROR_FAMILIES) {
    for (const code of errors[family] ?? []) codes.push(code)
  }
  return [...new Set(codes)].sort((left, right) => left.localeCompare(right))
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
export type LookupSkipReason = 'lookup' | 'not-indexed' | 'missing-box' | 'not-a-campaign'

interface LookupError {
  skip: LookupSkipReason
  message: (appId: bigint) => string
}

/** Public lookup code to its internal skip reason and developer message. */
export const LOOKUP_ERRORS: Readonly<Record<LookupErrorCode, LookupError>> = {
  'campaign-not-found': {
    skip: 'lookup',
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
 * Build the typed lookup failure for a read; the read boundary already logged the skip.
 *
 * @param operation The public read operation.
 * @param code The stable lookup code.
 * @param appId The application the read targeted.
 * @returns The typed lookup failure.
 */
export function lookupError(operation: SdkReadOperation | SdkDeploymentOperation, code: LookupErrorCode, appId: bigint): SdkError {
  return SdkError.fromCode(code, LOOKUP_ERRORS[code].message(appId), { operation, appId })
}

const STALE_PROOF_CODES: ReadonlySet<SdkErrorCode> = new Set(['stale-or-forged-frontier', 'proof-does-not-match-root'])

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
  return error.type === 'lookup' || error.code === 'campaign-is-not-open'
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

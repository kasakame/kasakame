import { clearTreeCache } from '../claim-tree/index.js'
import { sdkLogger } from '../runtime/log.js'
import { CONTRACT_ERROR_MESSAGES } from './clients.js'
import type { WriteConfirmation } from './confirmation.js'

/** Stable category of an SDK failure, driving retries and user-facing recovery. */
export type SdkErrorType =
  'validation' | 'registry-mismatch' | 'stale-proof' | 'routing' | 'chain-state' | 'not-found' | 'network' | 'unknown'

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
  /** Stable assert code, derived from the contract message. */
  code?: string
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
  readonly code?: string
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
   * @param type The failure category.
   * @param message The original failure message.
   * @param options Optional code, operation context, cause, and raw details.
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

// Protocol and user failures are expected; network, deployment-mismatch, and unknown failures are not.
const EXPECTED_FAILURE_TYPES: ReadonlySet<SdkErrorType> = new Set(['validation', 'routing', 'not-found', 'chain-state', 'stale-proof'])
// Bounds for the TEAL context printed at debug; the full program stays out of the log.
const MAX_TRACE_LINES = 20
const TRACE_CONTEXT_LINES = 10

/**
 * Build the warn or error context for a failure.
 *
 * @param error The classified failure.
 * @returns The JSON-safe failure context.
 */
function failureContext(error: SdkError): Record<string, unknown> {
  const context: Record<string, unknown> = { type: error.type, message: error.message, name: error.name }
  if (error.operation !== undefined) context.operation = error.operation
  if (error.appId !== undefined) context.appId = error.appId.toString()
  if (error.code !== undefined) context.code = error.code
  if (error.txId !== undefined) context.txId = error.txId
  return context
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
 * Log a final failure at warn for expected rejections, error for unexpected ones.
 *
 * @param error The classified failure.
 */
export function logSdkFailure(error: SdkError): void {
  const trace = error.trace?.slice(0, MAX_TRACE_LINES)
  if (error.pc !== undefined || (trace !== undefined && trace.length > 0)) {
    sdkLogger().debug('operation.diagnostic', diagnosticContext(error, trace))
  }
  const level = EXPECTED_FAILURE_TYPES.has(error.type) ? 'warn' : 'error'
  sdkLogger()[level]('operation.failed', failureContext(error))
}

/**
 * Log a final failure, then throw it.
 *
 * @param error The classified failure.
 * @throws {SdkError} Always.
 */
export function throwSdkError(error: SdkError): never {
  logSdkFailure(error)
  throw error
}

/**
 * Log and throw a validation failure.
 *
 * @param message The original failure message.
 * @param operation The operation that failed.
 * @throws {SdkError} Always.
 */
export function validationError(message: string, operation: SdkOperation): never {
  throwSdkError(new SdkError('validation', message, { operation }))
}

/**
 * Log a confirmed write at info; skipped when the call sent nothing (no Registry, already registered).
 *
 * @param operation The write operation.
 * @param appId The application the write touched.
 * @param confirmation The confirmed write.
 */
export function logWriteConfirmed(operation: SdkOperation, appId: bigint, confirmation: WriteConfirmation): void {
  if (confirmation.txIds.length === 0) return
  sdkLogger().info('write.confirmed', {
    operation,
    appId: appId.toString(),
    txIds: confirmation.txIds,
    ...(confirmation.confirmedRound === undefined ? {} : { confirmedRound: confirmation.confirmedRound.toString() }),
    ...(confirmation.position === undefined ? {} : { position: confirmation.position }),
    ...(confirmation.amount === undefined ? {} : { amount: confirmation.amount.toString() }),
  })
}

// Codes the SDK acts on, plus messages whose text differs from the contract assert but means the same failure.
const MESSAGE_CODES: Readonly<Record<string, string>> = {
  'campaign already registered': 'campaign-already-registered',
  'campaign is not open': 'campaign-not-open',
  'campaign is not refundable': 'campaign-not-refundable',
  'creator cannot pledge to their own campaign': 'creator-self-pledge',
  'pledging is closed': 'pledging-closed',
  'deadline has not passed': 'deadline-not-passed',
  'refund window still open': 'refund-window-open',
  'refund window closed': 'refund-window-closed',
  'campaign reached maximum size': 'campaign-max-size',
  'campaign reached its maximum size; it can no longer accept pledges': 'campaign-max-size',
  'cancel would drop below goal in the final day': 'cancel-final-day-goal',
  'stale or forged frontier': 'stale-proof',
  'proof does not match root': 'stale-proof',
}

// Types that drive a retry; every other contract assert is chain state.
const TYPE_BY_CODE: Readonly<Record<string, SdkErrorType>> = {
  'stale-proof': 'stale-proof',
  'campaign-not-open': 'routing',
}

const NETWORK_PATTERN = /fetch failed|ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT|socket hang up|network error|timeout|timed out/iu
const NOT_FOUND_PATTERN = /not found|does not exist/iu

/**
 * Derive a stable code from a contract assert message.
 *
 * @param message The contract assert text.
 * @returns A lowercase hyphenated code.
 */
function slug(message: string): string {
  return message
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, '-')
    .replaceAll(/^-+|-+$/gu, '')
}

/**
 * Find the contract assert message inside a node or simulate error text.
 *
 * @param text The failure text.
 * @returns The most specific matching assert message, when any.
 */
function contractMessageFor(text: string): string | undefined {
  return CONTRACT_ERROR_MESSAGES.find((message) => text.includes(message))
}

/**
 * Resolve the stable code for a failure text.
 *
 * @param text The failure text, or the exact assert message.
 * @returns The explicit code, the generated slug, or undefined for a non-contract failure.
 */
function errorCodeFor(text: string): string | undefined {
  const explicit = MESSAGE_CODES[text]
  if (explicit !== undefined) return explicit
  const contractMessage = contractMessageFor(text)
  if (contractMessage === undefined) return undefined
  return MESSAGE_CODES[contractMessage] ?? slug(contractMessage)
}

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
 * Whether the failure text reports a missing application.
 *
 * @param text The failure text.
 * @returns True when the text names a missing application.
 */
function isNotFound(text: string): boolean {
  const start = text.indexOf('application ')
  if (start === -1) return false
  const tail = text.slice(start)
  return NOT_FOUND_PATTERN.test(tail)
}

/**
 * Infer the failure type from its text and code.
 *
 * @param text The failure text.
 * @param code The resolved assert code, if any.
 * @returns The failure category.
 */
function typeFor(text: string, code: string | undefined): SdkErrorType {
  if (isNotFound(text)) return 'not-found'
  if (NETWORK_PATTERN.test(text)) return 'network'
  if (code === undefined) return 'unknown'
  return TYPE_BY_CODE[code] ?? 'chain-state'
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
  code: string | undefined,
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
 * Classify a chain failure, preserving the original message.
 *
 * @param error The caught failure: a LogicError, a simulate error, or anything else.
 * @param context Optional operation and application context.
 * @returns The typed failure.
 */
export function classifyChainError(error: unknown, context: SdkErrorContext = {}): SdkError {
  if (error instanceof SdkError) return error
  const message = error instanceof Error ? error.message : String(error)
  const led = logicDetails(error)
  const text = led?.message ?? message
  const code = errorCodeFor(text)
  const txId = context.txId ?? led?.txId
  return new SdkError(typeFor(text, code), message, classifyOptions(context, txId, code, led, error))
}

/**
 * Classify a submission failure without logging it, leaving the final-failure decision to the caller.
 *
 * @param operation The write operation.
 * @param run The send call.
 * @param appId The application the write targets, when known.
 * @returns The send result.
 */
export async function classifySubmission<T>(operation: SdkOperation, run: () => Promise<T>, appId?: bigint): Promise<T> {
  try {
    return await run()
  } catch (error) {
    throw classifyChainError(error, { operation, ...(appId === undefined ? {} : { appId }) })
  }
}

/**
 * Run a submission, classify its failure, log it, and throw.
 *
 * @param operation The write operation.
 * @param run The send call.
 * @param appId The application the write targets, when known.
 * @returns The send result.
 */
export async function submitWithClassification<T>(operation: SdkOperation, run: () => Promise<T>, appId?: bigint): Promise<T> {
  try {
    return await classifySubmission(operation, run, appId)
  } catch (error) {
    throwSdkError(classifyChainError(error))
  }
}

/**
 * Whether a submission failed on a stale Merkle proof (a concurrent pledge/refund moved the root).
 *
 * @param error The failure from a chain submission.
 * @returns True when rebuilding proofs and retrying once is correct.
 */
export function isStaleProofError(error: unknown): boolean {
  return classifyChainError(error).type === 'stale-proof'
}

/**
 * Whether a refund failed because the campaign path stopped being valid (vault box settled, or campaign deleted) between the box read and the send.
 *
 * @param error The failure from a chain submission.
 * @returns True when re-reading the vault box and rebuilding the refund once is correct.
 */
export function isCampaignRoutingError(error: unknown): boolean {
  const { type } = classifyChainError(error)
  return type === 'routing' || type === 'not-found'
}

/**
 * Whether registration failed because the campaign is already registered.
 *
 * @param error The failure from the registration send.
 * @returns True when the registration already landed and the failure is a retry race.
 */
export function isAlreadyRegisteredError(error: unknown): boolean {
  return classifyChainError(error).code === 'campaign-already-registered'
}

/** Operation facts attached to a retry or routing event. */
export interface SdkWriteContext {
  /** Leaf position for a pledge, cancel, or refund. */
  position?: number
  /** Amount in microAlgos for a pledge, cancel, or refund. */
  amount?: bigint
}

/**
 * Run a proof-carrying submission, rebuilding proofs once when the tree moved under us (concurrent pledge/refund changed the root between read and submit); anything else throws immediately.
 *
 * @param run Builds fresh proofs from a fresh tree, then submits. Called up to twice.
 * @param operation The write operation, attached to a classified failure.
 * @param appId The campaign application id.
 * @param context Optional leaf position and amount for the retry event.
 * @returns The result of the successful run.
 */
export async function submitWithFreshProof<T>(
  run: () => Promise<T>,
  operation: SdkOperation,
  appId: bigint,
  context: SdkWriteContext = {},
): Promise<T> {
  const submit = async (): Promise<T> => {
    clearTreeCache()
    return await run()
  }
  try {
    return await submit()
  } catch (error) {
    const classified = classifyChainError(error, { operation, appId })
    if (classified.type !== 'stale-proof') throw classified
    sdkLogger().debug('stale-proof.retry', {
      operation,
      appId: appId.toString(),
      ...(context.position === undefined ? {} : { position: context.position }),
      ...(context.amount === undefined ? {} : { amount: context.amount.toString() }),
      message: classified.message,
      ...(classified.txId === undefined ? {} : { txId: classified.txId }),
    })
    try {
      return await submit()
    } catch (retryError) {
      throw classifyChainError(retryError, { operation, appId })
    }
  }
}

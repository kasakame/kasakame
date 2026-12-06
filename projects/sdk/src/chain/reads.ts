import type { LookupErrorCode } from '../codes.js'
import type { LookupSkipReason, SdkError } from '../errors.js'
import { LOOKUP_ERRORS, classifyError, isMissingBoxFailure } from '../errors.js'
import type { SdkDeploymentEntry, SdkReadEntry } from '../operations.js'
import { getSdkLogger } from '../runtime/log.js'
import { logFailure } from './failure-log.js'

/** Why the deployment check ran without reading the Registry. */
type DeploymentSkipReason = 'no-registry'

/** Context a read or deployment skip event carries; `reason` is absent when the event has none. */
interface ReadSkipEventContext extends Record<string, unknown> {
  appId?: string
  reason?: LookupSkipReason | DeploymentSkipReason
}

/** Options for a classified public read. */
export interface ReadOptions {
  /** The public read or deployment operation. */
  operation: SdkReadEntry | SdkDeploymentEntry
  /** The application the read targets, when known. */
  appId?: bigint
  /** Return undefined for this expected lookup instead of throwing. */
  skip?: LookupErrorCode
}

/**
 * Log a read that returned no data.
 *
 * @param operation The public read operation.
 * @param reason Why the read returned no data.
 * @param appId The application the read targeted, when known.
 */
export function logReadSkip(
  operation: SdkReadEntry | SdkDeploymentEntry,
  reason: LookupSkipReason | DeploymentSkipReason,
  appId?: bigint,
): void {
  const skip = 'skip' in operation.events ? operation.events.skip : undefined
  if (skip === undefined) return
  const context: ReadSkipEventContext = {
    ...(appId === undefined ? {} : { appId: appId.toString() }),
    ...(skip.reason ? { reason } : {}),
  }
  getSdkLogger().debug(skip.event.name, context)
}

/**
 * Log a read that completed.
 *
 * @param operation The public read operation.
 * @param context The read's domain fields.
 */
export function logReadSuccess(operation: SdkReadEntry | SdkDeploymentEntry, context: Record<string, unknown>): void {
  getSdkLogger().debug(operation.events.success.name, context)
}

/**
 * Log an expected lookup using the skip reason from the lookup table.
 *
 * @param operation The public read operation.
 * @param code The stable lookup code.
 * @param appId The application the read targeted, when known.
 */
export function logLookupSkip(operation: SdkReadEntry, code: LookupErrorCode, appId?: bigint): void {
  logReadSkip(operation, LOOKUP_ERRORS[code].skip, appId)
}

/**
 * Whether a classified read failure is the expected lookup the caller opted into.
 *
 * @param error The classified failure.
 * @param skip The expected lookup, when configured.
 * @returns The skip reason, or undefined when the failure is real.
 */
function skipReason(error: SdkError, skip: LookupErrorCode | undefined): LookupSkipReason | undefined {
  if (skip === undefined) return undefined
  const reason = LOOKUP_ERRORS[skip].skip
  if (reason === 'missing-box') return isMissingBoxFailure(error) ? reason : undefined
  return error.type === 'lookup' ? reason : undefined
}

/**
 * Run a public read, classify and log its failure, and throw a typed `SdkError`.
 *
 * @param options The read operation and optional expected lookup.
 * @param run The read call.
 * @returns The read result, or undefined for an expected lookup with `skip`.
 */
export function read<T>(options: ReadOptions & { skip: LookupErrorCode }, run: () => Promise<T>): Promise<T | undefined>
export function read<T>(options: ReadOptions, run: () => Promise<T>): Promise<T>
export async function read<T>(options: ReadOptions, run: () => Promise<T>): Promise<T | undefined> {
  const started = Date.now()
  try {
    return await run()
  } catch (error) {
    const classified = classifyError(error, {
      operation: options.operation.name,
      ...(options.appId === undefined ? {} : { appId: options.appId }),
    })
    const reason = skipReason(classified, options.skip)
    if (reason !== undefined) {
      logReadSkip(options.operation, reason, options.appId)
      return undefined
    }
    logFailure(options.operation, classified, {
      ...(options.appId === undefined ? {} : { appId: options.appId.toString() }),
      durationMs: Date.now() - started,
    })
    throw classified
  }
}

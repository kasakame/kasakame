import type { LookupErrorCode, LookupSkipReason, SdkError, SdkReadOperation } from '../errors.js'
import { LOOKUP_ERRORS, isMissingBoxFailure } from '../errors.js'
import { getSdkLogger } from '../runtime/log.js'
import { classifyChainError, logFailure } from './errors.js'
import { READ_SKIP_EVENTS } from './events.js'

/** Options for a classified public read. */
export interface ReadOptions {
  /** The public read operation. */
  operation: SdkReadOperation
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
export function logReadSkip(operation: SdkReadOperation, reason: LookupSkipReason, appId?: bigint): void {
  const meta = READ_SKIP_EVENTS[operation]
  if (meta === undefined) return
  getSdkLogger().debug(meta.event, {
    ...(appId === undefined ? {} : { appId: appId.toString() }),
    ...(meta.reason ? { reason } : {}),
  })
}

/**
 * Log an expected lookup using the skip reason from the lookup table.
 *
 * @param operation The public read operation.
 * @param code The stable lookup code.
 * @param appId The application the read targeted, when known.
 */
export function logLookupSkip(operation: SdkReadOperation, code: LookupErrorCode, appId?: bigint): void {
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
    const classified = classifyChainError(error, {
      operation: options.operation,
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

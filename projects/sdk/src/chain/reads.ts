import { getSdkLogger } from '../runtime/log.js'
import type { SdkError, SdkReadOperation } from '../runtime/sdk-error.js'
import type { ReadAbsenceCode, ReadSkipReason } from './error-codes.js'
import { READ_ABSENCES, isMissingBoxFailure } from './error-codes.js'
import { classifyChainError, logFailure } from './errors.js'
import { READ_SKIP_EVENTS } from './events.js'

/** Options for a classified public read. */
export interface ReadOptions {
  /** The public read operation. */
  operation: SdkReadOperation
  /** The application the read targets, when known. */
  appId?: bigint
  /** Return undefined for this expected absence instead of throwing. */
  skip?: ReadAbsenceCode
}

/**
 * Log a read that returned no data.
 *
 * @param operation The public read operation.
 * @param reason Why the read returned no data.
 * @param appId The application the read targeted, when known.
 */
export function logReadSkip(operation: SdkReadOperation, reason: ReadSkipReason, appId?: bigint): void {
  const meta = READ_SKIP_EVENTS[operation]
  if (meta === undefined) return
  getSdkLogger().debug(meta.event, {
    ...(appId === undefined ? {} : { appId: appId.toString() }),
    ...(meta.reason ? { reason } : {}),
  })
}

/**
 * Log an expected absence using the skip reason from the absence table.
 *
 * @param operation The public read operation.
 * @param code The stable absence code.
 * @param appId The application the read targeted, when known.
 */
export function logAbsenceSkip(operation: SdkReadOperation, code: ReadAbsenceCode, appId?: bigint): void {
  logReadSkip(operation, READ_ABSENCES[code].skip, appId)
}

/**
 * Whether a classified read failure is the expected absence the caller opted into.
 *
 * @param error The classified failure.
 * @param skip The expected absence, when configured.
 * @returns The skip reason, or undefined when the failure is real.
 */
function skipReason(error: SdkError, skip: ReadAbsenceCode | undefined): ReadSkipReason | undefined {
  if (skip === undefined) return undefined
  const reason = READ_ABSENCES[skip].skip
  if (reason === 'missing-box') return isMissingBoxFailure(error) ? reason : undefined
  return error.type === 'not-found' ? reason : undefined
}

/**
 * Run a public read, classify and log its failure, and throw a typed `SdkError`.
 *
 * @param options The read operation and optional expected absence.
 * @param run The read call.
 * @returns The read result, or undefined for an expected absence with `skip`.
 */
export function read<T>(options: ReadOptions & { skip: ReadAbsenceCode }, run: () => Promise<T>): Promise<T | undefined>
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

import { getSdkLogger } from '../runtime/log.js'
import type { SdkReadOperation } from '../runtime/sdk-error.js'
import { SdkError } from '../runtime/sdk-error.js'
import { classifyChainError, logFailure } from './errors.js'
import { READ_SKIP_EVENTS } from './events.js'

/** Why a read returned without data. */
export type ReadSkipReason = 'not-found' | 'not-indexed' | 'missing-box' | 'not-a-campaign'

/** Stable code for a public read whose requested resource is absent. */
export type ReadAbsenceCode = 'campaign-not-found' | 'campaign-not-indexed' | 'not-a-campaign' | 'vault-box-missing'

/** Every absence code a public read can throw, separate from `CONTRACT_ERROR_CODES`. */
export const READ_ABSENCE_CODES: readonly ReadAbsenceCode[] = [
  'campaign-not-found',
  'campaign-not-indexed',
  'not-a-campaign',
  'vault-box-missing',
]

const ABSENCE_MESSAGES: Readonly<Record<ReadAbsenceCode, (appId: bigint) => string>> = {
  'campaign-not-found': (appId) => `campaign ${appId.toString()} was not found`,
  'campaign-not-indexed': (appId) => `campaign ${appId.toString()} is not indexed`,
  'not-a-campaign': (appId) => `application ${appId.toString()} is not a campaign`,
  'vault-box-missing': (appId) => `campaign ${appId.toString()} has no vault box`,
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
  return new SdkError('not-found', ABSENCE_MESSAGES[code](appId), { code, operation, appId })
}

/** Options for a classified public read. */
export interface ReadOptions {
  /** The public read operation. */
  operation: SdkReadOperation
  /** The application the read targets, when known. */
  appId?: bigint
  /** Return undefined for this expected absence instead of throwing. */
  skip?: ReadSkipReason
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
 * Whether a classified read failure is the expected absence the caller opted into.
 *
 * @param error The classified failure.
 * @param skip The expected absence, when configured.
 * @returns The skip reason, or undefined when the failure is real.
 */
function skipReason(error: SdkError, skip: ReadSkipReason | undefined): ReadSkipReason | undefined {
  if (skip === undefined) return undefined
  if (skip === 'missing-box' && /box not found/iu.test(error.message)) return skip
  if (skip === 'not-found' && error.type === 'not-found') return skip
  return undefined
}

/**
 * Run a public read, classify and log its failure, and throw a typed `SdkError`.
 *
 * @param options The read operation and optional expected absence.
 * @param run The read call.
 * @returns The read result, or undefined for an expected absence with `skip`.
 */
export function read<T>(options: ReadOptions & { skip: ReadSkipReason }, run: () => Promise<T>): Promise<T | undefined>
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

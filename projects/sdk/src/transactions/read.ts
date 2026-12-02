import { sdkLogger } from '../runtime/log.js'
import type { SdkError, SdkReadOperation } from '../runtime/sdk-error.js'
import { classifyChainError, failureLevel } from './errors.js'

/** Why a read returned without data. */
export type ReadSkipReason = 'not-found' | 'not-indexed' | 'missing-box' | 'not-a-campaign'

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
export function logReadSkipped(operation: SdkReadOperation, reason: ReadSkipReason, appId?: bigint): void {
  sdkLogger().debug('read.skipped', {
    operation,
    ...(appId === undefined ? {} : { appId: appId.toString() }),
    reason,
  })
}

/**
 * Whether a classified read failure is the expected absence the caller opted into.
 *
 * @param error The classified failure.
 * @param skip The expected absence, when configured.
 * @returns The skip reason, or undefined when the failure is real.
 */
function readSkipReason(error: SdkError, skip: ReadSkipReason | undefined): ReadSkipReason | undefined {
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
export function readWithClassification<T>(options: ReadOptions & { skip: ReadSkipReason }, run: () => Promise<T>): Promise<T | undefined>
export function readWithClassification<T>(options: ReadOptions, run: () => Promise<T>): Promise<T>
export async function readWithClassification<T>(options: ReadOptions, run: () => Promise<T>): Promise<T | undefined> {
  const started = Date.now()
  try {
    return await run()
  } catch (error) {
    const classified = classifyChainError(error, {
      operation: options.operation,
      ...(options.appId === undefined ? {} : { appId: options.appId }),
    })
    const reason = readSkipReason(classified, options.skip)
    if (reason !== undefined) {
      logReadSkipped(options.operation, reason, options.appId)
      return undefined
    }
    sdkLogger()[failureLevel(classified.type)]('read.failed', {
      operation: options.operation,
      ...(options.appId === undefined ? {} : { appId: options.appId.toString() }),
      type: classified.type,
      ...(classified.code === undefined ? {} : { code: classified.code }),
      ...(classified.txId === undefined ? {} : { txId: classified.txId }),
      message: classified.message,
      name: classified.name,
      durationMs: Date.now() - started,
    })
    throw classified
  }
}

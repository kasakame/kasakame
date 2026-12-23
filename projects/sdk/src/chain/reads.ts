import type { LookupErrorCode } from '../codes.js'
import type { LookupSkipReason, SdkError } from '../errors.js'
import { LOOKUP_ERRORS, classifyError, isMissingBoxFailure } from '../errors.js'
import type { SdkDeploymentEntry, SdkReadEntry } from '../operations.js'
import { rotateIndexer } from '../runtime/config.js'
import { logEvent } from '../runtime/log.js'
import { logFailure } from './failure-log.js'

/** Why the deployment check ran without reading the Registry. */
type DeploymentSkipReason = 'no-registry'

/** Context a read or deployment skip event carries; `reason` is absent when the event has none. */
interface ReadSkipEventContext extends Record<string, unknown> {
  appId?: string
  reason?: LookupSkipReason | DeploymentSkipReason
}

/**
 * Run an indexer read, rotating to the next configured endpoint and retrying once when the failure classifies as network.
 *
 * @param run The indexer read to attempt.
 * @returns The first successful result.
 */
export async function withIndexerRotation<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (classifyError(error).type !== 'network' || !rotateIndexer()) throw error
    return run()
  }
}

/** Options for a classified public read. */
export interface ReadOptions {
  /** The public read or deployment operation. */
  operation: SdkReadEntry | SdkDeploymentEntry
  /** The application the read targets, when known. */
  appId?: bigint
  /** Return undefined for this expected lookup instead of throwing. */
  skip?: LookupErrorCode
  /** Primary chain client the read uses; indexer reads rotate endpoints, algod reads do not. Defaults to indexer. */
  source?: 'indexer' | 'algod'
}

/** Domain fields each public read logs on success; `startRead` adds `appId` and `durationMs`. */
export interface ReadSuccessContexts {
  fetchChainTimestamp: { round: string; timestamp: string }
  fetchCampaignHeader: { deleted: boolean; status: string }
  fetchCampaign: { deleted: boolean; status: string }
  listCampaigns: { registryAppId: string; registeredCount: number; returnedCount: number; failedCount: number }
  fetchMyLeaves: { campaignId: string; address: string; count: number }
  fetchMyPledgeTotal: { hasPledge: boolean; amount: string }
  fetchMyPledges: { address: string; campaigns: number; count: number }
  loadTree: { campaignId: string; pledges: number; spends: number; n: number; raised: string; cacheHits: number }
  fetchPledges: { campaignId: string; count: number }
  fetchSpends: { campaignId: string; count: number }
  fetchVaultBox: { boxStatus: number; paidIn: string; paidOut: string; settledAt: string }
  fetchVaultConfig: { registryAppId: string; window: string; sweepTarget: string }
  fetchRegisteredCampaignIds: { registryAppId: string; pages: number; boxes: number; decoded: number }
  fetchCampaignIds: { count: number }
  isRegistered: { registered: boolean }
  verifyDeployment: { registryAppId: string; specsVersion: string; programHash: string }
}

/** Options for a read log scope. */
export interface ReadStartOptions {
  /** The application the read targets, when known. */
  appId?: bigint
}

/** A read's success and skip loggers, with the common fields already filled. */
export interface ReadScope<Context> {
  success: (context: Context) => void
  skip: (value: LookupErrorCode | LookupSkipReason | DeploymentSkipReason) => void
}

/**
 * Whether a value is a lookup code rather than a lookup skip reason.
 *
 * @param value The code or reason.
 * @returns True for a lookup code.
 */
function isLookupCode(value: string): value is LookupErrorCode {
  return value in LOOKUP_ERRORS
}

/**
 * Start a read log scope: `success` adds the operation, app id, and duration; `skip` logs the operation's skip event.
 *
 * @param operation The public read or deployment operation.
 * @param options The read options.
 * @returns The read log scope.
 */
export function startRead<K extends keyof ReadSuccessContexts>(
  operation: { name: K } & (SdkReadEntry | SdkDeploymentEntry),
  options: ReadStartOptions = {},
): ReadScope<ReadSuccessContexts[K]> {
  const started = Date.now()
  const { appId } = options
  return {
    success(context) {
      logReadSuccess(operation, {
        ...(appId === undefined ? {} : { appId: appId.toString() }),
        ...context,
        durationMs: Date.now() - started,
      })
    },
    skip(value) {
      logReadSkip(operation, isLookupCode(value) ? LOOKUP_ERRORS[value].skip : value, appId)
    },
  }
}

/**
 * Log a read that returned no data.
 *
 * @param operation The public read operation.
 * @param reason Why the read returned no data.
 * @param appId The application the read targeted, when known.
 */
function logReadSkip(operation: SdkReadEntry | SdkDeploymentEntry, reason: LookupSkipReason | DeploymentSkipReason, appId?: bigint): void {
  const skip = 'skip' in operation.events ? operation.events.skip : undefined
  if (skip === undefined) return
  const context: ReadSkipEventContext = {
    ...(appId === undefined ? {} : { appId: appId.toString() }),
    ...(skip.reason ? { reason } : {}),
  }
  logEvent(skip, context)
}

/**
 * Log a read that completed.
 *
 * @param operation The public read operation.
 * @param context The read's domain fields.
 */
function logReadSuccess(operation: SdkReadEntry | SdkDeploymentEntry, context: Record<string, unknown>): void {
  logEvent(operation.events.success, context)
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
  const context = {
    operation: options.operation.name,
    ...(options.appId === undefined ? {} : { appId: options.appId }),
  }
  try {
    return await run()
  } catch (error) {
    let classified = classifyError(error, context)
    if (classified.type === 'network' && options.source !== 'algod' && rotateIndexer()) {
      try {
        return await run()
      } catch (retryError) {
        classified = classifyError(retryError, context)
      }
    }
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

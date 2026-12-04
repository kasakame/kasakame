import type { ProofRetryOperation } from '../chain/events.js'
import { PROOF_RETRY_EVENTS } from '../chain/events.js'
import { fail } from '../chain/failure-log.js'
import { clearTreeCache } from '../claim-tree/indexer/cache.js'
import type { SdkError, SdkWriteOperation } from '../errors.js'
import { classifyError, isStaleProof } from '../errors.js'
import { getSdkLogger } from '../runtime/log.js'

/** The outcome of a submission: the send result, or the classified failure. */
export type SubmissionResult<T> = { value: T } | { error: SdkError }

/**
 * Run a send, classify its failure, and return the result or the classified error.
 *
 * @param operation The write operation.
 * @param run The send call.
 * @param appId The application the write targets, when known.
 * @returns The send result, or the classified failure.
 */
export async function send<T>(operation: SdkWriteOperation, run: () => Promise<T>, appId?: bigint): Promise<SubmissionResult<T>> {
  try {
    return { value: await run() }
  } catch (error) {
    return { error: classifyError(error, { operation, ...(appId === undefined ? {} : { appId }) }) }
  }
}

/**
 * Run a submission, log its final failure, and throw the classified error.
 *
 * @param operation The write operation.
 * @param run The send call.
 * @param appId The application the write targets, when known.
 * @param extra Operation-specific fields to merge into the failure event.
 * @returns The send result.
 */
export async function submit<T>(
  operation: SdkWriteOperation,
  run: () => Promise<T>,
  appId?: bigint,
  extra: Record<string, unknown> = {},
): Promise<T> {
  const outcome = await send(operation, run, appId)
  if ('error' in outcome) fail(operation, outcome.error, extra)
  return outcome.value
}

/** Operation facts attached to a retry or routing event. */
export interface SdkWriteContext {
  /** Leaf position for a pledge, cancel, or refund. */
  position?: number
  /** Amount in microAlgos for a pledge, cancel, or refund. */
  amount?: bigint
}

/**
 * Run a proof-carrying submission, rebuilding proofs once when a concurrent write moved the tree; other failures return their classified error.
 *
 * @param run Builds fresh proofs from a fresh tree, then submits. Called up to twice.
 * @param operation The write operation, attached to a classified failure.
 * @param appId The campaign application id.
 * @param context Optional leaf position and amount for the retry event.
 * @returns The successful value, or the classified failure.
 */
export async function retryOnStaleProof<T>(
  run: () => Promise<T>,
  operation: ProofRetryOperation,
  appId: bigint,
  context: SdkWriteContext = {},
): Promise<SubmissionResult<T>> {
  const attempt = async (): Promise<T> => {
    clearTreeCache()
    return await run()
  }
  try {
    return { value: await attempt() }
  } catch (error) {
    const classified = classifyError(error, { operation, appId })
    if (!isStaleProof(classified)) return { error: classified }
    getSdkLogger().debug(PROOF_RETRY_EVENTS[operation].name, {
      appId: appId.toString(),
      ...(context.position === undefined ? {} : { position: context.position }),
      ...(context.amount === undefined ? {} : { amount: context.amount.toString() }),
      message: classified.message,
      ...(classified.txId === undefined ? {} : { txId: classified.txId }),
    })
    try {
      return { value: await attempt() }
    } catch (retryError) {
      return { error: classifyError(retryError, { operation, appId }) }
    }
  }
}

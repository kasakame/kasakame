import { classifyChainError, throwSdkError } from '../chain/errors.js'
import type { ProofRetryOperation } from '../chain/events.js'
import { PROOF_RETRY_EVENTS } from '../chain/events.js'
import { clearTreeCache } from '../claim-tree/indexer/cache.js'
import { sdkLogger } from '../runtime/log.js'
import type { SdkOperation } from '../runtime/sdk-error.js'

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
 * @param extra Operation-specific fields to merge into the failure event.
 * @returns The send result.
 */
export async function submitWithClassification<T>(
  operation: SdkOperation,
  run: () => Promise<T>,
  appId?: bigint,
  extra: Record<string, unknown> = {},
): Promise<T> {
  try {
    return await classifySubmission(operation, run, appId)
  } catch (error) {
    throwSdkError(operation, classifyChainError(error), extra)
  }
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
  operation: ProofRetryOperation,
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
    sdkLogger().debug(PROOF_RETRY_EVENTS[operation], {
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

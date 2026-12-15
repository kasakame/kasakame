import { microAlgos } from '@algorandfoundation/algokit-utils'
import type { WalletSession } from '../chain/clients.js'
import { campaignClientFor } from '../chain/clients.js'
import { fail } from '../chain/failure-log.js'
import { fetchMinimumFee } from '../chain/fees.js'
import { waitForIndexerRound } from '../chain/indexer.js'
import { vaultBoxRef } from '../chain/vault.js'
import { clearTreeCache } from '../claim-tree/indexer/cache.js'
import type { SdkError } from '../errors.js'
import { classifyError, isStaleProof } from '../errors.js'
import type { SdkRetryEntry, SdkWriteEntry } from '../operations.js'
import type { SdkSession } from '../runtime/config.js'
import { getSdkConfig } from '../runtime/config.js'
import { logEvent } from '../runtime/log.js'
import type { WriteConfirmation } from './confirmation.js'
import { confirmationFromResult } from './confirmation.js'
import { logWriteAttempt, logWriteConfirmed } from './write-log.js'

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
export async function send<T>(operation: SdkWriteEntry, run: () => Promise<T>, appId?: bigint): Promise<SubmissionResult<T>> {
  try {
    return { value: await run() }
  } catch (error) {
    return { error: classifyError(error, { operation: operation.name, ...(appId === undefined ? {} : { appId }) }) }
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
  operation: SdkWriteEntry,
  run: () => Promise<T>,
  appId?: bigint,
  extra: Record<string, unknown> = {},
): Promise<T> {
  const outcome = await send(operation, run, appId)
  if ('error' in outcome) fail(operation, outcome.error, extra)
  return outcome.value
}

/**
 * Read the session config and current minimum fee inside the write's classified scope.
 *
 * @param operation The write operation.
 * @param appId The application the write targets, when known.
 * @param extra Operation-specific fields to merge into the failure event.
 * @returns The session config and minimum fee.
 */
export async function prepareWrite(
  operation: SdkWriteEntry,
  appId?: bigint,
  extra: Record<string, unknown> = {},
): Promise<{ config: SdkSession; minFee: bigint }> {
  return submit(
    operation,
    async () => {
      const config = getSdkConfig()
      return { config, minFee: await fetchMinimumFee(config.algorand) }
    },
    appId,
    extra,
  )
}

/** Parameters shared by no-arg campaign calls that inner-call the vault. */
export interface CampaignVaultCallParams {
  args: []
  appReferences: [bigint]
  boxReferences: ReturnType<typeof vaultBoxRef>
  extraFee: ReturnType<typeof microAlgos>
}

/**
 * Submit a creator-signed no-arg campaign call that inner-calls the vault (`claim`, `abort`).
 *
 * @param operation The write operation.
 * @param appId Campaign application id.
 * @param session Wallet session holding the signer and address.
 * @param extraInners Number of inner transactions funded via `extraFee`.
 * @param call Invokes the generated campaign client method with the prepared parameters.
 * @returns The confirmed transaction ids and round.
 */
export async function submitCampaignVaultCall(
  operation: SdkWriteEntry,
  appId: bigint,
  session: WalletSession,
  extraInners: bigint,
  call: (
    client: ReturnType<typeof campaignClientFor>,
    params: CampaignVaultCallParams,
  ) => Promise<{ txIds: string[]; confirmation?: { confirmedRound?: bigint } }>,
): Promise<WriteConfirmation> {
  const started = Date.now()
  const { config, minFee } = await prepareWrite(operation, appId)
  const { algorand, vaultAppId } = config
  // Same signer registration as pledge (see cancelPledge): without it the send always throws "No signer found".
  algorand.account.setSigner(session.address, session.signer)
  const extraFee = extraInners * minFee
  logWriteAttempt(operation, { appId, sender: session.address, minFee, extraFee })
  const client = campaignClientFor(appId, session)
  const result = await submit(
    operation,
    () =>
      call(client, {
        args: [],
        appReferences: [vaultAppId],
        boxReferences: vaultBoxRef(appId),
        extraFee: microAlgos(extraFee),
      }),
    appId,
  )

  const confirmation = confirmationFromResult(result, { appId })
  if (confirmation.confirmedRound !== undefined) {
    await waitForIndexerRound(confirmation.confirmedRound)
  }
  logWriteConfirmed(operation, appId, confirmation, { sender: session.address, durationMs: Date.now() - started })
  return confirmation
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
  operation: SdkRetryEntry,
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
    const classified = classifyError(error, { operation: operation.name, appId })
    if (!isStaleProof(classified)) return { error: classified }
    logEvent(operation.events.retry, {
      appId: appId.toString(),
      ...(context.position === undefined ? {} : { position: context.position }),
      ...(context.amount === undefined ? {} : { amount: context.amount.toString() }),
      message: classified.message,
      ...(classified.txId === undefined ? {} : { txId: classified.txId }),
    })
    try {
      return { value: await attempt() }
    } catch (retryError) {
      return { error: classifyError(retryError, { operation: operation.name, appId }) }
    }
  }
}

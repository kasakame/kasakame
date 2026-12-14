import { microAlgos } from '@algorandfoundation/algokit-utils'
import { REGISTER_DEPOSIT_MICRO_ALGOS, REGISTRY_BOX_PREFIX } from '@kasakame/constants'
import { u64be } from '../chain/bytes.js'
import type { WalletSession } from '../chain/clients.js'
import { registryClientFor } from '../chain/clients.js'
import { fail } from '../chain/failure-log.js'
import { fetchMinimumFee } from '../chain/fees.js'
import { waitForIndexerCatchUpBestEffort } from '../chain/indexer.js'
import { CONTRACT_CODES } from '../codes.js'
import { REGISTER_CAMPAIGN } from '../operations.js'
import { getSdkConfig } from '../runtime/config.js'
import type { SkippedResult, WriteConfirmation } from './confirmation.js'
import { REGISTRATION_SKIP_REASONS, confirmationFromResult } from './confirmation.js'
import { send, submit } from './submit.js'
import { logWriteAttempt, logWriteConfirmed, logWriteSkipped } from './write-log.js'

/** Result of `registerCampaign`: a confirmation, or a skipped result with its reason. */
export type RegisterCampaignResult = (WriteConfirmation & { skipped?: false }) | (WriteConfirmation & SkippedResult)

/**
 * The Registry's registration box for a campaign (prefix 'r' + 8-byte big-endian app id), needed by the inner `isRegistered` check.
 *
 * @param appId The campaign application id.
 * @param registryAppId The Registry application id to declare.
 * @returns Box references for the Registry app.
 */
export function registrationBox(appId: bigint, registryAppId: bigint): { appId: bigint; name: Uint8Array }[] {
  return [{ appId: registryAppId, name: new Uint8Array([REGISTRY_BOX_PREFIX.charCodeAt(0), ...u64be(appId)]) }]
}

/**
 * Send the Registry registration group for a campaign - the registration app call plus its refundable deposit payment; the caller must be the campaign creator.
 *
 * @param appId Campaign application id.
 * @param session Wallet session holding the creator's signer and address.
 * @returns The confirmed registration group result.
 */
export async function sendRegistration(
  appId: bigint,
  session: WalletSession,
): Promise<{ txIds: string[]; confirmation?: { confirmedRound?: bigint } }> {
  const { algorand } = getSdkConfig()
  const registryClient = registryClientFor(session)
  const minFee = await fetchMinimumFee(algorand)
  logWriteAttempt(REGISTER_CAMPAIGN, { appId, sender: session.address, minFee, extraFee: 0n })
  return registryClient.send.register({
    args: {
      app: appId,
      payment: await algorand.createTransaction.payment({
        sender: session.address,
        receiver: registryClient.appAddress,
        amount: microAlgos(REGISTER_DEPOSIT_MICRO_ALGOS),
      }),
    },
    appReferences: [appId],
  })
}

/**
 * Register an existing campaign with the Registry after a failed create-time registration; safe to retry, and a no-op when no Registry is configured.
 *
 * @param appId Campaign application id.
 * @param session Wallet session holding the creator's signer and address.
 * @returns The confirmed registration; a skipped result carries `reason` and empty `txIds`.
 */
export async function registerCampaign(appId: bigint, session: WalletSession): Promise<RegisterCampaignResult> {
  const { registryAppId } = await submit(REGISTER_CAMPAIGN, () => Promise.resolve(getSdkConfig()), appId)
  if (registryAppId === 0n) {
    logWriteSkipped(REGISTER_CAMPAIGN, appId, REGISTRATION_SKIP_REASONS.noRegistry)
    return { txIds: [], appId, skipped: true, reason: REGISTRATION_SKIP_REASONS.noRegistry }
  }
  const started = Date.now()
  const outcome = await send(REGISTER_CAMPAIGN, () => sendRegistration(appId, session), appId)
  if ('error' in outcome) {
    const classified = outcome.error
    // A retry can race a registration that landed but whose confirmation was lost.
    if (classified.code !== CONTRACT_CODES.campaignAlreadyRegistered) fail(REGISTER_CAMPAIGN, classified)
    logWriteSkipped(REGISTER_CAMPAIGN, appId, REGISTRATION_SKIP_REASONS.alreadyRegistered, {
      message: classified.message,
      ...(classified.txId === undefined ? {} : { txId: classified.txId }),
    })
    return { txIds: [], appId, skipped: true, reason: REGISTRATION_SKIP_REASONS.alreadyRegistered }
  }
  const confirmation = confirmationFromResult(outcome.value, { appId })
  await waitForIndexerCatchUpBestEffort()
  logWriteConfirmed(REGISTER_CAMPAIGN, appId, confirmation, { sender: session.address, durationMs: Date.now() - started })
  return confirmation
}

import { microAlgos } from '@algorandfoundation/algokit-utils'
import { APP_ID_BYTES, REGISTER_DEPOSIT_MICRO_ALGOS, REGISTRY_BOX_PREFIX } from '@kasakame/constants'
import type { WalletSession } from '../chain/clients.js'
import { registryClientFor } from '../chain/clients.js'
import { fail } from '../chain/failure-log.js'
import { fetchMinimumFee } from '../chain/fees.js'
import { waitForIndexerCatchUpBestEffort } from '../chain/indexer.js'
import { getSdkConfig } from '../runtime/config.js'
import type { WriteConfirmation } from './confirmation.js'
import { confirmationFromResult } from './confirmation.js'
import { send } from './submit.js'
import { logWriteAttempt, logWriteConfirmed, logWriteSkipped } from './write-log.js'

/** Result of `registerCampaign`; a skipped result carries the reason nothing was sent. */
export interface RegisterCampaignResult extends WriteConfirmation {
  /** Why no registration group was sent, when skipped. */
  reason?: 'already-registered' | 'no-registry'
}

// Byte mask and uint64 width for the big-endian app-id key.
const BYTE_MASK = 0xffn
const UINT64_BYTES_BIG = 8n

/**
 * The Registry's registration box for a campaign (prefix 'r' + 8-byte big-endian app id), needed by the inner `isRegistered` check.
 *
 * @param appId The campaign application id.
 * @returns Box references for the Registry app.
 */
export function registrationBox(appId: bigint): { appId: bigint; name: Uint8Array }[] {
  let remaining = appId
  const appIdBytes = new Uint8Array(APP_ID_BYTES)
  for (let i = APP_ID_BYTES - 1; i >= 0; i--) {
    appIdBytes[i] = Number(remaining & BYTE_MASK)
    remaining >>= UINT64_BYTES_BIG
  }
  return [{ appId: getSdkConfig().registryAppId, name: new Uint8Array([REGISTRY_BOX_PREFIX.charCodeAt(0), ...appIdBytes]) }]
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
  logWriteAttempt('registerCampaign', { appId, sender: session.address, minFee, extraFee: 0n })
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
  if (getSdkConfig().registryAppId === 0n) {
    logWriteSkipped('registerCampaign', appId, 'no-registry')
    return { txIds: [], appId, skipped: true, reason: 'no-registry' }
  }
  const started = Date.now()
  const outcome = await send('registerCampaign', () => sendRegistration(appId, session), appId)
  let confirmation: RegisterCampaignResult
  if ('error' in outcome) {
    const classified = outcome.error
    // A retry can race a registration that landed but whose confirmation was lost.
    if (classified.code !== 'campaign-already-registered') fail('registerCampaign', classified)
    logWriteSkipped('registerCampaign', appId, 'already-registered', {
      message: classified.message,
      ...(classified.txId === undefined ? {} : { txId: classified.txId }),
    })
    confirmation = { txIds: [], appId, skipped: true, reason: 'already-registered' }
  } else {
    confirmation = confirmationFromResult(outcome.value, { appId })
  }
  await waitForIndexerCatchUpBestEffort()
  logWriteConfirmed('registerCampaign', appId, confirmation, { sender: session.address, durationMs: Date.now() - started })
  return confirmation
}

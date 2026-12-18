import { microAlgos } from '@algorandfoundation/algokit-utils'
import { DELETE_EXTRA_INNERS, UNREGISTER_EXTRA_INNERS } from '@kasakame/constants'
import type { WalletSession } from '../chain/clients.js'
import { campaignClientFor, registryClientFor } from '../chain/clients.js'
import { waitForIndexerCatchUpBestEffort } from '../chain/indexer.js'
import { fetchVaultConfig, vaultBoxRef } from '../chain/vault.js'
import { EVENTS } from '../events.js'
import { DELETE_CAMPAIGN } from '../operations.js'
import { logEvent } from '../runtime/log.js'
import type { WriteConfirmation } from './confirmation.js'
import { REGISTRATION_SKIP_REASONS, confirmationFromResult } from './confirmation.js'
import { prepareWrite, submit } from './submit.js'
import { logWriteAttempt, logWriteConfirmed } from './write-log.js'

/**
 * Build the Registry unregister call for the delete group.
 *
 * @param appId Campaign application id.
 * @param session Wallet session holding the signer and address.
 * @param registryAppId Registry application id; `0n` skips the step.
 * @param extraFee Extra fee for the unregister inner transactions, in microAlgos.
 * @returns The unregister call, or undefined when no Registry is bound.
 */
async function buildUnregister(appId: bigint, session: WalletSession, registryAppId: bigint, extraFee: bigint) {
  if (registryAppId === 0n) {
    logEvent(EVENTS.campaignUnregisterSkipped, { appId: appId.toString(), reason: REGISTRATION_SKIP_REASONS.noRegistry })
    return
  }
  const registryClient = registryClientFor(session, registryAppId)
  const call = await registryClient.params.unregister({
    args: { app: appId },
    sender: session.address,
    appReferences: [appId],
    extraFee: microAlgos(extraFee),
  })
  logEvent(EVENTS.campaignUnregisterRequested, {
    appId: appId.toString(),
    sender: session.address,
    registryAppId: registryAppId.toString(),
  })
  return call
}

/**
 * Build the campaign delete call for the delete group.
 *
 * @param appId Campaign application id.
 * @param session Wallet session holding the signer and address.
 * @param vaultAppId ClaimsVault application id.
 * @param extraFee Extra fee for the delete inner transactions, in microAlgos.
 * @returns The delete call.
 */
async function buildDelete(appId: bigint, session: WalletSession, vaultAppId: bigint, extraFee: bigint) {
  const client = campaignClientFor(appId, session)
  return client.params.delete.delete({
    args: [],
    sender: session.address,
    appReferences: [vaultAppId],
    boxReferences: vaultBoxRef(appId),
    extraFee: microAlgos(extraFee),
  })
}

/**
 * Delete a settled campaign (creator only): settle the vault, close the escrow, and unregister first; the vault supplies the Registry id when the session has none.
 *
 * @param appId Campaign application id.
 * @param session Wallet session holding the signer and address.
 * @returns The confirmed transaction ids, round, and app id.
 */
export async function deleteCampaign(appId: bigint, session: WalletSession): Promise<WriteConfirmation> {
  const started = Date.now()
  const { config, minFee } = await prepareWrite(DELETE_CAMPAIGN, appId)
  const { algorand, registryAppId, vaultAppId } = config
  let effectiveRegistryId = registryAppId
  let hasUnregister = registryAppId > 0n
  const failureExtra: Record<string, unknown> = { appId: appId.toString(), unregister: hasUnregister }
  const result = await submit(
    DELETE_CAMPAIGN,
    async () => {
      // The manual composer resolves signers by sender address - register the wallet signer for this address first.
      algorand.account.setSigner(session.address, session.signer)
      const composer = algorand.send.newGroup()
      effectiveRegistryId = registryAppId > 0n ? registryAppId : (await fetchVaultConfig()).registryAppId
      hasUnregister = effectiveRegistryId > 0n
      failureExtra.unregister = hasUnregister
      const unregisterExtra = hasUnregister ? UNREGISTER_EXTRA_INNERS * minFee : 0n
      const unregister = await buildUnregister(appId, session, effectiveRegistryId, unregisterExtra)
      if (unregister !== undefined) composer.addAppCallMethodCall(unregister)
      composer.addAppCallMethodCall(await buildDelete(appId, session, vaultAppId, DELETE_EXTRA_INNERS * minFee))
      logWriteAttempt(
        DELETE_CAMPAIGN,
        {
          appId,
          sender: session.address,
          minFee,
          extraFee: unregisterExtra + DELETE_EXTRA_INNERS * minFee,
        },
        { unregister: hasUnregister },
      )
      return await composer.send()
    },
    appId,
    failureExtra,
  )
  await waitForIndexerCatchUpBestEffort()
  const confirmation = confirmationFromResult(result, { appId })
  const durationMs = Date.now() - started
  if (hasUnregister) {
    logEvent(EVENTS.campaignUnregisterConfirmed, {
      appId: appId.toString(),
      sender: session.address,
      registryAppId: effectiveRegistryId.toString(),
      txIds: confirmation.txIds.slice(0, 1),
      ...(confirmation.confirmedRound === undefined ? {} : { confirmedRound: confirmation.confirmedRound.toString() }),
      durationMs,
    })
  }
  logWriteConfirmed(DELETE_CAMPAIGN, appId, confirmation, { sender: session.address, durationMs }, { unregister: hasUnregister })
  return confirmation
}

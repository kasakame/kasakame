import { microAlgos } from '@algorandfoundation/algokit-utils'
import { DELETE_EXTRA_INNERS, UNREGISTER_EXTRA_INNERS } from '@kasakame/constants'
import { getSdkConfig } from '../runtime/config.js'
import { waitForIndexerCatchUpBestEffort } from '../runtime/indexer.js'
import { sdkLogger } from '../runtime/log.js'
import type { WalletSession } from './clients.js'
import { campaignClientFor, registryClientFor } from './clients.js'
import type { WriteConfirmation } from './confirmation.js'
import { writeConfirmation } from './confirmation.js'
import { submitWithClassification } from './errors.js'
import { minimumFee } from './fees.js'
import { fetchVaultConfig, vaultBoxRef } from './vault.js'
import { logWriteAttempt, logWriteConfirmed } from './write-log.js'

/**
 * Delete a settled campaign (creator only): settle the vault, close the escrow, and unregister first; the vault supplies the Registry id when the session has none.
 *
 * @param appId Campaign application id.
 * @param session Wallet session holding the signer and address.
 * @returns The confirmed transaction ids, round, and app id.
 */
export async function deleteCampaign(appId: bigint, session: WalletSession): Promise<WriteConfirmation> {
  const { algorand, registryAppId, vaultAppId } = getSdkConfig()
  const started = Date.now()
  const minFee = await minimumFee(algorand)
  const client = campaignClientFor(appId, session)
  // The manual composer resolves signers by sender address - register the wallet signer for this address first.
  algorand.account.setSigner(session.address, session.signer)
  const composer = algorand.send.newGroup()
  const effectiveRegistryId = registryAppId > 0n ? registryAppId : (await fetchVaultConfig()).registryAppId
  const hasUnregister = effectiveRegistryId > 0n
  const unregisterExtra = hasUnregister ? UNREGISTER_EXTRA_INNERS * minFee : 0n
  if (hasUnregister) {
    const registryClient = registryClientFor(session, effectiveRegistryId)
    const unregisterCall = await registryClient.params.unregister({
      args: { app: appId },
      sender: session.address,
      appReferences: [appId],
      extraFee: microAlgos(unregisterExtra),
    })
    sdkLogger().debug('campaign.unregister.requested', {
      appId: appId.toString(),
      sender: session.address,
      registryAppId: effectiveRegistryId.toString(),
    })
    composer.addAppCallMethodCall(unregisterCall)
  } else {
    sdkLogger().debug('campaign.unregister.skipped', { appId: appId.toString(), reason: 'no-registry' })
  }
  composer.addAppCallMethodCall(
    await client.params.delete.delete({
      args: [],
      sender: session.address,
      appReferences: [vaultAppId],
      boxReferences: vaultBoxRef(appId),
      extraFee: microAlgos(DELETE_EXTRA_INNERS * minFee),
    }),
  )
  logWriteAttempt(
    'deleteCampaign',
    {
      appId,
      sender: session.address,
      minFee,
      extraFee: unregisterExtra + DELETE_EXTRA_INNERS * minFee,
    },
    { unregister: hasUnregister },
  )
  const result = await submitWithClassification('deleteCampaign', () => composer.send(), appId, { unregister: hasUnregister })
  await waitForIndexerCatchUpBestEffort()
  const confirmation = writeConfirmation(result, { appId })
  const durationMs = Date.now() - started
  if (hasUnregister) {
    sdkLogger().info('campaign.unregister.confirmed', {
      appId: appId.toString(),
      sender: session.address,
      registryAppId: effectiveRegistryId.toString(),
      txIds: confirmation.txIds.slice(0, 1),
      ...(confirmation.confirmedRound === undefined ? {} : { confirmedRound: confirmation.confirmedRound.toString() }),
      durationMs,
    })
  }
  logWriteConfirmed('deleteCampaign', appId, confirmation, { sender: session.address, durationMs }, { unregister: hasUnregister })
  return confirmation
}

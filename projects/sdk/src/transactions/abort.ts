import { microAlgos } from '@algorandfoundation/algokit-utils'
import { ABORT_EXTRA_INNERS } from '@kasakame/constants'
import type { WalletSession } from '../chain/clients.js'
import { campaignClientFor } from '../chain/clients.js'
import { waitForIndexerRound } from '../chain/indexer.js'
import { vaultBoxRef } from '../chain/vault.js'
import { ABORT_CAMPAIGN } from '../operations.js'
import type { WriteConfirmation } from './confirmation.js'
import { confirmationFromResult } from './confirmation.js'
import { prepareWrite, submit } from './submit.js'
import { logWriteAttempt, logWriteConfirmed } from './write-log.js'

/**
 * Abort an open campaign before its deadline (creator only). Marks the campaign Failed and settles the vault box so backers can refund immediately via the vault.
 *
 * @param appId Campaign application id.
 * @param session Wallet session holding the signer and address.
 * @returns The confirmed transaction ids and round.
 */
export async function abortCampaign(appId: bigint, session: WalletSession): Promise<WriteConfirmation> {
  const started = Date.now()
  const { config, minFee } = await prepareWrite(ABORT_CAMPAIGN, appId)
  const { algorand, vaultAppId } = config
  // Same signer registration as claim: without it the send throws "No signer found".
  algorand.account.setSigner(session.address, session.signer)
  const extraFee = ABORT_EXTRA_INNERS * minFee
  logWriteAttempt(ABORT_CAMPAIGN, { appId, sender: session.address, minFee, extraFee })
  const client = campaignClientFor(appId, session)
  const result = await submit(
    ABORT_CAMPAIGN,
    () =>
      client.send.abort({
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
  logWriteConfirmed(ABORT_CAMPAIGN, appId, confirmation, { sender: session.address, durationMs: Date.now() - started })
  return confirmation
}

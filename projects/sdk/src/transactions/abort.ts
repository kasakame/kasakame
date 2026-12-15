import { ABORT_EXTRA_INNERS } from '@kasakame/constants'
import type { WalletSession } from '../chain/clients.js'
import { ABORT_CAMPAIGN } from '../operations.js'
import type { WriteConfirmation } from './confirmation.js'
import { submitCampaignVaultCall } from './submit.js'

/**
 * Abort an open campaign before its deadline (creator only). Marks the campaign Failed and settles the vault box so backers can refund immediately via the vault.
 *
 * @param appId Campaign application id.
 * @param session Wallet session holding the signer and address.
 * @returns The confirmed transaction ids and round.
 */
export async function abortCampaign(appId: bigint, session: WalletSession): Promise<WriteConfirmation> {
  return submitCampaignVaultCall(ABORT_CAMPAIGN, appId, session, ABORT_EXTRA_INNERS, (client, params) => client.send.abort(params))
}

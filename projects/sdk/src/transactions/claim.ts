import { CLAIM_EXTRA_INNERS } from '@kasakame/constants'
import type { WalletSession } from '../chain/clients.js'
import { CLAIM } from '../operations.js'
import type { WriteConfirmation } from './confirmation.js'
import { submitCampaignVaultCall } from './submit.js'

/**
 * Claim the campaign funds (creator only, after deadline, goal reached). The vault pays the derived live total.
 *
 * @param appId Campaign application id.
 * @param session Wallet session holding the signer and address.
 * @returns The confirmed transaction ids and round.
 */
export async function claim(appId: bigint, session: WalletSession): Promise<WriteConfirmation> {
  return submitCampaignVaultCall(CLAIM, appId, session, CLAIM_EXTRA_INNERS, (client, params) => client.send.claim(params))
}

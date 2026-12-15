import { campaignStatus, deleteCampaign, fetchChainTimestamp } from '@kasakame/sdk'
import type { CommandContext } from './context.js'
import { announceSubmit, printConfirmation } from './shared/format.js'
import { campaignHeader, requireAppId } from './shared/lookup.js'

/**
 * Delete a campaign for its creator; backers of a failed campaign keep refunding from the vault after the deletion.
 *
 * @param context Parsed command context.
 * @returns Process exit code.
 */
export async function runDelete(context: CommandContext): Promise<number> {
  const { options } = context
  const appId = requireAppId(options, 'delete')
  const header = await campaignHeader(appId, options.network)
  if (header.deleted) {
    throw new Error(`Campaign ${appId.toString()} was already deleted`)
  }
  const status = campaignStatus(header, await fetchChainTimestamp())
  if (status === 'successful' && header.status !== 'claimed') {
    throw new Error(`Campaign ${appId.toString()} reached its goal; claim it before deleting`)
  }
  if (status === 'open' && header.raisedMicroAlgos > 0n) {
    throw new Error(`Campaign ${appId.toString()} is still open with live pledges; abort it, cancel them, or wait for the deadline`)
  }

  const { wallet } = await context.session()
  if (header.creator !== wallet.address) {
    throw new Error(`Campaign ${appId.toString()} was created by ${header.creator}; only the creator can delete it`)
  }
  if (options.dryRun) {
    console.log(`Would delete campaign ${appId.toString()} as ${wallet.address}.`)
    console.log('Dry run: nothing submitted.')
    return 0
  }

  announceSubmit(options, `delete campaign ${appId.toString()}`)
  const started = Date.now()
  const confirmation = await deleteCampaign(appId, wallet)
  console.log(`Deleted campaign ${appId.toString()}.`)
  printConfirmation(confirmation, options, Date.now() - started)
  if (status === 'failed' && header.raisedMicroAlgos > 0n) {
    console.log('Backers keep refunding from the vault until the refund window closes.')
  }
  console.log("The campaign's schema MBR and any Registry registration deposit are back in your account.")
  return 0
}

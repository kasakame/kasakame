import { abortCampaign, fetchChainTimestamp } from '@kasakame/sdk'
import type { CommandContext } from './context.js'
import { announceSubmit, printConfirmation } from './shared/format.js'
import { campaignHeader, requireAppId } from './shared/lookup.js'

/**
 * Abort an open campaign before its deadline for its creator; non-creators and closed campaigns are rejected before submission.
 *
 * @param context Parsed command context.
 * @returns Process exit code.
 */
export async function runAbort(context: CommandContext): Promise<number> {
  const { options } = context
  const appId = requireAppId(options, 'abort')
  const header = await campaignHeader(appId, options.network)
  if (header.deleted) {
    throw new Error(`Campaign ${appId.toString()} has already been deleted`)
  }
  if (header.status !== 'open') {
    throw new Error(`Campaign ${appId.toString()} is not open`)
  }
  const now = await fetchChainTimestamp()
  if (now >= header.deadlineSeconds) {
    throw new Error(`Campaign ${appId.toString()} has already passed its deadline`)
  }

  const { wallet } = await context.session()
  if (header.creator !== wallet.address) {
    throw new Error(`Campaign ${appId.toString()} was created by ${header.creator}; only the creator can abort`)
  }
  if (options.dryRun) {
    console.log(`Would abort campaign ${appId.toString()} as ${wallet.address}.`)
    console.log('Dry run: nothing submitted.')
    return 0
  }

  announceSubmit(options, `abort campaign ${appId.toString()}`)
  const started = Date.now()
  const confirmation = await abortCampaign(appId, wallet)
  console.log(`Aborted campaign ${appId.toString()}; backers can now refund via the vault.`)
  printConfirmation(confirmation, options, Date.now() - started)
  return 0
}

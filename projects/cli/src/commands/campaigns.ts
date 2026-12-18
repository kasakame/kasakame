import { SdkError } from '@kasakame/sdk'
import type { CommandContext } from './context.js'
import { cliErrorMessage } from './shared/error-messages.js'
import { campaignAction, describeStatus, formatAlgo, formatDeadline, printTable, progress } from './shared/format.js'
import { listCampaignEntries, printSkippedCampaignsNote, readAddress } from './shared/lookup.js'

/**
 * List the campaigns the address created and the action each one allows now.
 *
 * @param context Parsed command context.
 * @returns Process exit code.
 */
export async function runCampaigns(context: CommandContext): Promise<number> {
  const { options } = context
  const { address, actionable } = await readAddress(options)
  const readOnly = !actionable
  progress(`Searching ${options.network} for campaigns created by ${address}…`)

  const headers = ['app id', 'title', 'status', 'raised / goal', 'deadline']
  if (!readOnly) headers.push('action')

  let rows: string[][]
  let failedCount: number
  try {
    const listed = await listCampaignEntries()
    ;({ failedCount } = listed)
    rows = listed.entries
      .filter(({ header }) => header.creator === address)
      .map(({ header, status }) => {
        const row = [
          header.id.toString(),
          header.title,
          describeStatus(header, status, listed.nowSeconds),
          `${formatAlgo(header.raisedMicroAlgos)} / ${formatAlgo(header.goalMicroAlgos)} ALGO${
            header.hardCapMicroAlgos === undefined ? '' : ` (cap ${formatAlgo(header.hardCapMicroAlgos)})`
          }`,
          formatDeadline(header.deadlineSeconds),
        ]
        if (!readOnly) row.push(campaignAction(header, status))
        return row
      })
  } catch (error) {
    if (error instanceof SdkError) throw error
    throw Object.assign(new Error(`Could not read campaigns from the indexer: ${cliErrorMessage(error, 'campaigns')}`), { cause: error })
  }

  printTable(
    `Campaigns created by ${address} on ${options.network}`,
    `No campaigns created by ${address} on ${options.network}.`,
    headers,
    rows,
    readOnly ? "Read-only view; claim, abort, and delete need the creator's wallet." : undefined,
  )
  printSkippedCampaignsNote(failedCount)
  return 0
}

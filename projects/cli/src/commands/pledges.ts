import type { BackerLeaf, CampaignHeader, CampaignStatus } from '@kasakame/sdk'
import { fetchMyLeaves } from '@kasakame/sdk'
import type { CommandContext } from './context.js'
import { cliErrorMessage } from './shared/error-messages.js'
import { describeStatus, formatAlgo, formatDeadline, pledgeAction, printTable, progress } from './shared/format.js'
import type { CampaignEntry } from './shared/lookup.js'
import { listCampaignEntries, printSkippedCampaignsNote, readAddress } from './shared/lookup.js'

/**
 * List the address's live pledges and the action each campaign allows now.
 *
 * @param context Parsed command context.
 * @returns Process exit code.
 */
export async function runPledges(context: CommandContext): Promise<number> {
  const { options } = context
  const address = await readAddress(options)
  const readOnly = options.address !== undefined
  progress(`Searching ${options.network} for live pledges by ${address}…`)

  let result: { rows: string[][]; multiple: boolean }
  let failedCount: number
  try {
    const listed = await listCampaignEntries()
    ;({ failedCount } = listed)
    result = await pledgeRows(listed.entries, address, readOnly)
  } catch (error) {
    throw Object.assign(new Error(`Could not read pledges from the indexer: ${cliErrorMessage(error, 'pledges')}`), { cause: error })
  }

  const headers = ['app id', 'title', 'status', 'deadline', 'pledge', 'amount']
  if (!readOnly) headers.push('action')

  printTable(
    `Live pledges by ${address} on ${options.network}`,
    `No live pledges by ${address} on ${options.network}.`,
    headers,
    result.rows,
    readOnly ? "Read-only view; withdraw and refund need the pledge owner's wallet." : undefined,
  )
  if (!readOnly && result.multiple) {
    console.log('Use --all to act on every pledge.')
  }
  printSkippedCampaignsNote(failedCount)
  return 0
}

async function pledgeRows(entries: CampaignEntry[], address: string, readOnly: boolean): Promise<{ rows: string[][]; multiple: boolean }> {
  const rows: string[][] = []
  let multiple = false
  for (const { header, status } of entries) {
    const leaves = await fetchMyLeaves(header.id, address)
    if (leaves.length === 0) continue
    if (!readOnly && leaves.length > 1) multiple = true

    for (const leaf of leaves) {
      rows.push(pledgeRow(header, status, leaf, !readOnly, leaves.length > 1))
    }
  }
  return { rows, multiple }
}

function pledgeRow(header: CampaignHeader, status: CampaignStatus, leaf: BackerLeaf, actionable: boolean, multiple: boolean): string[] {
  const row = [
    header.id.toString(),
    header.title,
    describeStatus(header, status),
    formatDeadline(header.deadlineSeconds),
    String(leaf.position),
    `${formatAlgo(leaf.amount)} ALGO`,
  ]
  if (actionable) {
    const action = pledgeAction(header, status)
    const selected = multiple && (action === 'withdraw' || action === 'refund') ? `${action} --pledge ${String(leaf.position)}` : action
    row.push(selected)
  }
  return row
}

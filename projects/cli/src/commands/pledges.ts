import type { BackerLeaf, CampaignHeader, CampaignStatus } from '@kasakame/sdk'
import { fetchMyLeaves, fetchVaultConfig } from '@kasakame/sdk'
import { logCli } from '../log.js'
import type { CommandContext } from './context.js'
import { cliErrorMessage } from './shared/error-messages.js'
import type { RefundState } from './shared/format.js'
import { describeStatus, formatAlgo, formatDeadline, pledgeAction, printTable, progress } from './shared/format.js'
import type { CampaignEntry } from './shared/lookup.js'
import { listCampaignEntries, printSkippedCampaignsNote, readAddress } from './shared/lookup.js'
import { readRefundState } from './shared/vault.js'

/**
 * List the address's live pledges and the action each campaign allows now.
 *
 * @param context Parsed command context.
 * @returns Process exit code.
 */
export async function runPledges(context: CommandContext): Promise<number> {
  const { options } = context
  const { address, actionable } = await readAddress(options)
  const readOnly = !actionable
  progress(`Searching ${options.network} for live pledges by ${address}…`)

  let result: { rows: string[][]; multiple: boolean; failed: number }
  let failedCount: number
  let allLeafReadsFailed: boolean
  try {
    const listed = await listCampaignEntries()
    const refundWindow =
      !readOnly && listed.entries.some(({ status }) => status === 'failed') ? (await fetchVaultConfig()).window : undefined
    result = await pledgeRows(listed.entries, address, readOnly, listed.nowSeconds, refundWindow)
    failedCount = listed.failedCount + result.failed
    allLeafReadsFailed = listed.entries.length > 0 && result.failed === listed.entries.length
  } catch (error) {
    throw Object.assign(new Error(`Could not read pledges from the indexer: ${cliErrorMessage(error, 'pledges')}`), { cause: error })
  }

  const headers = ['app id', 'title', 'status', 'deadline', 'pledge', 'amount']
  if (!readOnly) headers.push('action')

  printTable(
    `Live pledges by ${address} on ${options.network}`,
    allLeafReadsFailed
      ? `Could not read live pledges by ${address} on ${options.network}.`
      : `No live pledges by ${address} on ${options.network}.`,
    headers,
    result.rows,
    readOnly ? "Read-only view; withdraw and refund need the pledge owner's wallet." : undefined,
  )
  if (!readOnly && result.multiple) {
    console.log('Use --all to act on every pledge.')
  }
  printSkippedCampaignsNote(failedCount)
  return allLeafReadsFailed ? 1 : 0
}

async function pledgeRows(
  entries: CampaignEntry[],
  address: string,
  readOnly: boolean,
  nowSeconds: bigint,
  refundWindow: bigint | undefined,
): Promise<{ rows: string[][]; multiple: boolean; failed: number }> {
  const rows: string[][] = []
  let multiple = false
  let failed = 0
  for (const { header, status } of entries) {
    let leaves: BackerLeaf[]
    try {
      leaves = await fetchMyLeaves(header.id, address)
    } catch (error) {
      failed += 1
      logCli('warn', 'campaign.read.failed', { appId: header.id.toString(), error })
      continue
    }
    if (leaves.length === 0) continue
    if (!readOnly && leaves.length > 1) multiple = true

    const refund: RefundState =
      !readOnly && status === 'failed' && refundWindow !== undefined
        ? await readRefundState(header.id, nowSeconds, refundWindow)
        : 'available'
    for (const leaf of leaves) {
      rows.push(
        pledgeRow({
          header,
          status,
          leaf,
          actionable: !readOnly,
          multiple: leaves.length > 1,
          refund,
        }),
      )
    }
  }
  return { rows, multiple, failed }
}

interface PledgeRow {
  header: CampaignHeader
  status: CampaignStatus
  leaf: BackerLeaf
  actionable: boolean
  multiple: boolean
  refund: RefundState
}

function pledgeRow({ header, status, leaf, actionable, multiple, refund }: PledgeRow): string[] {
  const row = [
    header.id.toString(),
    header.title,
    describeStatus(header, status),
    formatDeadline(header.deadlineSeconds),
    String(leaf.position),
    `${formatAlgo(leaf.amount)} ALGO`,
  ]
  if (actionable) {
    const action = pledgeAction(header, status, refund)
    const selected = multiple && (action === 'withdraw' || action === 'refund') ? `${action} --pledge ${String(leaf.position)}` : action
    row.push(selected)
  }
  return row
}

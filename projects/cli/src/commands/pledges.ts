import type { BackerLeaf, CampaignHeader, CampaignStatus } from '@kasakame/sdk'
import { fetchMyLeaves, fetchVaultConfig, SdkError } from '@kasakame/sdk'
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
  let allCampaignReadsFailed: boolean
  try {
    const listed = await listCampaignEntries()
    result = await pledgeRows(listed.entries, address, readOnly, listed.nowSeconds)
    failedCount = listed.failedCount + result.failed
    allCampaignReadsFailed = listed.entries.length > 0 && result.failed === listed.entries.length
  } catch (error) {
    if (error instanceof SdkError) throw error
    throw Object.assign(new Error(`Could not read pledges from the indexer: ${cliErrorMessage(error, 'pledges')}`), { cause: error })
  }

  const headers = ['app id', 'title', 'status', 'deadline', 'pledge', 'amount']
  if (!readOnly) headers.push('action')

  printTable(
    `Live pledges by ${address} on ${options.network}`,
    allCampaignReadsFailed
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
  return allCampaignReadsFailed ? 1 : 0
}

async function pledgeRows(
  entries: CampaignEntry[],
  address: string,
  readOnly: boolean,
  nowSeconds: bigint,
): Promise<{ rows: string[][]; multiple: boolean; failed: number }> {
  const rows: string[][] = []
  let multiple = false
  let failed = 0
  let windowPromise: Promise<bigint> | undefined
  const getWindow = (): Promise<bigint> => (windowPromise ??= fetchVaultConfig().then((config) => config.window))
  for (const entry of entries) {
    const context = await readPledgeContext(entry, address, readOnly, nowSeconds, getWindow)
    if (context === undefined) {
      failed += 1
      continue
    }
    if (context.leaves.length === 0) continue
    if (!readOnly && context.leaves.length > 1) multiple = true
    for (const leaf of context.leaves) {
      rows.push(
        pledgeRow({
          header: entry.header,
          status: entry.status,
          leaf,
          actionable: !readOnly,
          multiple: context.leaves.length > 1,
          refund: context.refund,
        }),
      )
    }
  }
  return { rows, multiple, failed }
}

interface PledgeContext {
  leaves: BackerLeaf[]
  refund: RefundState
}

async function readPledgeContext(
  entry: CampaignEntry,
  address: string,
  readOnly: boolean,
  nowSeconds: bigint,
  getWindow: () => Promise<bigint>,
): Promise<PledgeContext | undefined> {
  let leaves: BackerLeaf[]
  try {
    leaves = await fetchMyLeaves(entry.header.id, address)
  } catch (error) {
    logCampaignReadFailure(entry.header.id, error)
    return undefined
  }
  if (leaves.length === 0) return { leaves, refund: 'available' }
  if (readOnly || entry.status !== 'failed') return { leaves, refund: 'available' }
  try {
    return {
      leaves,
      refund: await readRefundState(entry.header.id, nowSeconds, entry.header.deadlineSeconds, getWindow),
    }
  } catch (error) {
    logCampaignReadFailure(entry.header.id, error)
    return undefined
  }
}

function logCampaignReadFailure(appId: bigint, error: unknown): void {
  logCli('warn', 'campaign.read.failed', { appId: appId.toString(), error })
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

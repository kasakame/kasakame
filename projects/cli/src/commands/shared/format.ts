import { MICRO_ALGOS_PER_ALGO } from '@kasakame/constants'
import type { CampaignHeader, CampaignStatus, WriteConfirmation } from '@kasakame/sdk'
import type { CliOptions } from '../../options.js'

// ISO-8601 slice positions for `YYYY-MM-DD HH:MM`, and ALGO's six decimals.
const MILLIS_PER_SECOND = 1000
const ISO_DATE_END = 10
const ISO_TIME_START = 11
const ISO_MINUTE_END = 16
const ALGO_DECIMALS = 6

/** Refund availability for a failed campaign. */
export type RefundState = 'available' | 'missing' | 'settle-open' | 'window-closed'

/**
 * Status label for a campaign table row.
 *
 * @param header The campaign header.
 * @param status The derived campaign status.
 * @param nowSeconds Optional chain timestamp used to label scheduled pre-start campaigns.
 * @returns The display label.
 */
export function describeStatus(header: CampaignHeader, status: CampaignStatus, nowSeconds?: bigint): string {
  if (
    !header.deleted &&
    status === 'open' &&
    nowSeconds !== undefined &&
    header.startsAtSeconds !== undefined &&
    header.startsAtSeconds > nowSeconds
  ) {
    return `scheduled (${formatDeadline(header.startsAtSeconds)})`
  }
  const base = header.status === 'claimed' ? 'successful (claimed)' : status
  return header.deleted ? `${base}, deleted` : base
}

/**
 * Action a backer can take on a campaign from the pledge table.
 *
 * @param header The campaign header.
 * @param status The derived campaign status.
 * @param refund Whether the vault can still pay refunds.
 * @returns The action label.
 */
export function pledgeAction(header: CampaignHeader, status: CampaignStatus, refund: RefundState): string {
  if (status === 'successful') return '-'
  if (header.deleted && status === 'open') return 'window closed'
  if (status === 'open') return 'withdraw'
  if (refund === 'missing') return 'no vault box'
  if (refund === 'settle-open') return 'settle-open'
  if (refund === 'window-closed') return 'window closed'
  return 'refund'
}

/**
 * Action a creator can take on a campaign from the campaign table.
 *
 * @param header The campaign header.
 * @param status The derived campaign status.
 * @returns The action label.
 */
export function campaignAction(header: CampaignHeader, status: CampaignStatus): string {
  if (header.deleted) return '-'
  if (header.status === 'claimed' || status === 'failed') return 'delete'
  if (status === 'successful') return 'claim'
  return header.raisedMicroAlgos === 0n ? 'delete' : 'abort'
}

/**
 * Print a two-space separated table, or a message when there are no rows.
 *
 * @param title Table title.
 * @param empty Message printed when the table has no rows.
 * @param headers Column headers.
 * @param rows Row cells.
 * @param note Optional line printed under the title.
 */
export function printTable(title: string, empty: string, headers: string[], rows: string[][], note?: string): void {
  if (rows.length === 0) {
    console.log(empty)
    return
  }
  const widths = headers.map((header, index) => Math.max(header.length, ...rows.map((row) => row[index]?.length ?? 0)))
  const render = (cells: string[]): string =>
    cells
      .map((cell, index) => (index === cells.length - 1 ? cell : cell.padEnd(widths[index] ?? 0)))
      .join('  ')
      .trimEnd()

  console.log(`${title}:`)
  if (note !== undefined) console.log(note)
  console.log(render(headers))
  for (const row of rows) console.log(render(row))
}

/**
 * Format a UNIX timestamp as an ISO-like UTC minute.
 *
 * @param seconds UNIX timestamp in seconds.
 * @returns The formatted deadline.
 */
export function formatDeadline(seconds: bigint): string {
  const date = new Date(Number(seconds) * MILLIS_PER_SECOND)
  if (Number.isNaN(date.getTime())) return 'out of range'
  const iso = date.toISOString()
  return `${iso.slice(0, ISO_DATE_END)} ${iso.slice(ISO_TIME_START, ISO_MINUTE_END)} UTC`
}

/**
 * Write a progress line to stderr.
 *
 * @param message The line to write.
 */
export function progress(message: string): void {
  console.error(message)
}

/**
 * Announce the pending submission in the signer's wording.
 *
 * @param options Parsed CLI options.
 * @param phrase What is being submitted.
 */
export function announceSubmit(options: CliOptions, phrase: string): void {
  progress(options.signer === 'wallet' ? `Waiting for wallet approval: ${phrase}…` : `Submitting: ${phrase}…`)
}

function printConfirmationDetail(confirmation: WriteConfirmation, durationMs?: number): void {
  const parts = [`txCount=${String(confirmation.txIds.length)}`]
  if (confirmation.confirmedRound !== undefined) parts.push(`round=${confirmation.confirmedRound.toString()}`)
  if (confirmation.appId !== undefined) parts.push(`appId=${confirmation.appId.toString()}`)
  if (confirmation.position !== undefined) parts.push(`position=${String(confirmation.position)}`)
  if (confirmation.amount !== undefined) parts.push(`amount=${formatAlgo(confirmation.amount)} ALGO`)
  if (durationMs !== undefined) parts.push(`durationMs=${String(durationMs)}`)
  console.error(`[detail] confirmation: ${parts.join(' ')}`)
  for (const [index, id] of confirmation.txIds.entries()) {
    console.error(`[detail] tx[${String(index)}]: ${id}`)
  }
}

/**
 * Print the round and transaction of a confirmed write, plus full group detail to stderr at debug level.
 *
 * @param confirmation The SDK confirmation.
 * @param options Active CLI network and optional log level.
 * @param durationMs Elapsed milliseconds for the write, when measured.
 */
export function printConfirmation(
  confirmation: WriteConfirmation,
  options: Pick<CliOptions, 'network' | 'logLevel'>,
  durationMs?: number,
): void {
  if (confirmation.confirmedRound !== undefined) {
    console.log(`Confirmed in round ${confirmation.confirmedRound.toString()}.`)
  }
  const [txId] = confirmation.txIds
  if (txId !== undefined) {
    console.log(`Transaction: ${txId}`)
    if (options.network !== 'custom') {
      console.log(`Explorer: https://lora.algokit.io/${options.network}/tx/${txId}`)
    }
  }
  if (options.logLevel === 'debug') {
    printConfirmationDetail(confirmation, durationMs)
  }
}

/**
 * Pluralize a pledge count.
 *
 * @param count Number of pledges.
 * @returns The count phrase.
 */
export function pledges(count: number): string {
  return `${String(count)} pledge${count === 1 ? '' : 's'}`
}

/**
 * Format microAlgos as an ALGO amount without trailing zeroes.
 *
 * @param microAlgos Amount in microAlgos.
 * @returns The ALGO amount.
 */
export function formatAlgo(microAlgos: bigint): string {
  const fraction = (microAlgos % MICRO_ALGOS_PER_ALGO).toString().padStart(ALGO_DECIMALS, '0').replace(/0+$/u, '')
  const whole = (microAlgos / MICRO_ALGOS_PER_ALGO).toString()
  return fraction === '' ? whole : `${whole}.${fraction}`
}

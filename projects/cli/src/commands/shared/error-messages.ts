import type { SdkErrorCode } from '@kasakame/sdk'
import { classifyError, CONTRACT_CODES, isCreatorOnlyErrorCode, SdkError, SESSION_CODES, STATE_CODES, WALLET_CODES } from '@kasakame/sdk'
import type { CliOptions, CommandName } from '../../options.js'

export const FINAL_DAY_GOAL_MESSAGE = 'That withdrawal would drop the campaign below its goal in the final day.'

const CODE_MESSAGES: Readonly<Partial<Record<SdkErrorCode, string>>> = {
  [CONTRACT_CODES.campaignIsNotOpen]: 'The campaign is no longer open.',
  [CONTRACT_CODES.campaignIsNotRefundable]: 'The campaign is not refundable.',
  [CONTRACT_CODES.pledgingIsClosed]: 'Pledging is closed for the campaign.',
  [CONTRACT_CODES.goalNotReached]: 'The campaign has not reached its goal.',
  [CONTRACT_CODES.goalWasReached]: 'The campaign reached its goal; there is nothing to refund.',
  [CONTRACT_CODES.goalWasReachedNoRefunds]: 'The campaign reached its goal; there is nothing to refund.',
  [CONTRACT_CODES.deadlineHasNotPassed]: 'The deadline has not passed yet.',
  [CONTRACT_CODES.deadlineHasPassed]: 'The deadline has already passed.',
  [CONTRACT_CODES.refundWindowClosed]: 'The refund window has closed.',
  [CONTRACT_CODES.refundWindowStillOpen]: 'The refund window is still open.',
  [CONTRACT_CODES.campaignReachedMaximumSize]: 'The campaign is full and cannot accept more pledges.',
  [CONTRACT_CODES.pledgeExceedsHardCap]: 'That pledge would exceed the campaign hard cap.',
  [CONTRACT_CODES.cancelWouldDropBelowGoalInTheFinalDay]: FINAL_DAY_GOAL_MESSAGE,
  [CONTRACT_CODES.campaignAlreadyRegistered]: 'The campaign is already registered.',
  [CONTRACT_CODES.campaignNotRegistered]: 'The campaign is not registered with the official registry.',
  [CONTRACT_CODES.notAnOfficialKasakameCampaign]: 'The campaign is not registered with the official registry.',
  [CONTRACT_CODES.campaignIsStillLive]: 'The campaign is still live.',
  [CONTRACT_CODES.alreadyClaimed]: 'The campaign has already been claimed.',
  [CONTRACT_CODES.campaignAlreadyClaimed]: 'The campaign has already been claimed.',
  [CONTRACT_CODES.checkGlobalstateExists]: 'The campaign no longer exists.',
  [CONTRACT_CODES.unknownPosition]: 'That pledge is no longer part of the campaign.',
  [CONTRACT_CODES.cannotDeleteACampaignWithLivePledges]: 'The campaign still has live pledges, so it cannot be deleted.',
  [CONTRACT_CODES.campaignNotClaimed]: 'The campaign vault box is not claimed.',
  [CONTRACT_CODES.campaignBalanceOutstanding]: 'The campaign balance is still outstanding.',
  [CONTRACT_CODES.campaignIsNotFailed]: 'The campaign is not settled as failed.',
  [CONTRACT_CODES.campaignVaultMismatch]: 'The campaign belongs to a different vault.',
  [CONTRACT_CODES.unknownCampaign]: 'The campaign has no vault box.',
  [CONTRACT_CODES.insufficientCampaignBalance]: 'The campaign balance is too low for that action.',
  [CONTRACT_CODES.staleOrForgedFrontier]: 'Another pledge or refund landed first. Retry the command.',
  [CONTRACT_CODES.proofDoesNotMatchRoot]: 'Another pledge or refund landed first. Retry the command.',
  [STATE_CODES.missingRegistry]: 'The vault has no registry configured.',
  [STATE_CODES.missingRefundWindow]: 'The vault has no refund window configured.',
  [STATE_CODES.missingSweepTarget]: 'The vault has no sweep target configured.',
  [STATE_CODES.invalidBox]: 'The campaign vault box data is invalid.',
  [WALLET_CODES.rejected]: 'Transaction rejected in the wallet.',
  [WALLET_CODES.dismissed]: 'Transaction cancelled.',
  [SESSION_CODES.disconnected]: 'The wallet disconnected. Run `kasakame login` again.',
}

const CHAIN_DETAIL_PATTERN = /logic eval error|TransactionPool|ApprovalProgram|pc=|trace/iu

/**
 * User-facing CLI copy for a classified SDK code, when one is mapped.
 *
 * @param code The SDK code.
 * @returns The mapped copy, or undefined when the code has no dedicated message.
 */
export function codeMessage(code: SdkErrorCode | undefined): string | undefined {
  return code === undefined ? undefined : CODE_MESSAGES[code]
}

/**
 * User-facing CLI message for a failure; raw chain traces stay out of normal output.
 *
 * @param error The caught failure.
 * @param command The command that failed, when parsed.
 * @param appId The campaign id, when known.
 * @returns A short message for stderr.
 */
export function cliErrorMessage(error: unknown, command?: CommandName, appId?: bigint): string {
  if (error instanceof SdkError) return sdkMessage(error, command, appId)
  if (!(error instanceof Error)) return fallback(command)
  const classified = classifyError(error)
  const walletFailure = classified.type === 'wallet' || classified.type === 'session'
  if (!walletFailure && !CHAIN_DETAIL_PATTERN.test(error.message)) return error.message
  return sdkMessage(classified, command, appId)
}

function sdkMessage(error: SdkError, command: CommandName | undefined, appId: bigint | undefined): string {
  const copy = codeMessage(error.code)
  if (copy !== undefined) return copy
  if (isCreatorOnlyErrorCode(error.code)) return 'Only the campaign creator can do that.'
  return typeMessage(error, command, appId)
}

function typeMessage(error: SdkError, command: CommandName | undefined, appId: bigint | undefined): string {
  switch (error.type) {
    case 'wallet':
      return 'Transaction rejected in the wallet.'
    case 'session':
      return 'Wallet session expired. Run `kasakame login` again.'
    case 'lookup':
      return appId === undefined
        ? 'The campaign was not found. It may have been deleted.'
        : `Campaign ${appId.toString()} was not found. It may have been deleted.`
    case 'network':
      return 'Could not reach the chain. Check your connection and try again.'
    case 'registry':
      return 'This CLI does not match the campaign registry. Update kasakame and retry.'
    case 'validation':
      return error.message
    case 'contract':
    case 'state':
    case 'unknown':
      return fallback(command)
  }
}

function fallback(command: CommandName | undefined): string {
  switch (command) {
    case 'refund':
      return 'Could not refund the pledges. Please try again.'
    case 'withdraw':
      return 'Could not withdraw the pledges. Please try again.'
    case 'claim':
      return 'Could not claim the campaign. Please try again.'
    case 'abort':
      return 'Could not abort the campaign. Please try again.'
    case 'delete':
      return 'Could not delete the campaign. Please try again.'
    case 'settle-open':
      return 'Could not settle the campaign. Please try again.'
    case 'finalize':
      return 'Could not finalize the campaign. Please try again.'
    case 'release-claimed':
      return 'Could not release the campaign vault box. Please try again.'
    case 'pledges':
      return 'Could not read pledges from the indexer. Check your connection and try again.'
    case 'campaigns':
      return 'Could not read campaigns from the indexer. Check your connection and try again.'
    case 'login':
      return 'Could not connect the wallet. Please try again.'
    case 'whoami':
      return 'Could not read the wallet session. Please try again.'
    case 'logout':
      return 'Could not disconnect the wallet. Please try again.'
    default:
      return 'Command failed. Please try again.'
  }
}

const DETAIL_PREFIX = '[detail]'

function sdkMetadata(error: SdkError): string {
  const parts = [`type=${error.type}`]
  if (error.code !== undefined) parts.push(`code=${error.code}`)
  if (error.operation !== undefined) parts.push(`operation=${error.operation}`)
  if (error.appId !== undefined) parts.push(`appId=${error.appId.toString()}`)
  if (error.txId !== undefined) parts.push(`txId=${error.txId}`)
  if (error.pc !== undefined) parts.push(`pc=${String(error.pc)}`)
  return parts.join(' ')
}

function formatCause(cause: unknown): string {
  if (cause instanceof SdkError) return `SdkError (${sdkMetadata(cause)}): ${cause.message}`
  if (cause instanceof Error) return `${cause.name}: ${cause.message}`
  return String(cause)
}

function appendCauses(lines: string[], root: Error): void {
  const seen = new Set<unknown>([root])
  let current: unknown = root.cause
  while (current !== undefined) {
    if (seen.has(current)) {
      lines.push(`${DETAIL_PREFIX} cause: [Circular]`)
      return
    }
    seen.add(current)
    lines.push(`${DETAIL_PREFIX} cause: ${formatCause(current)}`)
    current = current instanceof Error ? current.cause : undefined
  }
}

/**
 * Format full diagnostic lines for a caught failure, prefixed with `[detail]`.
 *
 * @param error The caught failure.
 * @returns Lines to print to stderr at debug level.
 */
export function formatFailureDetail(error: unknown): string[] {
  if (!(error instanceof Error)) return [`${DETAIL_PREFIX} ${String(error)}`]
  const lines: string[] = []
  if (error instanceof SdkError) {
    lines.push(`${DETAIL_PREFIX} ${sdkMetadata(error)}`)
  }
  lines.push(`${DETAIL_PREFIX} message: ${error.message}`)
  if (error instanceof SdkError && error.trace !== undefined && error.trace.length > 0) {
    lines.push(`${DETAIL_PREFIX} trace:`)
    for (const entry of error.trace) lines.push(`${DETAIL_PREFIX}   ${entry}`)
  }
  appendCauses(lines, error)
  if (error.stack !== undefined) {
    lines.push(`${DETAIL_PREFIX} stack:`)
    for (const frame of error.stack.split('\n')) lines.push(`${DETAIL_PREFIX}   ${frame}`)
  }
  return lines
}

/**
 * Print a failure's user-facing message and, at debug level, its full diagnostic detail to stderr.
 *
 * @param prefix Leading label (e.g. `Error` or `Pledge #0 failed`).
 * @param error The caught failure.
 * @param options Optional command context and log level.
 */
export function reportFailure(prefix: string, error: unknown, options?: Pick<CliOptions, 'command' | 'appId' | 'logLevel'>): void {
  console.error(`${prefix}: ${cliErrorMessage(error, options?.command, options?.appId)}`)
  if (options?.logLevel === 'debug') {
    for (const line of formatFailureDetail(error)) console.error(line)
  }
}

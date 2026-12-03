import type { SdkErrorCode } from '@kasakame/sdk'
import { classifyChainError, SdkError } from '@kasakame/sdk'
import type { CommandName } from '../../options.js'

const CODE_MESSAGES: Readonly<Partial<Record<SdkErrorCode, string>>> = {
  'campaign-is-not-open': 'The campaign is no longer open.',
  'campaign-is-not-refundable': 'The campaign is not refundable.',
  'pledging-is-closed': 'Pledging is closed for the campaign.',
  'goal-not-reached': 'The campaign has not reached its goal.',
  'goal-was-reached': 'The campaign reached its goal; there is nothing to refund.',
  'goal-was-reached-no-refunds': 'The campaign reached its goal; there is nothing to refund.',
  'deadline-has-not-passed': 'The deadline has not passed yet.',
  'refund-window-closed': 'The refund window has closed.',
  'refund-window-still-open': 'The refund window is still open.',
  'campaign-reached-maximum-size': 'The campaign is full and cannot accept more pledges.',
  'cancel-would-drop-below-goal-in-the-final-day': 'That withdrawal would drop the campaign below its goal in the final day.',
  'campaign-already-registered': 'The campaign is already registered.',
  'campaign-not-registered': 'The campaign is not registered with the official registry.',
  'not-an-official-kasakame-campaign': 'The campaign is not registered with the official registry.',
  'campaign-is-still-live': 'The campaign is still live.',
  'already-claimed': 'The campaign has already been claimed.',
  'campaign-not-claimed': 'The campaign vault box is not claimed.',
  'campaign-balance-outstanding': 'The campaign balance is still outstanding.',
  'campaign-is-not-failed': 'The campaign is not settled as failed.',
  'campaign-vault-mismatch': 'The campaign belongs to a different vault.',
  'unknown-campaign': 'The campaign has no vault box.',
  'insufficient-campaign-balance': 'The campaign balance is too low for that action.',
  'stale-or-forged-frontier': 'Another pledge or refund landed first. Retry the command.',
  'proof-does-not-match-root': 'Another pledge or refund landed first. Retry the command.',
  'invalid-title': 'Check the campaign title.',
  'invalid-metadata': 'Check the campaign image and metadata.',
  'invalid-goal': 'Enter a goal within the allowed range.',
  'invalid-deadline': 'Choose a deadline within the allowed range.',
  'invalid-amount': 'Enter a pledge within the allowed range.',
  rejected: 'Transaction rejected in the wallet.',
  dismissed: 'Transaction cancelled.',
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
  const classified = classifyChainError(error)
  const walletFailure = classified.type === 'wallet' || classified.type === 'session'
  if (!walletFailure && !CHAIN_DETAIL_PATTERN.test(error.message)) return error.message
  return sdkMessage(classified, command, appId)
}

function sdkMessage(error: SdkError, command: CommandName | undefined, appId: bigint | undefined): string {
  const copy = codeMessage(error.code)
  if (copy !== undefined) return copy
  if (error.code?.startsWith('only-the-creator') === true || error.code?.startsWith('only-the-campaign-creator') === true) {
    return 'Only the campaign creator can do that.'
  }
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

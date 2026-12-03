/**
 * Error taxonomy: the SDK classifies wallet, session, chain, and client failures into one typed category/code.
 */

import type { SdkErrorCode, SdkErrorType } from '@kasakame/sdk'
import { classifyChainError } from '@kasakame/sdk'

export type FailedAction = 'pledge' | 'create' | 'transaction'

// Connect-flow dismissals (verified against the vendor bundles): closing the wallet popup rejects `connect()` with one of these.
const DISMISSAL_PATTERN = /closed by user|cancelled by user|modal_closed/iu

const CODE_MESSAGES: Readonly<Partial<Record<SdkErrorCode, string>>> = {
  'campaign-is-not-open': 'This campaign is no longer open.',
  'campaign-is-not-refundable': 'This campaign is not refundable.',
  'pledging-is-closed': 'Pledging is closed for this campaign.',
  'goal-not-reached': 'The campaign has not reached its goal.',
  'goal-was-reached': 'The campaign reached its goal.',
  'goal-was-reached-no-refunds': 'The campaign reached its goal; there is nothing to refund.',
  'deadline-has-not-passed': 'The deadline has not passed yet.',
  'refund-window-closed': 'The refund window has closed.',
  'refund-window-still-open': 'The refund window is still open.',
  'campaign-reached-maximum-size': "This campaign has reached its maximum size and can't accept new pledges.",
  'cancel-would-drop-below-goal-in-the-final-day': 'This withdrawal would drop the campaign below its goal in the final day.',
  'campaign-already-registered': 'This campaign is already registered.',
  'campaign-not-registered': 'This campaign is not registered with the official registry.',
  'not-an-official-kasakame-campaign': 'This campaign is not registered with the official registry.',
  'campaign-is-still-live': 'The campaign is still live.',
  'already-claimed': 'This campaign has already been claimed.',
  'stale-or-forged-frontier': 'Another pledge or refund landed first. Please try again.',
  'proof-does-not-match-root': 'Another pledge or refund landed first. Please try again.',
  'invalid-title': 'Check the campaign title.',
  'invalid-metadata': 'Check the campaign image and metadata.',
  'invalid-goal': 'Enter a goal within the allowed range.',
  'invalid-deadline': 'Choose a deadline within the allowed range.',
  'invalid-amount': 'Enter a pledge within the allowed range.',
  rejected: 'Transaction rejected in your wallet.',
  dismissed: 'Transaction cancelled.',
}

/**
 * User-facing message for a classified SDK code, when one is mapped.
 *
 * @param code The SDK code.
 * @returns The mapped copy, or undefined when the code has no dedicated message.
 */
export function codeMessage(code: SdkErrorCode | undefined): string | undefined {
  return code === undefined ? undefined : CODE_MESSAGES[code]
}

/**
 * Whether a connect-flow failure is just the user closing the wallet popup, which callers treat as a quiet no-op.
 *
 * @param error The failure from a wallet `connect()` call.
 * @returns True when no error message should be shown.
 */
export function isDismissalError(error: unknown): boolean {
  return error instanceof Error && DISMISSAL_PATTERN.test(error.message)
}

/**
 * User-facing message for a failed action; raw chain messages stay out of the UI. Session failures are handled separately (they need recovery, not words).
 *
 * @param error The caught failure.
 * @param action The action that failed.
 * @returns Message text for the UI.
 */
export function errorMessage(error: unknown, action: FailedAction): string {
  const classified = classifyChainError(error)
  const codeCopy = codeMessage(classified.code)
  if (codeCopy !== undefined) return codeCopy
  if (classified.code?.startsWith('only-the-creator') === true || classified.code?.startsWith('only-the-campaign-creator') === true) {
    return 'Only the campaign creator can do that.'
  }
  return typeMessage(classified.type, action)
}

function typeMessage(type: SdkErrorType, action: FailedAction): string {
  switch (type) {
    case 'wallet':
      return 'Transaction rejected in your wallet.'
    case 'session':
      return actionMessage(action)
    case 'lookup':
      return 'This campaign could not be found. It may have been deleted.'
    case 'network':
      return 'Could not reach the chain. Check your connection and try again.'
    case 'registry':
      return 'This app is out of date with the campaign registry. Refresh and try again.'
    case 'validation':
    case 'contract':
    case 'state':
    case 'unknown':
      return actionMessage(action)
  }
}

function actionMessage(action: FailedAction): string {
  switch (action) {
    case 'pledge':
      return 'Failed to pledge. Please try again.'
    case 'create':
      return 'Failed to create campaign. Please try again.'
    case 'transaction':
      return 'Transaction failed. Another pledge or refund may have landed first - please try again.'
  }
}

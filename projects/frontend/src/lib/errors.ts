/**
 * Error taxonomy: the SDK classifies wallet, session, chain, and client failures into one typed category/code.
 */

import type { SdkErrorCode, SdkErrorType } from '@kasakame/sdk'
import { classifyError, CONTRACT_CODES, isCreatorOnlyErrorCode, SdkError, WALLET_CODES } from '@kasakame/sdk'

export type FailedAction = 'pledge' | 'create' | 'transaction'

// Connect-flow dismissals (verified against the vendor bundles): closing the wallet popup rejects `connect()` with one of these.
const DISMISSAL_PATTERN = /closed by user|cancelled by user|modal_closed/iu

/** Wallet cancellation copy shared by sign-in and upload flows. */
export const WALLET_DISMISSAL_COPY = 'Transaction cancelled.'

/** Wallet rejection copy; sign-in signatures and action transactions read differently. */
export const WALLET_REJECTION_COPY = {
  action: 'Transaction rejected in your wallet.',
  signIn: 'Signature rejected in your wallet.',
} as const

/** Notice shown before a wallet without message signing is asked for the transaction proof. */
export const TRANSACTION_FALLBACK_NOTICE = 'This wallet cannot sign messages. Approve the sign-in transaction to continue.'

/** Copy for a wallet connected to a chain other than the one this site uses. */
export const WALLET_NETWORK_COPY = 'Your wallet is on a different network. Switch it to the network this site uses, then reconnect.'

const WRONG_NETWORK_PATTERN = /wrong network|network mismatch|different network|unsupported network/iu
// Pera adapter error types, verified against the vendor bundles; vendors can rename them without notice.
const WRONG_NETWORK_TYPES = ['NETWORK_MISMATCH', 'NETWORK_NOT_SUPPORTED']

/** Session recovery copy shared by detail, create, and upload flows. */
export const SESSION_COPY = {
  expired: 'Session expired. Try again.',
  reconnect: 'Wallet session expired. Connect your wallet again to continue.',
  reconnectManually: 'Wallet session expired. Disconnect and reconnect your wallet, then try again.',
} as const

/** Session recovery instructions for an action button. */
export interface SessionRecovery {
  message: string
  /** True when the wallet bridge is dead and should be disconnected. */
  disconnect: boolean
}

/**
 * Session recovery instructions for a button that needs a live wallet.
 *
 * @param hasWallet Whether a wallet is active.
 * @returns The message and whether to disconnect the wallet.
 */
export function sessionRecovery(hasWallet: boolean): SessionRecovery {
  return { message: hasWallet ? SESSION_COPY.reconnect : SESSION_COPY.reconnectManually, disconnect: hasWallet }
}

/** Pre-submit copy shared with the contract-code map so forms and chain rejections read the same. */
export const VALIDATION_COPY = {
  goalBelowMinimum: 'Goal must be at least 0.1 ALGO.',
  goalTooLarge: 'Goal must be 10 billion ALGO or less.',
  hardCapInvalid: 'Enter a valid Max Goal in ALGO with up to 6 decimals.',
  hardCapBelowGoal: 'Max Goal must be at least the goal.',
  hardCapTooLarge: 'Max Goal must be 10 billion ALGO or less.',
  pledgeBelowMinimum: 'Minimum pledge is 0.1 ALGO.',
  pledgeTooLarge: 'Pledge must be 10 billion ALGO or less.',
  maxGoalReached: 'This campaign has reached its Max Goal and no longer accepts pledges. Cancel and claim rules still follow the deadline.',
  titleTooLong: 'Title must be 123 bytes or fewer.',
  startTimeInvalid: 'Enter a valid start date and time.',
  startTimeTooSoon: 'Start date must be at least 5 minutes from now.',
  startTimeTooFar: 'Start date must be 90 days or less from now.',
  deadlineTooSoon: 'End date must be at least 1 day after the campaign starts.',
  deadlineTooFar: 'End date must be 180 days or less after the campaign starts.',
} as const

/** A successful value, or the user-facing failure copy. */
export type Result<T> = T | { message: string }

const CODE_MESSAGES: Readonly<Partial<Record<SdkErrorCode, string>>> = {
  [CONTRACT_CODES.campaignIsNotOpen]: 'This campaign is no longer open.',
  [CONTRACT_CODES.campaignIsNotRefundable]: 'This campaign is not refundable.',
  [CONTRACT_CODES.pledgingIsClosed]: 'Pledging is closed for this campaign.',
  [CONTRACT_CODES.goalNotReached]: 'The campaign has not reached its goal.',
  [CONTRACT_CODES.goalWasReached]: 'The campaign reached its goal.',
  [CONTRACT_CODES.goalWasReachedNoRefunds]: 'The campaign reached its goal; there is nothing to refund.',
  [CONTRACT_CODES.deadlineHasNotPassed]: 'The deadline has not passed yet.',
  [CONTRACT_CODES.refundWindowClosed]: 'The refund window has closed.',
  [CONTRACT_CODES.refundWindowStillOpen]: 'The refund window is still open.',
  [CONTRACT_CODES.campaignReachedMaximumSize]: "This campaign has reached its maximum size and can't accept new pledges.",
  [CONTRACT_CODES.pledgeExceedsHardCap]: "This pledge would exceed the campaign's max goal.",
  [CONTRACT_CODES.cancelWouldDropBelowGoalInTheFinalDay]: 'This withdrawal would drop the campaign below its goal in the final day.',
  [CONTRACT_CODES.campaignAlreadyRegistered]: 'This campaign is already set up.',
  [CONTRACT_CODES.campaignNotRegistered]: 'This campaign is not ready to accept pledges yet.',
  [CONTRACT_CODES.notAnOfficialKasakameCampaign]: 'This campaign is not ready to accept pledges yet.',
  [CONTRACT_CODES.campaignIsStillLive]: 'The campaign is still live.',
  [CONTRACT_CODES.alreadyClaimed]: 'This campaign has already been claimed.',
  [CONTRACT_CODES.campaignAlreadyClaimed]: 'This campaign has already been claimed.',
  [CONTRACT_CODES.checkGlobalstateExists]: 'This campaign no longer exists.',
  [CONTRACT_CODES.unknownPosition]: 'This pledge is no longer part of the campaign. Refresh and try again.',
  [CONTRACT_CODES.insufficientCampaignBalance]: 'The campaign does not have enough funds for this action right now.',
  [CONTRACT_CODES.staleOrForgedFrontier]: 'Another pledge or refund landed first. Please try again.',
  [CONTRACT_CODES.proofDoesNotMatchRoot]: 'Another pledge or refund landed first. Please try again.',
  [CONTRACT_CODES.creatorCannotPledgeToTheirOwnCampaign]: 'Creators cannot pledge to their own campaign.',
  [CONTRACT_CODES.goalBelowMinimum]: VALIDATION_COPY.goalBelowMinimum,
  [CONTRACT_CODES.goalTooLarge]: VALIDATION_COPY.goalTooLarge,
  [CONTRACT_CODES.hardCapBelowGoal]: VALIDATION_COPY.hardCapBelowGoal,
  [CONTRACT_CODES.hardCapTooLarge]: VALIDATION_COPY.hardCapTooLarge,
  [CONTRACT_CODES.pledgeBelowMinimum]: VALIDATION_COPY.pledgeBelowMinimum,
  [CONTRACT_CODES.pledgeTooLarge]: VALIDATION_COPY.pledgeTooLarge,
  [CONTRACT_CODES.titleMustNotBeEmpty]: 'Title must not be empty.',
  [CONTRACT_CODES.titleMustBe123BytesOrFewer]: VALIDATION_COPY.titleTooLong,
  [CONTRACT_CODES.metadataUriMustBe117BytesOrFewer]: 'Campaign details are too long.',
  [CONTRACT_CODES.startTimeMustBeInTheFuture]: VALIDATION_COPY.startTimeTooSoon,
  [CONTRACT_CODES.startTimeTooFar]: VALIDATION_COPY.startTimeTooFar,
  [CONTRACT_CODES.deadlineMustBeAtLeastOneDayOut]: VALIDATION_COPY.deadlineTooSoon,
  [CONTRACT_CODES.deadlineTooFar]: VALIDATION_COPY.deadlineTooFar,
  [CONTRACT_CODES.cannotDeleteACampaignWithLivePledges]: 'This campaign still has live pledges, so it cannot be deleted.',
  [CONTRACT_CODES.campaignBalanceOutstanding]: 'This campaign still has funds outstanding.',
  [WALLET_CODES.rejected]: WALLET_REJECTION_COPY.action,
  [WALLET_CODES.dismissed]: WALLET_DISMISSAL_COPY,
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
  return error instanceof Error && !(error instanceof SdkError) && DISMISSAL_PATTERN.test(error.message)
}

/**
 * Whether a wallet failure means the wallet is connected to another chain; wallet adapters report it as a typed code or prose.
 *
 * @param error The caught failure, possibly an `SdkError` from a write helper.
 * @returns True when the wallet is on the wrong network.
 */
export function isWrongNetworkError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  if (WRONG_NETWORK_PATTERN.test(error.message)) return true
  if (error instanceof SdkError) return hasWrongNetworkType(error.cause)
  return hasWrongNetworkType(error)
}

function hasWrongNetworkType(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false
  const data: unknown = Reflect.get(error, 'data')
  const type = typeof data === 'object' && data !== null && 'type' in data ? data.type : undefined
  return typeof type === 'string' && WRONG_NETWORK_TYPES.some((marker) => type.includes(marker))
}

/**
 * User-facing message for a failed action; raw chain messages stay out of the UI. Session failures are handled separately (they need recovery, not words).
 *
 * @param error The caught failure.
 * @param action The action that failed.
 * @returns Message text for the UI.
 */
export function errorMessage(error: unknown, action: FailedAction): string {
  if (isWrongNetworkError(error)) return WALLET_NETWORK_COPY
  const classified = classifyError(error)
  const codeCopy = codeMessage(classified.code)
  if (codeCopy !== undefined) return codeCopy
  if (isCreatorOnlyErrorCode(classified.code)) return 'Only the campaign creator can do that.'
  return typeMessage(classified.type, action)
}

function typeMessage(type: SdkErrorType, action: FailedAction): string {
  switch (type) {
    case 'wallet':
      return WALLET_REJECTION_COPY.action
    case 'session':
      return actionMessage(action)
    case 'lookup':
      return 'This campaign could not be found. It may have been deleted.'
    case 'network':
      return 'Could not reach the chain. Check your connection and try again.'
    case 'registry':
      return 'This site is out of date. Refresh the page and try again.'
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

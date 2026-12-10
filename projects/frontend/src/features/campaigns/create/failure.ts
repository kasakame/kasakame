import { classifyError } from '@kasakame/sdk'
import { errorMessage } from '../../../lib/errors'
import { logError } from '../../../lib/log'

/** Copy for a created campaign whose setup step failed. */
export const REGISTRATION_FAILURE_COPY = 'Campaign created, but setup did not finish. Resume setup to finish.'

/** Copy for a failed setup retry. */
export const RETRY_FAILURE_COPY = 'Setup still failed. Please try again.'

export interface CreateFailure {
  message: string
  /** True when the wallet bridge is dead and should be disconnected. */
  disconnect: boolean
}

/**
 * Classify a create-flow failure into user copy and the session recovery flag.
 *
 * @param error The caught failure.
 * @param hasWallet Whether a wallet is active.
 * @param fallback Optional action-specific copy.
 * @returns The message and whether to disconnect the wallet.
 */
export function createFailure(error: unknown, hasWallet: boolean, fallback?: string): CreateFailure {
  logError('create', error)
  if (classifyError(error).type !== 'session') {
    return { message: fallback ?? errorMessage(error, 'create'), disconnect: false }
  }
  return {
    message: hasWallet
      ? 'Wallet session expired. Connect your wallet again to continue.'
      : 'Wallet session expired. Disconnect and reconnect your wallet, then try again.',
    disconnect: hasWallet,
  }
}

import type { SendOperation, SkipOperation } from '../chain/events.js'
import { WRITE_REQUESTED, WRITE_SKIPPED, WRITE_SUCCESS } from '../chain/events.js'
import { getSdkLogger } from '../runtime/log.js'
import type { SdkOperation } from '../runtime/sdk-error.js'
import type { WriteConfirmation } from './confirmation.js'

/**
 * Sender and elapsed time for a completed write.
 */
export interface WriteOutcome {
  /** Address that signed the write. */
  sender: string
  /** Elapsed milliseconds from the helper entry to the confirmed send. */
  durationMs: number
}

/**
 * Context for a write that is about to be sent.
 */
export interface WriteAttempt {
  /** Application the write targets; `0n` before a create assigns one. */
  appId: bigint
  /** Address that signs the write. */
  sender: string
  /** Current minimum transaction fee in microAlgos. */
  minFee: bigint
  /** Extra fee added for inner transactions and OpUp budget, in microAlgos. */
  extraFee: bigint
  /** Leaf position for a spend. */
  position?: number
  /** Amount in microAlgos for a pledge, spend, or sweep. */
  amount?: bigint
  /** Refund path, when the helper routes by vault state. */
  route?: 'campaign' | 'vault'
}

/** Why a write sent nothing. */
export type WriteSkipReason = 'no-registry' | 'already-registered'

/**
 * Log a write that is about to be sent.
 *
 * @param operation The write operation.
 * @param attempt The attempt context.
 * @param extra Operation-specific fields to merge into the event.
 */
export function logWriteAttempt(operation: SendOperation, attempt: WriteAttempt, extra: Record<string, unknown> = {}): void {
  getSdkLogger().debug(WRITE_REQUESTED[operation], {
    appId: attempt.appId.toString(),
    sender: attempt.sender,
    ...(attempt.position === undefined ? {} : { position: attempt.position }),
    ...(attempt.amount === undefined ? {} : { amount: attempt.amount.toString() }),
    ...(attempt.route === undefined ? {} : { route: attempt.route }),
    minFee: attempt.minFee.toString(),
    extraFee: attempt.extraFee.toString(),
    ...extra,
  })
}

/**
 * Log a built group that has not been sent.
 *
 * @param operation The group builder.
 * @param appId Campaign application id.
 * @param txCount Transaction count in the built group.
 * @param extra Operation-specific fields to merge into the event.
 */
export function logWritePrepared(
  operation: 'pledgeGroup' | 'refundGroup',
  appId: bigint,
  txCount: number,
  extra: Record<string, unknown> = {},
): void {
  const event = operation === 'pledgeGroup' ? 'pledge.prepared' : 'refund.prepared'
  getSdkLogger().debug(event, { appId: appId.toString(), txCount, ...extra })
}

/**
 * Log a write that intentionally sent nothing.
 *
 * @param operation The write operation.
 * @param appId Application the write targeted.
 * @param reason Why nothing was sent.
 * @param extra Operation-specific fields to merge into the event.
 */
export function logWriteSkipped(
  operation: SkipOperation,
  appId: bigint,
  reason: WriteSkipReason,
  extra: Record<string, unknown> = {},
): void {
  getSdkLogger().debug(WRITE_SKIPPED[operation], { appId: appId.toString(), reason, ...extra })
}

/**
 * Log a confirmed write at info; a skipped confirmation is left to `logWriteSkipped`, and a non-skipped one with no tx ids warns.
 *
 * @param operation The write operation.
 * @param appId The application the write touched.
 * @param confirmation The confirmed write.
 * @param outcome The signing address and elapsed time.
 * @param extra Operation-specific fields to merge into the event.
 */
export function logWriteConfirmed(
  operation: SdkOperation,
  appId: bigint,
  confirmation: WriteConfirmation,
  outcome: WriteOutcome,
  extra: Record<string, unknown> = {},
): void {
  if (confirmation.skipped === true) return
  const event = WRITE_SUCCESS[operation]
  const context = {
    appId: appId.toString(),
    sender: outcome.sender,
    txIds: confirmation.txIds,
    ...(confirmation.confirmedRound === undefined ? {} : { confirmedRound: confirmation.confirmedRound.toString() }),
    ...(confirmation.position === undefined ? {} : { position: confirmation.position }),
    ...(confirmation.amount === undefined ? {} : { amount: confirmation.amount.toString() }),
    durationMs: outcome.durationMs,
    ...extra,
  }
  if (confirmation.txIds.length === 0) {
    getSdkLogger().warn(event, context)
    return
  }
  getSdkLogger().info(event, context)
}

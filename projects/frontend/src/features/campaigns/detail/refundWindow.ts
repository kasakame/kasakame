import { MIN_REFUND_WINDOW_SECONDS, VAULT_BOX_STATUS_FAILED_HEX } from '@kasakame/constants'
import { formatDeadline, formatDuration } from '../../../lib/format'
import { fetchVaultBoxOrUndefined, fetchVaultConfig, refundWindowEndsAt } from '../../../lib/transaction'

const VAULT_BOX_STATUS_FAILED = Number.parseInt(VAULT_BOX_STATUS_FAILED_HEX, 16)
const MINIMUM_WINDOW_SECONDS = BigInt(MIN_REFUND_WINDOW_SECONDS)

export interface WindowInfo {
  /** Refund window ends at this UNIX timestamp (seconds). */
  endsAt: bigint
  /** Configured refund window duration in seconds. */
  windowSeconds: bigint
  /** Where unclaimed residuals go after the window. */
  sweepTarget: string
}

/**
 * Describe the configured refund window, its end time, and the protocol minimum.
 *
 * @param windowInfo Refund window details.
 * @returns Notice copy shared by failed and deleted campaign views.
 */
export function refundWindowNotice(windowInfo: WindowInfo): string {
  return `Refunds are open until ${formatDeadline(windowInfo.endsAt)} (refund window: ${formatDuration(windowInfo.windowSeconds)}; protocol minimum: ${formatDuration(MINIMUM_WINDOW_SECONDS)}). After that, unclaimed funds go to ${windowInfo.sweepTarget}.`
}

/** A refund-window read: the banner data, or the failed step and its caught failure. */
export type WindowRead =
  | { value: WindowInfo | null; error: false }
  | { value: null; error: true; failure: unknown; action: 'detail-vault-box' | 'detail-vault-config' }

/** The window banner value and whether the latest read failed. */
export interface WindowState {
  info: WindowInfo | null
  error: boolean
}

/**
 * Apply a window read, keeping the last good banner when the read failed.
 *
 * @param current The existing window state.
 * @param read The latest read.
 * @returns The next window state.
 */
export function nextWindowState(current: WindowState, read: WindowRead): WindowState {
  return read.error ? { ...current, error: true } : { info: read.value, error: false }
}

/**
 * Read a campaign's refund window from the vault box and vault config.
 *
 * @param appId Campaign application id.
 * @returns The window, or the failed step and caught failure.
 */
export async function readWindowInfo(appId: bigint): Promise<WindowRead> {
  let box: Awaited<ReturnType<typeof fetchVaultBoxOrUndefined>>
  try {
    box = await fetchVaultBoxOrUndefined(appId)
  } catch (failure) {
    return { value: null, error: true, failure, action: 'detail-vault-box' }
  }
  if (box?.status !== VAULT_BOX_STATUS_FAILED || box.settledAt <= 0n) return { value: null, error: false }
  let config: Awaited<ReturnType<typeof fetchVaultConfig>>
  try {
    config = await fetchVaultConfig()
  } catch (failure) {
    return { value: null, error: true, failure, action: 'detail-vault-config' }
  }
  return {
    value: {
      endsAt: refundWindowEndsAt(box.settledAt, config.window),
      windowSeconds: config.window,
      sweepTarget: config.sweepTarget,
    },
    error: false,
  }
}

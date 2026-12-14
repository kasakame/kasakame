import { VAULT_BOX_STATUS_FAILED_HEX } from '@kasakame/constants'
import { fetchVaultBoxOrUndefined, fetchVaultConfig, refundWindowEndsAt } from '../../../lib/transaction'

const VAULT_BOX_STATUS_FAILED = Number.parseInt(VAULT_BOX_STATUS_FAILED_HEX, 16)

export interface WindowInfo {
  /** Refund window ends at this UNIX timestamp (seconds). */
  endsAt: bigint
  /** Where unclaimed residuals go after the window. */
  sweepTarget: string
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
  return { value: { endsAt: refundWindowEndsAt(box.settledAt, config.window), sweepTarget: config.sweepTarget }, error: false }
}

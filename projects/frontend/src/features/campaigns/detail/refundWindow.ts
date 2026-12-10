import { VAULT_BOX_STATUS_FAILED_HEX } from '@kasakame/constants'
import { LOOKUP_CODES, SdkError } from '@kasakame/sdk'
import { fetchVaultBox, fetchVaultConfig, refundWindowEndsAt } from '../../../lib/transaction'

const VAULT_BOX_STATUS_FAILED = Number.parseInt(VAULT_BOX_STATUS_FAILED_HEX, 16)

export interface WindowInfo {
  /** Refund window ends at this UNIX timestamp (seconds). */
  endsAt: bigint
  /** Where unclaimed residuals go after the window. */
  sweepTarget: string
}

/**
 * Read a campaign's refund window from the vault box and vault config.
 *
 * @param appId Campaign application id.
 * @returns The window, or an error flag when the read failed.
 */
export async function readWindowInfo(appId: bigint): Promise<{ value: WindowInfo | null; error: boolean }> {
  try {
    const box = await fetchVaultBox(appId)
    if (box.status !== VAULT_BOX_STATUS_FAILED || box.settledAt <= 0n) return { value: null, error: false }
    const config = await fetchVaultConfig().catch(() => null)
    if (config === null) return { value: null, error: true }
    return { value: { endsAt: refundWindowEndsAt(box.settledAt, config.window), sweepTarget: config.sweepTarget }, error: false }
  } catch (readError) {
    if (readError instanceof SdkError && readError.code === LOOKUP_CODES.vaultBoxMissing) return { value: null, error: false }
    return { value: null, error: true }
  }
}

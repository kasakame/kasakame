import { VAULT_BOX_STATUS_CLAIMED_HEX, VAULT_BOX_STATUS_FAILED_HEX, VAULT_BOX_STATUS_OPEN_HEX } from '@kasakame/constants'
import type { VaultBoxView, WalletSession, WriteConfirmation } from '@kasakame/sdk'
import { LOOKUP_CODES, SdkError, fetchVaultBox, refundWindowEndsAt } from '@kasakame/sdk'
import type { CommandContext } from '../context.js'
import type { RefundState } from './format.js'
import { announceSubmit, printConfirmation } from './format.js'

export const VAULT_BOX_STATUS_OPEN = Number.parseInt(VAULT_BOX_STATUS_OPEN_HEX, 16)
export const VAULT_BOX_STATUS_FAILED = Number.parseInt(VAULT_BOX_STATUS_FAILED_HEX, 16)
export const VAULT_BOX_STATUS_CLAIMED = Number.parseInt(VAULT_BOX_STATUS_CLAIMED_HEX, 16)

/**
 * Read a campaign's vault box, treating a missing box as undefined.
 *
 * @param appId Campaign application id.
 * @returns The box, or undefined when the vault has none.
 */
export async function fetchVaultBoxOrUndefined(appId: bigint): Promise<VaultBoxView | undefined> {
  try {
    return await fetchVaultBox(appId)
  } catch (error) {
    if (error instanceof SdkError && error.code === LOOKUP_CODES.vaultBoxMissing) return undefined
    throw error
  }
}

/**
 * The refund window end when it has already passed, or undefined while refunds remain open.
 *
 * @param box The campaign's vault box.
 * @param nowSeconds Current chain timestamp.
 * @param window The vault's configured refund window in seconds.
 * @returns The window end when expired, otherwise undefined.
 */
export function expiredRefundEndsAt(box: VaultBoxView, nowSeconds: bigint, window: bigint): bigint | undefined {
  if (box.status !== VAULT_BOX_STATUS_FAILED) return undefined
  const endsAt = refundWindowEndsAt(box.settledAt, window)
  return nowSeconds > endsAt ? endsAt : undefined
}

/**
 * Read a failed campaign's refund availability from its vault box and the configured window.
 *
 * @param appId Campaign application id.
 * @param nowSeconds Current chain timestamp.
 * @param window The vault's configured refund window in seconds.
 * @returns The refund availability.
 */
export async function readRefundState(appId: bigint, nowSeconds: bigint, window: bigint): Promise<RefundState> {
  const box = await fetchVaultBoxOrUndefined(appId)
  if (box === undefined) return 'missing'
  return expiredRefundEndsAt(box, nowSeconds, window) === undefined ? 'available' : 'window-closed'
}

export interface VaultWrite {
  announce: string
  plan: string
  submit: (wallet: WalletSession) => Promise<WriteConfirmation>
  report: string
}

/**
 * Run one permissionless vault write with the configured signer and print its plan or confirmation.
 *
 * @param context Parsed command context.
 * @param write The pending vault write.
 * @returns Process exit code.
 */
export async function runVaultWrite(context: CommandContext, write: VaultWrite): Promise<number> {
  const { options } = context
  if (options.dryRun) {
    console.log(write.plan)
    console.log('Dry run: nothing submitted.')
    return 0
  }

  const { wallet } = await context.session()
  announceSubmit(options, write.announce)
  const started = Date.now()
  const confirmation = await write.submit(wallet)
  console.log(write.report)
  printConfirmation(confirmation, options, Date.now() - started)
  return 0
}

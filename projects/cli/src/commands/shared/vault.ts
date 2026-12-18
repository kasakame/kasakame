import type { VaultBoxView, WalletSession, WriteConfirmation } from '@kasakame/sdk'
import { fetchVaultBoxOrUndefined, refundWindowEndsAt, VAULT_BOX_STATUS } from '@kasakame/sdk'
import type { CommandContext } from '../context.js'
import type { RefundState } from './format.js'
import { announceSubmit, printConfirmation } from './format.js'

/**
 * The refund window end when it has already passed, or undefined while refunds remain open.
 *
 * @param box The campaign's vault box.
 * @param nowSeconds Current chain timestamp.
 * @param window The vault's configured refund window in seconds.
 * @returns The window end when expired, otherwise undefined.
 */
export function expiredRefundEndsAt(box: VaultBoxView, nowSeconds: bigint, window: bigint): bigint | undefined {
  if (box.status !== VAULT_BOX_STATUS.failed) return undefined
  const endsAt = refundWindowEndsAt(box.settledAt, window)
  return nowSeconds > endsAt ? endsAt : undefined
}

/**
 * Read a failed campaign's refund availability from its vault box and the configured window.
 *
 * @param appId Campaign application id.
 * @param nowSeconds Current chain timestamp.
 * @param deadlineSeconds Campaign deadline timestamp.
 * @param getWindow Lazy loader for the vault's configured refund window in seconds.
 * @returns The refund availability.
 */
export async function readRefundState(
  appId: bigint,
  nowSeconds: bigint,
  deadlineSeconds: bigint,
  getWindow: () => Promise<bigint>,
): Promise<RefundState> {
  const box = await fetchVaultBoxOrUndefined(appId)
  if (box === undefined) return 'missing'
  if (box.status === VAULT_BOX_STATUS.open && nowSeconds < deadlineSeconds) return 'settle-open'
  if (box.status !== VAULT_BOX_STATUS.failed) return 'available'
  return expiredRefundEndsAt(box, nowSeconds, await getWindow()) === undefined ? 'available' : 'window-closed'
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

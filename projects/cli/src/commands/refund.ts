import { fetchVaultBoxOrUndefined, fetchVaultConfig, refund, VAULT_BOX_STATUS } from '@kasakame/sdk'
import type { CommandContext } from './context.js'
import { formatDeadline } from './shared/format.js'
import { spendLeaves } from './shared/leaves.js'
import { readCampaign, requireAppId } from './shared/lookup.js'
import { expiredRefundEndsAt } from './shared/vault.js'

/**
 * Refund every live pledge from a failed campaign, one wallet approval per pledge; every failed refund is reported and the rest still run.
 *
 * @param context Parsed command context.
 * @returns Process exit code.
 */
export async function runRefund(context: CommandContext): Promise<number> {
  const { options } = context
  const appId = requireAppId(options, 'refund')
  const { header, status, nowSeconds } = await readCampaign(appId, options.network)
  if (status === 'open') {
    throw new Error(`Campaign ${appId.toString()} is still open; use \`kasakame withdraw\` before the deadline`)
  }
  if (status === 'successful') {
    throw new Error(`Campaign ${appId.toString()} succeeded; there is nothing to refund`)
  }

  const box = await fetchVaultBoxOrUndefined(appId)
  if (box === undefined) {
    throw new Error(`Campaign ${appId.toString()} has no vault box; there is nothing to refund`)
  }
  if (box.status === VAULT_BOX_STATUS.open && nowSeconds < header.deadlineSeconds) {
    throw new Error(
      `Campaign ${appId.toString()} is not settled as failed yet; run \`kasakame settle-open ${appId.toString()}\` first so backers can refund`,
    )
  }
  if (box.status === VAULT_BOX_STATUS.failed) {
    const { window } = await fetchVaultConfig()
    const endsAt = expiredRefundEndsAt(box, nowSeconds, window)
    if (endsAt !== undefined) {
      throw new Error(`The refund window has closed. Campaign ${appId.toString()} was refundable until ${formatDeadline(endsAt)}.`)
    }
  }

  return spendLeaves(context, appId, { verb: 'refund', done: 'Refunded' }, (wallet, leaf) => refund(appId, wallet, leaf))
}

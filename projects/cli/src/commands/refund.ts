import { campaignStatus, fetchChainTimestamp, fetchVaultConfig, refund, refundWindowEndsAt } from '@kasakame/sdk'
import type { CommandContext } from './context.js'
import { formatDeadline } from './shared/format.js'
import { spendLeaves } from './shared/leaves.js'
import { campaignHeader, requireAppId } from './shared/lookup.js'
import { fetchVaultBoxOrUndefined, VAULT_BOX_STATUS_FAILED } from './shared/vault.js'

/**
 * Refund every live pledge from a failed campaign, one wallet approval per pledge; every failed refund is reported and the rest still run.
 *
 * @param context Parsed command context.
 * @returns Process exit code.
 */
export async function runRefund(context: CommandContext): Promise<number> {
  const { options } = context
  const appId = requireAppId(options, 'refund')
  const header = await campaignHeader(appId, options.network)
  const nowSeconds = await fetchChainTimestamp()
  const status = campaignStatus(header, nowSeconds)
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
  if (box.status === VAULT_BOX_STATUS_FAILED) {
    const { window } = await fetchVaultConfig()
    const endsAt = refundWindowEndsAt(box.settledAt, window)
    if (nowSeconds > endsAt) {
      throw new Error(`Refund window for campaign ${appId.toString()} closed on ${formatDeadline(endsAt)}; there is nothing to refund`)
    }
  }

  return spendLeaves(context, appId, { verb: 'refund', done: 'Refunded' }, (wallet, leaf) => refund(appId, wallet, leaf))
}

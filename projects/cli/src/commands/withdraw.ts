import { FINAL_DAY_SECONDS } from '@kasakame/constants'
import type { BackerLeaf, CampaignHeader } from '@kasakame/sdk'
import { campaignStatus, cancelPledge, fetchChainTimestamp } from '@kasakame/sdk'
import type { CommandContext } from './context.js'
import { formatAlgo } from './shared/format.js'
import { spendLeaves } from './shared/leaves.js'
import { campaignHeader, requireAppId } from './shared/lookup.js'

/**
 * Withdraw every live pledge of an open campaign, one wallet approval per pledge; `--pledge` picks one and `--all` takes every one.
 *
 * @param context Parsed command context.
 * @returns Process exit code.
 */
export async function runWithdraw(context: CommandContext): Promise<number> {
  const { options } = context
  const appId = requireAppId(options, 'withdraw')
  const header = await campaignHeader(appId, options.network)
  const nowSeconds = await fetchChainTimestamp()
  const status = campaignStatus(header, nowSeconds)
  if (status === 'failed') {
    throw new Error(`Campaign ${appId.toString()} already failed; use \`kasakame refund\` instead`)
  }
  if (status === 'successful') {
    throw new Error(`Campaign ${appId.toString()} succeeded; its pledges can no longer be withdrawn`)
  }

  return spendLeaves(
    context,
    appId,
    { verb: 'withdraw', done: 'Withdrawn' },
    (wallet, leaf) => cancelPledge(appId, wallet, leaf),
    (leaves) => {
      assertFinalDayGoalProtection(header, nowSeconds, leaves)
    },
  )
}

function assertFinalDayGoalProtection(header: CampaignHeader, nowSeconds: bigint, leaves: BackerLeaf[]): void {
  if (header.raisedMicroAlgos < header.goalMicroAlgos) return
  if (nowSeconds + BigInt(FINAL_DAY_SECONDS) < header.deadlineSeconds) return

  let raised = header.raisedMicroAlgos
  for (const leaf of leaves) {
    if (leaf.amount > raised - header.goalMicroAlgos) {
      throw new Error(
        `Pledge #${String(leaf.position)} cannot be withdrawn in the final day: campaign ${header.id.toString()} would drop below its ${formatAlgo(header.goalMicroAlgos)} ALGO goal`,
      )
    }
    raised -= leaf.amount
  }
}

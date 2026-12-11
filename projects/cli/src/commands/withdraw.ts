import { FINAL_DAY_SECONDS } from '@kasakame/constants'
import type { BackerLeaf, CampaignHeader } from '@kasakame/sdk'
import { cancelPledge } from '@kasakame/sdk'
import type { CommandContext } from './context.js'
import { FINAL_DAY_GOAL_MESSAGE } from './shared/error-messages.js'
import { spendLeaves } from './shared/leaves.js'
import { readCampaign, requireAppId } from './shared/lookup.js'

/**
 * Withdraw every live pledge of an open campaign, one wallet approval per pledge; `--pledge` picks one and `--all` takes every one.
 *
 * @param context Parsed command context.
 * @returns Process exit code.
 */
export async function runWithdraw(context: CommandContext): Promise<number> {
  const { options } = context
  const appId = requireAppId(options, 'withdraw')
  const { header, status, nowSeconds } = await readCampaign(appId, options.network)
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

// Mirrors Campaign.cancelPledge in contract.algo.ts; keep the CLI guard in sync with the contract.
function assertFinalDayGoalProtection(header: CampaignHeader, nowSeconds: bigint, leaves: BackerLeaf[]): void {
  if (header.raisedMicroAlgos < header.goalMicroAlgos) return
  if (nowSeconds + BigInt(FINAL_DAY_SECONDS) < header.deadlineSeconds) return

  let raised = header.raisedMicroAlgos
  for (const leaf of leaves) {
    if (leaf.amount > raised - header.goalMicroAlgos) {
      throw new Error(FINAL_DAY_GOAL_MESSAGE)
    }
    raised -= leaf.amount
  }
}

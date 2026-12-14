import {
  OPUP_AVAILABLE_BUDGET,
  OPUP_ITERATION_SLACK,
  OPUP_SPEND_NET_BUDGET,
  PLEDGE_BASE_COST,
  PLEDGE_PEAK_COST,
  SPEND_BASE_COST,
  SPEND_ELEMENT_COST,
  SPEND_TOP_UP_OVERHEAD,
} from '@kasakame/constants'
import { pathShape } from './proof.js'
import type { TreeState } from './tree.js'

/**
 * Maximum campaign tree size (2^19 - 1); must match `Campaign.MAX_TREE_SIZE` - the fee bounds cover the worst-case OpUp takes, with one spare on spends.
 */
export { MAX_TREE_SIZE } from '@kasakame/constants'

/**
 * OpUp iterations the campaign will request for a pledge at the current tree size.
 *
 * @param n Tree size (positions ever appended).
 * @returns The number of OpUp top-ups, sized on the net budget a take adds.
 */
export function pledgeOpUpIterations(n: bigint): number {
  const required = popcount(n) * PLEDGE_PEAK_COST + PLEDGE_BASE_COST
  // A take adds 700 ops gross but its loop consumes ~25, so size on the conservative net 670.
  return Math.max(0, Math.ceil((required + OPUP_ITERATION_SLACK - OPUP_AVAILABLE_BUDGET) / OPUP_SPEND_NET_BUDGET))
}

/**
 * OpUp iterations the campaign or vault will request for a spend at position `k`.
 *
 * @param n Tree size (positions ever appended).
 * @param k Leaf position.
 * @returns The number of 700-op budget top-ups.
 */
export function refundOpUpIterations(n: bigint, k: bigint): number {
  const { r, c, hasTop } = pathShape(n, k)
  const pathElements = r + c + (hasTop ? 1 : 0)
  const required = pathElements * SPEND_ELEMENT_COST + SPEND_BASE_COST
  return Math.max(0, Math.ceil((required + SPEND_TOP_UP_OVERHEAD) / OPUP_SPEND_NET_BUDGET))
}

/**
 * Count set bits in a uint64-sized value.
 *
 * @param n The value.
 * @returns The popcount.
 */
function popcount(n: bigint): number {
  let count = 0
  for (let value = n; value > 0n; value >>= 1n) {
    count += Number(value & 1n)
  }
  return count
}

/** Inner transactions a campaign-path spend pays for beyond the OpUp budget. */
export const PAYOUT_INNERS = 2

/**
 * Extra fee for a spend: the payout inner transactions for this path plus one minimum fee per OpUp iteration the contract will request.
 *
 * @param tree Current tree (its length is N).
 * @param position Leaf position.
 * @param payoutInners 2 for the campaign path (`payBack` app call + payment), 1 for the vault path (payment).
 * @param minFee Current minimum transaction fee in microAlgos.
 * @returns The extra fee in microAlgos.
 */
export function spendExtraFee(tree: TreeState, position: number, payoutInners: 1 | typeof PAYOUT_INNERS, minFee: bigint): bigint {
  const iterations = refundOpUpIterations(BigInt(tree.leaves.length), BigInt(position))
  return (BigInt(payoutInners) + BigInt(iterations)) * minFee
}

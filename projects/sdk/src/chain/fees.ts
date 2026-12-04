import type { AlgorandClient } from '@algorandfoundation/algokit-utils'
import { EVENTS } from '../events.js'
import { logEvent } from '../runtime/log.js'

// Fee headroom per call: the outer call covers its inners via fee pooling, so every extra inner transaction costs one more current minimum fee.

/**
 * Read the current minimum transaction fee; `AlgorandClient` caches suggested params, so this adds no network call per group.
 *
 * @param algorand The configured Algorand client.
 * @returns The minimum fee in microAlgos.
 */
export async function fetchMinimumFee(algorand: AlgorandClient): Promise<bigint> {
  const { minFee } = await algorand.getSuggestedParams()
  const fee = BigInt(minFee)
  logEvent(EVENTS.feesMinimum, { minFee: fee.toString() })
  return fee
}

import type { AlgorandClient } from '@algorandfoundation/algokit-utils'

/**
 * The latest block header timestamp in seconds, falling back to wall-clock time before the first block exists.
 *
 * @param algorand The client to read the block from.
 * @returns UNIX timestamp in seconds.
 */
export async function chainTimestamp(algorand: AlgorandClient): Promise<bigint> {
  const status = await algorand.client.algod.status().do()
  const block = await algorand.client.algod.block(status.lastRound).headerOnly(true).do()
  const { timestamp } = block.block.header
  return timestamp === 0n ? BigInt(Math.floor(Date.now() / 1000)) : timestamp
}

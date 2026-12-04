import { OPERATIONS } from '../operations.js'
import { getSdkConfig } from '../runtime/config.js'
import { logReadSuccess, read } from './reads.js'

/**
 * The chain's current timestamp (latest block header), in seconds; wall-clock time is wrong on time-traveled chains and can drift from consensus.
 *
 * @returns UNIX timestamp in seconds.
 */
export function fetchChainTimestamp(): Promise<bigint> {
  const started = Date.now()
  return read({ operation: OPERATIONS.fetchChainTimestamp }, async () => {
    const { algod } = getSdkConfig().algorand.client
    const status = await algod.status().do()
    const block = await algod.block(status.lastRound).headerOnly(true).do()
    logReadSuccess(OPERATIONS.fetchChainTimestamp, {
      round: status.lastRound.toString(),
      timestamp: block.block.header.timestamp.toString(),
      durationMs: Date.now() - started,
    })
    return block.block.header.timestamp
  })
}

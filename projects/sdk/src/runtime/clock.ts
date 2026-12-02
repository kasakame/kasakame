import { readWithClassification } from '../transactions/read.js'
import { getSdkConfig } from './config.js'

/**
 * The chain's current timestamp (latest block header), in seconds; wall-clock time is wrong on time-traveled chains and can drift from consensus.
 *
 * @returns UNIX timestamp in seconds.
 */
export function fetchChainTimestamp(): Promise<bigint> {
  return readWithClassification({ operation: 'fetchChainTimestamp' }, async () => {
    const { algod } = getSdkConfig().algorand.client
    const status = await algod.status().do()
    const block = await algod.block(status.lastRound).headerOnly(true).do()
    return block.block.header.timestamp
  })
}

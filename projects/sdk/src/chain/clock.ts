import { FETCH_CHAIN_TIMESTAMP } from '../operations.js'
import { getSdkConfig } from '../runtime/config.js'
import { read, startRead } from './reads.js'

/**
 * The chain's current timestamp (latest block header), in seconds; wall-clock time is wrong on time-traveled chains and can drift from consensus.
 *
 * @returns UNIX timestamp in seconds.
 */
export function fetchChainTimestamp(): Promise<bigint> {
  const readLog = startRead(FETCH_CHAIN_TIMESTAMP)
  return read({ operation: FETCH_CHAIN_TIMESTAMP, source: 'algod' }, async () => {
    const { algod } = getSdkConfig().algorand.client
    const status = await algod.status().do()
    const block = await algod.block(status.lastRound).headerOnly(true).do()
    readLog.success({
      round: status.lastRound.toString(),
      timestamp: block.block.header.timestamp.toString(),
    })
    return block.block.header.timestamp
  })
}

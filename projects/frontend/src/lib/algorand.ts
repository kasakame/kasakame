import { AlgorandClient } from '@algorandfoundation/algokit-utils'
import { classifyError, configureSdk } from '@kasakame/sdk'
import {
  appIdFromEnv,
  getAlgodConfigFromViteEnvironment,
  getIndexerConfigFromViteEnvironment,
  getIndexerFallbackConfigsFromViteEnvironment,
} from '../utils/network/getAlgoClientConfigs'
import { frontendSdkLogger } from './log'

/**
 * Shared service singletons: one `AlgorandClient` (writes) plus the indexer endpoint the SDK reads through, both from the Vite environment; construction does no network I/O.
 */

const algodConfig = getAlgodConfigFromViteEnvironment()
const indexerConfig = getIndexerConfigFromViteEnvironment()

const algod = {
  server: algodConfig.server,
  port: algodConfig.port,
  token: algodConfig.token,
}

const indexerEndpoint = {
  server: indexerConfig.server,
  port: indexerConfig.port,
  token: indexerConfig.token,
}

const indexerFallbacks = getIndexerFallbackConfigsFromViteEnvironment().map(({ server, port, token }) => ({ server, port, token }))

export const algorand = AlgorandClient.fromConfig({
  algodConfig: algod,
  indexerConfig: indexerEndpoint,
})

// Hand the session to the SDK at startup; chain plumbing (timestamp, indexer waiters) is re-exported below and replay/campaign reads use the same session.
configureSdk(
  {
    algod,
    indexer: indexerEndpoint,
    indexerFallbacks,
    registryAppId: appIdFromEnv('VITE_REGISTRY_APP_ID'),
    vaultAppId: appIdFromEnv('VITE_VAULT_APP_ID'),
  },
  frontendSdkLogger,
)

/**
 * Read an account's spendable ALGO balance in microAlgos (balance minus the account's minimum).
 *
 * @param address Account address.
 * @returns Spendable microAlgos, or 0 for an unfunded account. Rejects when the lookup fails.
 */
export async function fetchSpendableBalance(address: string): Promise<bigint> {
  try {
    const info = await algorand.account.getInformation(address)
    const spendable = info.balance.microAlgo - info.minBalance.microAlgo
    return spendable > 0n ? spendable : 0n
  } catch (error) {
    // An unfunded account has no record; any other failure leaves the balance unknown.
    if (classifyError(error).type === 'lookup') return 0n
    throw error
  }
}

export { fetchChainTimestamp, waitForIndexerCatchUp, waitForIndexerRound } from '@kasakame/sdk'

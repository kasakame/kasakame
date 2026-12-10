import { AlgorandClient } from '@algorandfoundation/algokit-utils'
import { classifyError, configureSdk } from '@kasakame/sdk'
import algosdk from 'algosdk'
import { appIdFromEnv, getAlgodConfigFromViteEnvironment, getIndexerConfigFromViteEnvironment } from '../utils/network/getAlgoClientConfigs'
import { frontendSdkLogger } from './log'

/**
 * Shared service singletons: one `AlgorandClient` (writes) and one indexer (reads), configured from the Vite environment; construction does no network I/O, so this is safe at module load.
 */

const algodConfig = getAlgodConfigFromViteEnvironment()
const indexerConfig = getIndexerConfigFromViteEnvironment()

function isIndexerTokenHeader(value: unknown): value is algosdk.IndexerTokenHeader {
  /* v8 ignore next 3 - the Vite config always supplies a string token. */
  return typeof value === 'object' && value !== null && 'X-Indexer-API-Token' in value && typeof value['X-Indexer-API-Token'] === 'string'
}

function buildIndexerToken(): algosdk.IndexerTokenHeader | string {
  const { token } = indexerConfig
  if (typeof token === 'string') return token
  /* v8 ignore next - the Vite config always supplies a string token. */
  if (isIndexerTokenHeader(token)) return token
  /* v8 ignore next - the Vite config always supplies a string token. */
  throw new Error('Indexer token must be a string or an X-Indexer-API-Token header')
}

export const indexer = new algosdk.Indexer(buildIndexerToken(), indexerConfig.server, indexerConfig.port)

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

export const algorand = AlgorandClient.fromConfig({
  algodConfig: algod,
  indexerConfig: indexerEndpoint,
})

// Hand the session to the SDK at startup; chain plumbing (timestamp, indexer waiters) is re-exported below and replay/campaign reads use the same session.
configureSdk(
  {
    algod,
    indexer: indexerEndpoint,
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

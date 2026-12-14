import type { AlgoViteClientConfig, AlgoViteKMDConfig } from '../../interfaces/network'
import { appEnv } from '../env'

/**
 * Read an app id from the Vite environment.
 *
 * @param key Environment key (e.g. `VITE_REGISTRY_APP_ID`).
 * @returns The app id, or 0 when absent or not positive.
 */
export function appIdFromEnv(key: string): bigint {
  const raw = appEnv()[key]
  if (raw === undefined || raw === '') return 0n
  const id = BigInt(raw)
  return id > 0n ? id : 0n
}

/**
 * The configured Algorand network, lowercased and defaulting to localnet when unset.
 *
 * @returns The network name used by wallet adapters and explorer URLs.
 */
export function getAlgoNetworkFromViteEnvironment(): string {
  return (appEnv().VITE_ALGOD_NETWORK ?? '').toLowerCase() || 'localnet'
}

/**
 * CAIP-2 chain id for the configured network, used when the wallet does not provide one.
 *
 * @returns The chain id (e.g. `algorand:testnet`).
 */
export function getCaipChainIdFromViteEnvironment(): string {
  return `algorand:${getAlgoNetworkFromViteEnvironment()}`
}

/**
 * Read the algod client config from the Vite environment.
 *
 * @returns Algod client config.
 */
export function getAlgodConfigFromViteEnvironment(): AlgoViteClientConfig {
  const env = appEnv()
  const server = env.VITE_ALGOD_SERVER
  if (!server) {
    throw new Error('Attempt to get default algod configuration without specifying VITE_ALGOD_SERVER in the environment variables')
  }

  return {
    server,
    port: env.VITE_ALGOD_PORT ?? '',
    token: env.VITE_ALGOD_TOKEN ?? '',
    network: getAlgoNetworkFromViteEnvironment(),
  }
}

/**
 * Read the indexer client config from the Vite environment.
 *
 * @returns Indexer client config.
 */
export function getIndexerConfigFromViteEnvironment(): AlgoViteClientConfig {
  const env = appEnv()
  const server = env.VITE_INDEXER_SERVER
  if (!server) {
    throw new Error('Attempt to get default algod configuration without specifying VITE_INDEXER_SERVER in the environment variables')
  }

  return {
    server,
    port: env.VITE_INDEXER_PORT ?? '',
    token: env.VITE_INDEXER_TOKEN ?? '',
    network: getAlgoNetworkFromViteEnvironment(),
  }
}

/**
 * Read the fallback indexer client configs from the Vite environment.
 *
 * @returns Fallback indexer configs in order; the primary port and token apply to each.
 */
export function getIndexerFallbackConfigsFromViteEnvironment(): AlgoViteClientConfig[] {
  const env = appEnv()
  const port = env.VITE_INDEXER_PORT ?? ''
  const token = env.VITE_INDEXER_TOKEN ?? ''
  const network = getAlgoNetworkFromViteEnvironment()
  return (env.VITE_INDEXER_FALLBACK_SERVERS ?? '')
    .split(',')
    .map((server) => server.trim())
    .filter((server) => server !== '')
    .map((server) => ({ server, port, token, network }))
}

/**
 * Read the KMD client config from the Vite environment.
 *
 * @returns KMD client config.
 */
export function getKmdConfigFromViteEnvironment(): AlgoViteKMDConfig {
  const env = appEnv()
  const server = env.VITE_KMD_SERVER
  if (!server) {
    throw new Error('Attempt to get default kmd configuration without specifying VITE_KMD_SERVER in the environment variables')
  }

  return {
    server,
    port: env.VITE_KMD_PORT ?? '',
    token: env.VITE_KMD_TOKEN ?? '',
    wallet: env.VITE_KMD_WALLET ?? '',
    password: env.VITE_KMD_PASSWORD ?? '',
  }
}

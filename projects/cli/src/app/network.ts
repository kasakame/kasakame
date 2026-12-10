import { Config } from '@algorandfoundation/algokit-utils'
import { warningConsoleLogger } from '@algorandfoundation/algokit-utils/types/logging'
import type { SdkConfig, SdkEndpointConfig } from '@kasakame/sdk'
import { configureSdk, createLevelLogger } from '@kasakame/sdk'
import { createSdkLogWriter, logCli, setCliLogLevel } from '../log.js'
import type { CliOptions } from '../options.js'

const verboseLogger = createSdkLogWriter()

function endpointConfig(server: string, port: string | undefined, token: string | undefined): SdkEndpointConfig {
  return {
    server,
    ...(port ? { port } : {}),
    ...(token ? { token } : {}),
  }
}

function sdkConfigFor(options: CliOptions, registryAppId: bigint, vaultAppId: bigint): SdkConfig {
  if (options.network !== 'custom') {
    return { network: options.network, registryAppId, vaultAppId }
  }
  const { ALGOD_SERVER: algodServer, INDEXER_SERVER: indexerServer } = process.env
  if (!algodServer || !indexerServer) {
    throw new Error('Custom network requires ALGOD_SERVER and INDEXER_SERVER')
  }
  return {
    algod: endpointConfig(algodServer, process.env.ALGOD_PORT, process.env.ALGOD_TOKEN),
    indexer: endpointConfig(indexerServer, process.env.INDEXER_PORT, process.env.INDEXER_TOKEN),
    registryAppId,
    vaultAppId,
  }
}

/**
 * Configure the SDK session for the selected network preset or custom environment endpoints.
 *
 * @param options Parsed CLI options.
 */
export function configureNetwork(options: CliOptions): void {
  // AlgoKit defaults to consoleLogger (info/debug/warn/error); pin to warnings so only KasaKame's structured SDK logger emits diagnostics.
  Config.configure({ logger: warningConsoleLogger })

  const registryAppId = options.registryAppId ?? 0n
  const vaultAppId = options.vaultAppId ?? 0n
  const config = sdkConfigFor(options, registryAppId, vaultAppId)

  setCliLogLevel(options.logLevel)
  if (options.logLevel === undefined) configureSdk(config)
  else configureSdk(config, createLevelLogger(options.logLevel, verboseLogger))

  logCli('debug', 'network.configured', {
    network: options.network,
    registryAppId: registryAppId.toString(),
    vaultAppId: vaultAppId.toString(),
    logLevel: options.logLevel,
  })
}

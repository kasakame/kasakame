import { AlgorandClient, Config } from '@algorandfoundation/algokit-utils'
import { warningConsoleLogger } from '@algorandfoundation/algokit-utils/types/logging'
import { configureSdk, createLevelLogger } from '@kasakame/sdk'
import { createSdkLogWriter, logCli, setCliLogLevel } from '../log.js'
import type { CliOptions, NetworkName } from '../options.js'

function algorandFor(network: NetworkName): AlgorandClient {
  if (network === 'testnet') return AlgorandClient.testNet()
  if (network === 'localnet') return AlgorandClient.defaultLocalNet()
  return AlgorandClient.fromEnvironment()
}

const verboseLogger = createSdkLogWriter()

/**
 * Build the Algod/indexer client for the selected network and configure the SDK session.
 *
 * @param options Parsed CLI options.
 */
export function configureNetwork(options: CliOptions): void {
  // AlgoKit defaults to consoleLogger (info/debug/warn/error); pin to warnings so only KasaKame's structured SDK logger emits diagnostics.
  Config.configure({ logger: warningConsoleLogger })

  if (options.network === 'custom' && (!process.env.ALGOD_SERVER || !process.env.INDEXER_SERVER)) {
    throw new Error('Custom network requires ALGOD_SERVER and INDEXER_SERVER')
  }

  const algorand = algorandFor(options.network)
  const registryAppId = options.registryAppId ?? 0n
  const vaultAppId = options.vaultAppId ?? 0n
  const config = { algorand, registryAppId, vaultAppId }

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

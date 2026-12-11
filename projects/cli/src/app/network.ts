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

const MAX_PORT = 65535

function portError(name: string): Error {
  return new Error(`${name} must be a port between 1 and ${String(MAX_PORT)}`)
}

function parseServer(value: string, name: string): string {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error(`${name} must be an http(s) URL`)
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error(`${name} must be an http(s) URL`)
  return value
}

function parsePort(value: string | undefined, name: string): string | undefined {
  if (value === undefined || value === '') return undefined
  if (!/^\d+$/u.test(value)) throw portError(name)
  const port = Number(value)
  if (!Number.isInteger(port) || port < 1 || port > MAX_PORT) throw portError(name)
  return value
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
    algod: endpointConfig(
      parseServer(algodServer, 'ALGOD_SERVER'),
      parsePort(process.env.ALGOD_PORT, 'ALGOD_PORT'),
      process.env.ALGOD_TOKEN,
    ),
    indexer: endpointConfig(
      parseServer(indexerServer, 'INDEXER_SERVER'),
      parsePort(process.env.INDEXER_PORT, 'INDEXER_PORT'),
      process.env.INDEXER_TOKEN,
    ),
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

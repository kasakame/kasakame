import { AlgorandClient, Config } from '@algorandfoundation/algokit-utils'
import { warningConsoleLogger } from '@algorandfoundation/algokit-utils/types/logging'
import type { SdkLogLevel, SdkLogger } from '@kasakame/sdk'
import { configureSdk, createLevelLogger } from '@kasakame/sdk'
import type { CliOptions, NetworkName } from '../options.js'

function algorandFor(network: NetworkName): AlgorandClient {
  if (network === 'testnet') return AlgorandClient.testNet()
  if (network === 'localnet') return AlgorandClient.defaultLocalNet()
  return AlgorandClient.fromEnvironment()
}

function normalizeError(error: Error, seen: Set<unknown>): Record<string, unknown> {
  const fields: Record<string, unknown> = { name: error.name, message: error.message }
  if (error.cause !== undefined) fields.cause = toLogValue(error.cause, seen)
  return fields
}

function toLogValue(value: unknown, seen: Set<unknown>): unknown {
  if (typeof value === 'bigint') return value.toString()
  if (typeof value !== 'object' || value === null) return value
  if (seen.has(value)) return '[Circular]'
  seen.add(value)
  try {
    if (value instanceof Error) return normalizeError(value, seen)
    if (Array.isArray(value)) return value.map((item) => toLogValue(item, seen))
    const normalized: Record<string, unknown> = {}
    for (const [key, entry] of Object.entries(value)) {
      normalized[key] = toLogValue(entry, seen)
    }
    return normalized
  } finally {
    seen.delete(value)
  }
}

/**
 * Serialize structured log context safely, handling bigints, Errors, and circular references.
 *
 * @param context Structured log context.
 * @returns A JSON string.
 */
export function serializeLogContext(context: Readonly<Record<string, unknown>>): string {
  return JSON.stringify(toLogValue(context, new Set()))
}

/**
 * Build an SDK logger that formats context safely and swallows sink or serialization failures.
 *
 * @param sink Line writer; defaults to `console.error`.
 * @returns An `SdkLogger` whose methods never throw.
 */
export function createSdkLogWriter(
  sink: (line: string) => void = (line) => {
    console.error(line)
  },
): SdkLogger {
  const emit = (level: SdkLogLevel) => (event: string, context?: Readonly<Record<string, unknown>>) => {
    try {
      const suffix = context === undefined ? '' : ` ${serializeLogContext(context)}`
      sink(`[sdk:${level}] ${event}${suffix}`)
      // eslint-disable-next-line no-restricted-syntax -- logging is best-effort and must not change command results.
    } catch {
      // Logging is best-effort and must never change the command result.
    }
  }
  return {
    debug: emit('debug'),
    info: emit('info'),
    warn: emit('warn'),
    error: emit('error'),
  }
}

const verboseLogger = createSdkLogWriter()

/**
 * Build the Algod/indexer client for the selected network and configure the SDK session.
 *
 * @param options Parsed CLI options.
 */
export function configureNetwork(options: CliOptions): void {
  // The SDK and generated clients log transaction IDs and app calls at debug level.
  Config.configure({ logger: warningConsoleLogger })

  if (options.network === 'custom' && (!process.env.ALGOD_SERVER || !process.env.INDEXER_SERVER)) {
    throw new Error('Custom network requires ALGOD_SERVER and INDEXER_SERVER')
  }

  const algorand = algorandFor(options.network)

  const config = {
    algorand,
    registryAppId: options.registryAppId ?? 0n,
    vaultAppId: options.vaultAppId ?? 0n,
  }
  if (options.logLevel === undefined) configureSdk(config)
  else configureSdk(config, createLevelLogger(options.logLevel, verboseLogger))
}

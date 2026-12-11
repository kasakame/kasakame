import { AlgorandClient } from '@algorandfoundation/algokit-utils'
import type { TokenHeader } from 'algosdk'
import { VALIDATION_CODES } from '../codes.js'
import { SdkError } from '../errors.js'
import { EVENTS } from '../events.js'
import type { SdkLogger } from './log.js'
import { logEvent, setSdkLogger } from './log.js'
import { clearSessionCaches } from './session-cache.js'
import { SPECS_VERSION } from './specs-version.js'

/** Built-in Algorand network presets supported by `configureSdk`. */
export type SdkNetwork = 'localnet' | 'testnet' | 'mainnet'

/** Connection settings for an Algorand HTTP client (algod or indexer). */
export interface SdkEndpointConfig {
  /** Base URL of the node or indexer (e.g. `https://testnet-api.algonode.cloud`). */
  server: string
  /** Optional TCP port. */
  port?: string | number
  /** Optional API token or custom header object. */
  token?: string | TokenHeader
}

/** Configure the SDK against a built-in network preset. */
export interface SdkNetworkConfig {
  /** Built-in Algorand network preset. */
  network: SdkNetwork
  /** Registry app id (the campaign registry). */
  registryAppId: bigint
  /** ClaimsVault app id (pledge pool + refunds). */
  vaultAppId: bigint
}

/** Configure the SDK against custom algod and indexer endpoints. */
export interface SdkEndpointsConfig {
  /** Algod endpoint settings. */
  algod: SdkEndpointConfig
  /** Indexer endpoint settings. */
  indexer: SdkEndpointConfig
  /** Registry app id (the campaign registry). */
  registryAppId: bigint
  /** ClaimsVault app id (pledge pool + refunds). */
  vaultAppId: bigint
}

/** Connection and deployment settings accepted by `configureSdk`. */
export type SdkConfig = SdkNetworkConfig | SdkEndpointsConfig

/** Resolved internal SDK session holding the active `AlgorandClient` and app ids. */
export interface SdkSession {
  /** The algod/indexer client every SDK read and write goes through. */
  algorand: AlgorandClient
  /** Registry app id (the campaign registry). */
  registryAppId: bigint
  /** ClaimsVault app id (pledge pool + refunds). */
  vaultAppId: bigint
}

let session: SdkSession | undefined

function algorandForNetwork(network: SdkNetwork): AlgorandClient {
  if (network === 'testnet') return AlgorandClient.testNet()
  if (network === 'mainnet') return AlgorandClient.mainNet()
  return AlgorandClient.defaultLocalNet()
}

function buildAlgorandClient(config: SdkConfig): AlgorandClient {
  const client =
    'network' in config
      ? algorandForNetwork(config.network)
      : AlgorandClient.fromConfig({ algodConfig: config.algod, indexerConfig: config.indexer })
  // Disable AlgoKit's 3s suggested-params cache so back-to-back identical writes use fresh rounds instead of duplicate txids.
  return client.setSuggestedParamsCacheTimeout(0)
}

/**
 * Install a pre-built SDK session directly; internal test helper for offline specs with a fake client.
 *
 * @param next The session to install.
 * @param logger Optional structured logger; defaults to a no-op.
 */
export function setSdkSession(next: SdkSession, logger?: SdkLogger): void {
  // Drop session-scoped reads so a network or deployment change never serves the previous configuration's data.
  clearSessionCaches()
  session = next
  setSdkLogger(logger)
  logEvent(EVENTS.sdkConfigured, {
    registryAppId: next.registryAppId.toString(),
    vaultAppId: next.vaultAppId.toString(),
    specsVersion: SPECS_VERSION,
  })
}

/**
 * Configure the SDK session. Call once at startup with a named network preset or custom algod/indexer endpoints.
 *
 * @param config The network or endpoint settings and deployment app ids.
 * @param logger Optional structured logger; defaults to a no-op.
 */
export function configureSdk(config: SdkConfig, logger?: SdkLogger): void {
  setSdkSession(
    {
      algorand: buildAlgorandClient(config),
      registryAppId: config.registryAppId,
      vaultAppId: config.vaultAppId,
    },
    logger,
  )
}

/**
 * The configured session.
 *
 * @returns The session configuration.
 */
export function getSdkConfig(): SdkSession {
  if (session === undefined) throw SdkError.fromCode(VALIDATION_CODES.sdkNotConfigured, 'SDK not configured: call configureSdk() first')
  return session
}

/** Clear the configured session, logger, and session-scoped caches; test helper for a fresh SDK instance. */
export function resetSdkConfig(): void {
  clearSessionCaches()
  session = undefined
  setSdkLogger(undefined)
}

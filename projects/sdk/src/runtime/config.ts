import type { AlgorandClient } from '@algorandfoundation/algokit-utils'
import { VALIDATION_CODES } from '../codes.js'
import { SdkError } from '../errors.js'
import { EVENTS } from '../events.js'
import type { SdkLogger } from './log.js'
import { logEvent, setSdkLogger } from './log.js'
import { SPECS_VERSION } from './specs-version.js'

/** The session the SDK operates on: one configured `AlgorandClient` plus the app ids. */
export interface SdkConfig {
  /** The algod/indexer client every SDK read and write goes through. */
  algorand: AlgorandClient
  /** Registry app id (the campaign registry). */
  registryAppId: bigint
  /** ClaimsVault app id (pledge pool + refunds). */
  vaultAppId: bigint
}

let session: SdkConfig | undefined

/**
 * Configure the SDK session. Call once at startup: the frontend passes its `AlgorandClient`, the CLI builds one from flags/env.
 *
 * @param config The session configuration.
 * @param logger Optional structured logger; defaults to a no-op.
 */
export function configureSdk(config: SdkConfig, logger?: SdkLogger): void {
  session = config
  setSdkLogger(logger)
  logEvent(EVENTS.sdkConfigured, {
    registryAppId: config.registryAppId.toString(),
    vaultAppId: config.vaultAppId.toString(),
    specsVersion: SPECS_VERSION,
  })
}

/**
 * The configured session.
 *
 * @returns The session configuration.
 */
export function getSdkConfig(): SdkConfig {
  if (session === undefined) throw SdkError.fromCode(VALIDATION_CODES.sdkNotConfigured, 'SDK not configured: call configureSdk() first')
  return session
}

/** Clear the configured session and logger; test helper for a fresh SDK instance. */
export function resetSdkConfig(): void {
  session = undefined
  setSdkLogger(undefined)
}

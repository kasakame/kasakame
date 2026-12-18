import type { AlgorandClient } from '@algorandfoundation/algokit-utils'
import type { SdkSession } from '../runtime/config.js'
import { resetSdkConfig, setSdkSession } from '../runtime/config.js'
import type { SdkLogger } from '../runtime/log.js'
import { fakeAlgorand } from './chain.js'

/** Options for a test SDK session. */
export interface TestSdkOptions extends Partial<SdkSession> {
  logger?: SdkLogger
}

/**
 * Configure the SDK with the fake chain unless a test supplies its own.
 *
 * @param options The test session overrides.
 * @returns The configured `AlgorandClient`.
 */
export function configureTestSdk(options: TestSdkOptions = {}): AlgorandClient {
  const algorand = options.algorand ?? fakeAlgorand()
  setSdkSession(
    {
      algorand,
      ...(options.indexerClients === undefined ? {} : { indexerClients: options.indexerClients }),
      registryAppId: options.registryAppId ?? 1001n,
      vaultAppId: options.vaultAppId ?? 2002n,
    },
    options.logger,
  )
  return algorand
}

/** Reset the SDK session and logger after a test. */
export function resetTestSdk(): void {
  resetSdkConfig()
}

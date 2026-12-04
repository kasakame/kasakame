import { describe, expect, it, vi } from 'vitest'
import { EVENTS } from '../events.js'
import { loggerMock } from '../test/logger.js'
import { configureTestSdk } from '../test/sdk.js'
import { getSdkConfig, resetSdkConfig } from './config.js'
import { getSdkLogger } from './log.js'
import { SPECS_VERSION } from './specs-version.js'

describe('configureSdk', () => {
  it('requires configuration before use', async () => {
    vi.resetModules()
    const fresh = await import('./config.js')
    const { SdkError: FreshSdkError } = await import('../errors.js')
    let failure: unknown
    try {
      fresh.getSdkConfig()
    } catch (error: unknown) {
      failure = error
    }

    expect(failure).toBeInstanceOf(FreshSdkError)
    expect(failure).toMatchObject({ type: 'validation', message: 'SDK not configured: call configureSdk() first' })
  })

  it('stores the session and logs the configuration', () => {
    const algorand = configureTestSdk({ logger: loggerMock })
    expect(getSdkConfig().algorand).toBe(algorand)
    expect(getSdkConfig().registryAppId).toStrictEqual(1001n)
    expect(getSdkConfig().vaultAppId).toStrictEqual(2002n)
    expect(loggerMock.info).toHaveBeenCalledWith('sdk.configured', {
      registryAppId: '1001',
      vaultAppId: '2002',
      specsVersion: SPECS_VERSION,
    })
  })

  it('installs the structured logger and resets it when omitted', () => {
    configureTestSdk({ logger: loggerMock })
    getSdkLogger().info(EVENTS.sdkConfigured.name, { a: 1 })
    expect(loggerMock.info).toHaveBeenCalledWith(EVENTS.sdkConfigured.name, { a: 1 })

    configureTestSdk()
    getSdkLogger().info(EVENTS.campaignRead.name, { a: 2 })
    expect(loggerMock.info).not.toHaveBeenCalledWith(EVENTS.campaignRead.name, { a: 2 })
  })

  it('resets the configured session', () => {
    configureTestSdk()
    resetSdkConfig()
    expect(() => getSdkConfig()).toThrow('SDK not configured: call configureSdk() first')
  })
})
